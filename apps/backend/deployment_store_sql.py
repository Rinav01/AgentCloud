"""PostgresDeploymentStore: the DeploymentStore interface backed by SQLAlchemy.

Every transition locks the row, validates it against ALLOWED_TRANSITIONS, writes a
``deployment_events`` row in the same transaction, then publishes to Redis.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from db import Database
from db_models import AppSecretRow, DeploymentEventRow, DeploymentRow, RemediationJobRow
from deployment import ALLOWED_TRANSITIONS, Deployment, DeploymentState, InvalidStateTransition, make_slug
from events import publish_deployment_event
from stores import as_utc

_MUTABLE_FIELDS = {
    "analysis", "primary_component", "build_result", "test_result", "deployment_result",
    "remediation_status", "sandbox_id", "commit_sha", "url", "error",
}


def _safe_state(raw: str) -> DeploymentState | str:
    try:
        return DeploymentState(raw)
    except ValueError:
        return raw


class PostgresDeploymentStore:
    def __init__(self, database: Database) -> None:
        self.db = database

    # -- helpers -------------------------------------------------------------

    @staticmethod
    def _to_domain(row: DeploymentRow, events: list[DeploymentEventRow]) -> Deployment:
        return Deployment(
            id=row.id,
            repository=row.repository,
            owner_key=row.owner_key,
            installation_id=row.installation_id,
            slug=row.slug,
            state=_safe_state(row.state),  # type: ignore[arg-type]
            created_at=as_utc(row.created_at),
            updated_at=as_utc(row.updated_at),
            error=row.error,
            analysis=row.analysis,
            primary_component=row.primary_component,
            build_result=row.build_result,
            test_result=row.test_result,
            deployment_result=row.deployment_result,
            remediation_status=row.remediation_status,
            events=[{"state": _safe_state(e.state), "at": as_utc(e.created_at), "error": e.error} for e in events],
            sandbox_id=row.sandbox_id,
            commit_sha=row.commit_sha,
            url=row.url,
        )

    def _load(self, session, deployment_id: str) -> Deployment | None:
        row = session.get(DeploymentRow, deployment_id)
        if row is None:
            return None
        events = (
            session.query(DeploymentEventRow)
            .filter(DeploymentEventRow.deployment_id == deployment_id)
            .order_by(DeploymentEventRow.created_at)
            .all()
        )
        return self._to_domain(row, events)

    # -- interface -----------------------------------------------------------

    def create(self, repository: dict[str, Any], *, owner_key: str = "", installation_id: int | None = None) -> Deployment:
        deployment_id = str(uuid4())
        now = datetime.now(timezone.utc)
        with self.db.session() as s:
            s.add(DeploymentRow(
                id=deployment_id,
                owner_key=owner_key,
                installation_id=installation_id,
                slug=make_slug(repository.get("name", ""), deployment_id),
                repository=repository,
                repository_info=repository,
                state=DeploymentState.PROJECT_CREATED.value,
                version=1,
                created_at=now,
                updated_at=now,
            ))
            s.commit()
        return self.transition(deployment_id, DeploymentState.REPOSITORIES_UPLOADED)

    def get(self, deployment_id: str) -> Deployment | None:
        with self.db.session() as s:
            return self._load(s, deployment_id)

    def list_for_owner(self, owner_key: str) -> list[Deployment]:
        with self.db.session() as s:
            ids = [r.id for r in s.query(DeploymentRow.id).filter(DeploymentRow.owner_key == owner_key).order_by(DeploymentRow.created_at.desc())]
            return [self._load(s, i) for i in ids]

    def list_by_state(self, states: set[DeploymentState]) -> list[Deployment]:
        with self.db.session() as s:
            ids = [r.id for r in s.query(DeploymentRow.id).filter(DeploymentRow.state.in_([st.value for st in states]))]
            return [self._load(s, i) for i in ids]

    def update(self, deployment_id: str, **data: Any) -> Deployment:
        unknown = set(data) - _MUTABLE_FIELDS
        if unknown:
            raise ValueError(f"Unknown deployment fields: {sorted(unknown)}")
        with self.db.session() as s:
            row = s.get(DeploymentRow, deployment_id, with_for_update=True)
            if row is None:
                raise KeyError(deployment_id)
            for key, value in data.items():
                setattr(row, key, value)
            row.updated_at = datetime.now(timezone.utc)
            s.commit()
            return self._load(s, deployment_id)

    def delete(self, deployment_id: str) -> None:
        with self.db.session() as s:
            for model in (DeploymentEventRow, RemediationJobRow, AppSecretRow):
                s.query(model).filter(model.deployment_id == deployment_id).delete()
            s.query(DeploymentRow).filter(DeploymentRow.id == deployment_id).delete()
            s.commit()

    def transition(self, deployment_id: str, target: DeploymentState, *, error: str | None = None, **data: Any) -> Deployment:
        unknown = set(data) - _MUTABLE_FIELDS
        if unknown:
            raise ValueError(f"Unknown deployment fields: {sorted(unknown)}")
        with self.db.session() as s:
            row = s.get(DeploymentRow, deployment_id, with_for_update=True)
            if row is None:
                raise KeyError(deployment_id)
            current = DeploymentState(row.state)
            if target not in ALLOWED_TRANSITIONS[current]:
                raise InvalidStateTransition(f"Cannot transition {current} to {target}")
            now = datetime.now(timezone.utc)
            row.state = target.value
            row.version = (row.version or 1) + 1
            row.updated_at = now
            if target == DeploymentState.REPOSITORIES_UPLOADED:
                row.error = None
            if error:
                row.error = error
            for key, value in data.items():
                setattr(row, key, value)
            s.add(DeploymentEventRow(deployment_id=deployment_id, state=target.value, version=row.version, error=error, created_at=now))
            s.commit()
            deployment = self._load(s, deployment_id)

        publish_deployment_event(deployment_id, {
            "deployment_id": deployment_id,
            "state": target,
            "error": error,
            "timestamp": deployment.updated_at.isoformat(),
        })
        return deployment
