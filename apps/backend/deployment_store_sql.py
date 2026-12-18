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
    "slug",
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
        gh_inst = getattr(row, "github_installation_id", None) or getattr(row, "installation_id", None)
        trig_uid = getattr(row, "triggered_by_user_id", None)
        repo_info = getattr(row, "repository_info", None)
        stored_owner = repo_info.get("_owner_key") if isinstance(repo_info, dict) else None
        derived_owner = (
            getattr(row, "owner_key", None)
            or stored_owner
            or (f"user:{trig_uid}" if trig_uid else (f"installation:{gh_inst}" if gh_inst is not None else ""))
        )
        return Deployment(
            id=str(row.id),
            repository=row.repository or row.repository_info or {},
            owner_key=derived_owner,
            installation_id=gh_inst,
            slug=row.slug or "",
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
            project_id=str(row.project_id) if getattr(row, "project_id", None) else None,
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

    def _load_many(self, session, rows: list[DeploymentRow]) -> list[Deployment]:
        if not rows:
            return []
        dep_ids = [r.id for r in rows]
        events = (
            session.query(DeploymentEventRow)
            .filter(DeploymentEventRow.deployment_id.in_(dep_ids))
            .order_by(DeploymentEventRow.created_at)
            .all()
        )
        events_by_dep: dict[str, list[DeploymentEventRow]] = {}
        for ev in events:
            events_by_dep.setdefault(str(ev.deployment_id), []).append(ev)
        return [self._to_domain(r, events_by_dep.get(str(r.id), [])) for r in rows]

    # -- interface -----------------------------------------------------------

    def create(self, repository: dict[str, Any], *, owner_key: str = "", installation_id: int | None = None) -> Deployment:
        from access_control import _as_uuid, find_or_create_project_for_deployment

        deployment_id = str(uuid4())
        now = datetime.now(timezone.utc)
        slug = make_slug(repository.get("name", ""), deployment_id)
        raw_uid = _as_uuid(owner_key) if owner_key.startswith("user:") else None
        gh_inst = installation_id
        if gh_inst is None and owner_key.startswith("installation:"):
            try:
                gh_inst = int(owner_key.split(":", 1)[1])
            except ValueError:
                gh_inst = None
        gh_repo_id = repository.get("id") if isinstance(repository, dict) else None
        repo_name = (repository.get("name") if isinstance(repository, dict) else None) or slug
        try:
            from apps.backend.models.user import User
        except ImportError:
            from models.user import User

        with self.db.session() as s:
            persisted_uid = raw_uid if (raw_uid is not None and s.get(User, raw_uid) is not None) else None
            repo_info_payload = dict(repository) if isinstance(repository, dict) else {}
            if owner_key.startswith("user:") and persisted_uid is None:
                repo_info_payload["_owner_key"] = owner_key

            project = find_or_create_project_for_deployment(
                s,
                user_id=persisted_uid,
                github_installation_id=gh_inst,
                github_repo_id=int(gh_repo_id) if gh_repo_id is not None else None,
                name=str(repo_name),
                slug=slug,
            )
            row_kwargs: dict[str, Any] = {
                "id": deployment_id,
                "project_id": str(project.id),
                "triggered_by_user_id": str(persisted_uid) if persisted_uid else None,
                "github_installation_id": gh_inst,
                "slug": slug,
                "repository": repository,
                "repository_info": repo_info_payload,
                "state": DeploymentState.PROJECT_CREATED.value,
                "version": 1,
                "created_at": now,
                "updated_at": now,
            }
            if hasattr(DeploymentRow, "owner_key"):
                row_kwargs["owner_key"] = owner_key
            if hasattr(DeploymentRow, "installation_id"):
                row_kwargs["installation_id"] = gh_inst
            s.add(DeploymentRow(**row_kwargs))
            s.commit()
        return self.transition(deployment_id, DeploymentState.REPOSITORIES_UPLOADED)

    def get(self, deployment_id: str) -> Deployment | None:
        with self.db.session() as s:
            return self._load(s, deployment_id)

    def list_all(self) -> list[Deployment]:
        with self.db.session() as s:
            rows = s.query(DeploymentRow).order_by(DeploymentRow.created_at.desc()).all()
            return self._load_many(s, rows)

    def list_for_owner(self, owner_key: str) -> list[Deployment]:
        from access_control import _as_uuid

        with self.db.session() as s:
            if owner_key.startswith("user:"):
                uid = _as_uuid(owner_key)
                all_rows = s.query(DeploymentRow).order_by(DeploymentRow.created_at.desc()).all()
                uid_str = str(uid) if uid else None
                matching = [
                    r
                    for r in all_rows
                    if (uid_str and r.triggered_by_user_id is not None and str(r.triggered_by_user_id) == uid_str)
                    or (isinstance(r.repository_info, dict) and r.repository_info.get("_owner_key") == owner_key)
                ]
                return self._load_many(s, matching)
            if owner_key.startswith("installation:"):
                try:
                    inst_id = int(owner_key.split(":", 1)[1])
                except ValueError:
                    return []
                rows = (
                    s.query(DeploymentRow)
                    .filter(DeploymentRow.github_installation_id == inst_id)
                    .order_by(DeploymentRow.created_at.desc())
                    .all()
                )
                return self._load_many(s, rows)
            return []

    def list_by_state(self, states: set[DeploymentState]) -> list[Deployment]:
        with self.db.session() as s:
            rows = (
                s.query(DeploymentRow)
                .filter(DeploymentRow.state.in_([st.value for st in states]))
                .all()
            )
            return self._load_many(s, rows)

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
