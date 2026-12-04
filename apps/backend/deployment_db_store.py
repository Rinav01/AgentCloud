"""deployment_db_store.py
-----------------------
PostgreSQL / SQLAlchemy implementation of the Member 4 Deployment Store.
Enforces Optimistic Concurrency Control (OCC) at the database layer with atomic
UPDATE statements checking ``version == expected_version``.
"""

from __future__ import annotations

import logging
import os
import pickle
import uuid
from dataclasses import asdict, is_dataclass
from datetime import datetime, timezone
from enum import Enum
from typing import Any, Optional

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

try:
    from apps.backend.adapters.contracts import (
        DeploymentHandle,
        IssueSeverity,
        NormalizedIssue,
        TestResult,
        ValidatedScanReport,
    )
    from apps.backend.deployment_state import (
        ALLOWED_TRANSITIONS,
        ConcurrencyConflictError,
        DeploymentRecord,
        DeploymentState,
        InvalidStateTransitionError,
        RemediationAttemptRecord,
    )
    from apps.backend.models.deployment import Deployment, DeploymentEvent, RemediationAttempt
except ImportError:
    from adapters.contracts import (
        DeploymentHandle,
        IssueSeverity,
        NormalizedIssue,
        TestResult,
        ValidatedScanReport,
    )
    from deployment_state import (
        ALLOWED_TRANSITIONS,
        ConcurrencyConflictError,
        DeploymentRecord,
        DeploymentState,
        InvalidStateTransitionError,
        RemediationAttemptRecord,
    )
    from models.deployment import Deployment, DeploymentEvent, RemediationAttempt

logger = logging.getLogger("agentcloud.backend.deployment_db_store")


def _serialize_json_value(obj: Any) -> Any:
    if obj is None:
        return None
    if isinstance(obj, datetime):
        return obj.isoformat()
    if isinstance(obj, Enum):
        return obj.value
    if is_dataclass(obj):
        return _serialize_json_value(asdict(obj))
    if isinstance(obj, dict):
        return {k: _serialize_json_value(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_serialize_json_value(x) for x in obj]
    return obj


def _coerce_uuid(raw_id: str) -> uuid.UUID:
    try:
        return uuid.UUID(str(raw_id))
    except (ValueError, TypeError):
        return uuid.uuid5(uuid.NAMESPACE_OID, str(raw_id))


def _deserialize_scan_report(raw: Any) -> Optional[ValidatedScanReport]:
    if raw is None or isinstance(raw, ValidatedScanReport):
        return raw
    if not isinstance(raw, dict):
        return None
    issues: list[NormalizedIssue] = []
    for item in raw.get("issues") or []:
        if not isinstance(item, dict):
            continue
        raw_sev = str(item.get("severity") or "warning")
        try:
            sev = IssueSeverity(raw_sev)
        except ValueError:
            sev = IssueSeverity.BLOCKER if raw_sev == "error" else IssueSeverity.WARNING
        issues.append(
            NormalizedIssue(
                id=str(item.get("id") or ""),
                severity=sev,
                deployment_blocking=bool(item.get("deployment_blocking", False)),
                component=str(item.get("component") or "root"),
                message=str(item.get("message") or ""),
                remediable_by_agent=bool(item.get("remediable_by_agent", False)),
                target_path=item.get("target_path"),
                actions=list(item.get("actions") or []),
            )
        )
    scanned_at = raw.get("scanned_at")
    if isinstance(scanned_at, str):
        try:
            scanned_at = datetime.fromisoformat(scanned_at)
        except ValueError:
            scanned_at = datetime.now(timezone.utc)
    elif not isinstance(scanned_at, datetime):
        scanned_at = datetime.now(timezone.utc)
    return ValidatedScanReport(
        repository_name=str(raw.get("repository_name") or ""),
        commit_sha=str(raw.get("commit_sha") or "HEAD"),
        deployment_ready=bool(raw.get("deployment_ready", False)),
        blocking_count=int(raw.get("blocking_count", 0)),
        warning_count=int(raw.get("warning_count", 0)),
        issues=issues,
        raw_analysis=dict(raw.get("raw_analysis") or {}),
        scanned_at=scanned_at,
    )


def _deserialize_test_result(raw: Any) -> Optional[TestResult]:
    if raw is None or isinstance(raw, TestResult):
        return raw
    if not isinstance(raw, dict):
        return None
    return TestResult(
        passed=bool(raw.get("passed", False)),
        exit_code=int(raw.get("exit_code", 1)),
        stdout=str(raw.get("stdout") or ""),
        stderr=str(raw.get("stderr") or ""),
        duration_ms=int(raw.get("duration_ms", 0)),
        test_suite=raw.get("test_suite"),
        error_summary=raw.get("error_summary"),
    )


def _deserialize_deployment_handle(raw: Any) -> Optional[DeploymentHandle]:
    if raw is None or isinstance(raw, DeploymentHandle):
        return raw
    if not isinstance(raw, dict):
        return None
    return DeploymentHandle(
        deployment_id=str(raw.get("deployment_id") or ""),
        artifact_hash=str(raw.get("artifact_hash") or ""),
        container_id=raw.get("container_id"),
        url=raw.get("url"),
        health_status=str(raw.get("health_status") or "UNKNOWN"),
        metadata=dict(raw.get("metadata") or {}),
    )


def model_to_record(model: Deployment) -> DeploymentRecord:
    """Convert a SQLAlchemy Deployment model into a domain DeploymentRecord."""
    remediation_records = [
        RemediationAttemptRecord(
            attempt_number=att.attempt_number,
            git_diff=att.git_diff,
            files_modified=att.files_modified or [],
            timestamp=att.created_at,
        )
        for att in (model.remediation_history or [])
    ]
    event_dicts = [
        {
            "state": ev.state,
            "version": ev.version,
            "event_type": ev.event_type,
            "payload": ev.payload,
            "error": ev.error,
            "timestamp": ev.created_at.isoformat() if ev.created_at else None,
        }
        for ev in (model.events or [])
    ]

    raw_state = str(model.state or DeploymentState.QUEUED.value)
    try:
        parsed_state: DeploymentState | str = DeploymentState(raw_state)
    except ValueError:
        parsed_state = raw_state

    repo_info = dict(model.repository_info or {})
    external_id = repo_info.get("_external_id")
    record = DeploymentRecord(
        id=str(external_id or model.id),
        repository=repo_info,
        owner_key=getattr(model, "owner_key", "") or "",
        state=parsed_state,  # type: ignore[arg-type]
        version=model.version,
        initial_commit_sha=model.initial_commit_sha,
        approved_artifact_hash=model.approved_artifact_hash,
        workspace_snapshot_uri=model.workspace_snapshot_uri,
        scan_report=_deserialize_scan_report(model.scan_report),
        last_test_result=_deserialize_test_result(model.last_test_result),
        deployment_handle=_deserialize_deployment_handle(model.deployment_handle),
        sandbox_id=model.sandbox_id,
        error=model.error,
        requires_manual_approval=model.requires_manual_approval,
        approved_by=model.approved_by,
        approval_expires_at=getattr(model, "approval_expires_at", None),
        created_at=model.created_at,
        updated_at=model.updated_at,
        remediation_history=remediation_records,
        events=event_dicts,
    )
    return record


class SqlAlchemyDeploymentStore:
    """Async database-backed deployment store implementing OCC."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def create(
        self,
        repository: dict[str, Any],
        initial_commit_sha: Optional[str] = None,
        project_id: Optional[uuid.UUID] = None,
        repository_id: Optional[uuid.UUID] = None,
        owner_key: str = "",
    ) -> DeploymentRecord:
        dep_id = uuid.uuid4()
        now = datetime.now(timezone.utc)
        model = Deployment(
            id=dep_id,
            project_id=project_id,
            repository_id=repository_id,
            owner_key=owner_key,
            repository_info=repository or {},
            state=DeploymentState.QUEUED.value,
            version=1,
            initial_commit_sha=initial_commit_sha,
            created_at=now,
            updated_at=now,
        )
        init_event = DeploymentEvent(
            id=uuid.uuid4(),
            deployment_id=dep_id,
            state=DeploymentState.QUEUED.value,
            version=1,
            event_type="STATE_CHANGE",
            payload={"initial_commit_sha": initial_commit_sha},
            created_at=now,
        )
        self.session.add(model)
        self.session.add(init_event)
        await self.session.commit()
        await self.session.refresh(model)
        return model_to_record(model)

    async def get(self, deployment_id: str) -> Optional[DeploymentRecord]:
        try:
            dep_uuid = uuid.UUID(deployment_id)
        except ValueError:
            return None

        stmt = select(Deployment).where(Deployment.id == dep_uuid)
        result = await self.session.execute(stmt)
        model = result.scalar_one_or_none()
        if not model:
            return None
        return model_to_record(model)

    async def transition(
        self,
        deployment_id: str,
        target_state: DeploymentState,
        expected_version: int,
        error: Optional[str] = None,
        **updates_dict: Any,
    ) -> DeploymentRecord:
        try:
            dep_uuid = uuid.UUID(deployment_id)
        except ValueError:
            raise KeyError(f"Invalid deployment ID format: {deployment_id}")

        stmt = select(Deployment).where(Deployment.id == dep_uuid)
        result = await self.session.execute(stmt)
        model = result.scalar_one_or_none()
        if not model:
            raise KeyError(f"Deployment {deployment_id} not found")

        current_state = DeploymentState(model.state)
        if target_state not in ALLOWED_TRANSITIONS[current_state]:
            raise InvalidStateTransitionError(
                f"Cannot transition from {current_state} to {target_state}"
            )

        now = datetime.now(timezone.utc)
        new_version = expected_version + 1

        update_values: dict[str, Any] = {
            "state": target_state.value,
            "version": new_version,
            "updated_at": now,
        }
        if error:
            update_values["error"] = error

        for key, val in updates_dict.items():
            if hasattr(Deployment, key):
                update_values[key] = _serialize_json_value(val)

        # Atomic OCC update: only updates if current version matches expected_version
        update_stmt = (
            update(Deployment)
            .where(Deployment.id == dep_uuid, Deployment.version == expected_version)
            .values(**update_values)
        )
        update_result = await self.session.execute(update_stmt)

        if update_result.rowcount == 0:
            raise ConcurrencyConflictError(
                f"Version conflict for deployment {deployment_id}: expected {expected_version}"
            )

        # Log transition event
        event = DeploymentEvent(
            id=uuid.uuid4(),
            deployment_id=dep_uuid,
            state=target_state.value,
            version=new_version,
            event_type="STATE_CHANGE",
            error=error,
            created_at=now,
        )
        self.session.add(event)
        await self.session.commit()

        fresh_stmt = select(Deployment).where(Deployment.id == dep_uuid)
        fresh_res = await self.session.execute(fresh_stmt)
        updated_model = fresh_res.scalar_one()
        return model_to_record(updated_model)


class SyncSqlAlchemyDeploymentStore:
    """Synchronous database-backed deployment store bound to a single SQLAlchemy Session.
    Ideal for synchronous unit tests.
    """

    def __init__(self, session: Session) -> None:
        self.session = session

    def create(
        self,
        repository: Optional[dict[str, Any]] = None,
        initial_commit_sha: Optional[str] = None,
        project_id: Optional[uuid.UUID] = None,
        repository_id: Optional[uuid.UUID] = None,
        deployment_id: Optional[str] = None,
        owner_key: str = "",
        approval_expires_at: Optional[datetime] = None,
    ) -> DeploymentRecord:
        dep_uuid = _coerce_uuid(deployment_id) if deployment_id else uuid.uuid4()
        repo_payload = dict(repository or {})
        if deployment_id and str(dep_uuid) != str(deployment_id):
            repo_payload["_external_id"] = deployment_id
        now = datetime.now(timezone.utc)
        model = Deployment(
            id=dep_uuid,
            project_id=project_id,
            repository_id=repository_id,
            owner_key=owner_key,
            repository_info=repo_payload,
            state=DeploymentState.QUEUED.value,
            version=1,
            initial_commit_sha=initial_commit_sha,
            approval_expires_at=approval_expires_at,
            created_at=now,
            updated_at=now,
        )
        init_event = DeploymentEvent(
            id=uuid.uuid4(),
            deployment_id=dep_uuid,
            state=DeploymentState.QUEUED.value,
            version=1,
            event_type="STATE_CHANGE",
            payload={"initial_commit_sha": initial_commit_sha},
            created_at=now,
        )
        self.session.add(model)
        self.session.add(init_event)
        self.session.commit()
        self.session.refresh(model)
        return model_to_record(model)

    def get(self, deployment_id: str) -> Optional[DeploymentRecord]:
        dep_uuid = _coerce_uuid(deployment_id)
        stmt = select(Deployment).where(Deployment.id == dep_uuid)
        model = self.session.execute(stmt).scalar_one_or_none()
        if not model:
            return None
        return model_to_record(model)

    def transition(
        self,
        deployment_id: str,
        target_state: DeploymentState,
        expected_version: int,
        error: Optional[str] = None,
        **updates_dict: Any,
    ) -> DeploymentRecord:
        dep_uuid = _coerce_uuid(deployment_id)
        stmt = select(Deployment).where(Deployment.id == dep_uuid)
        model = self.session.execute(stmt).scalar_one_or_none()
        if not model:
            raise KeyError(f"Deployment {deployment_id} not found")

        current_state = DeploymentState(model.state)
        if target_state not in ALLOWED_TRANSITIONS[current_state]:
            raise InvalidStateTransitionError(
                f"Cannot transition from {current_state} to {target_state}"
            )

        now = datetime.now(timezone.utc)
        new_version = expected_version + 1

        update_values: dict[str, Any] = {
            "state": target_state.value,
            "version": new_version,
            "updated_at": now,
        }
        if error:
            update_values["error"] = error

        for key, val in updates_dict.items():
            if hasattr(Deployment, key):
                update_values[key] = _serialize_json_value(val)

        # Atomic OCC update: only updates if current version matches expected_version
        update_stmt = (
            update(Deployment)
            .where(Deployment.id == dep_uuid, Deployment.version == expected_version)
            .values(**update_values)
        )
        update_result = self.session.execute(update_stmt)

        if update_result.rowcount == 0:
            raise ConcurrencyConflictError(
                f"Version conflict for deployment {deployment_id}: expected {expected_version}"
            )

        event = DeploymentEvent(
            id=uuid.uuid4(),
            deployment_id=dep_uuid,
            state=target_state.value,
            version=new_version,
            event_type="STATE_CHANGE",
            error=error,
            created_at=now,
        )
        self.session.add(event)
        self.session.commit()

        fresh_stmt = select(Deployment).where(Deployment.id == dep_uuid)
        updated_model = self.session.execute(fresh_stmt).scalar_one()
        return model_to_record(updated_model)


class SqlDurableDeploymentStore:
    """Thread-safe PostgreSQL-backed store unifying Member 4 orchestrations across API and Celery."""

    def __init__(self, database) -> None:
        self.db = database

    def create(
        self,
        repository: Optional[dict[str, Any]] = None,
        initial_commit_sha: Optional[str] = None,
        deployment_id: Optional[str] = None,
        owner_key: str = "",
        approval_expires_at: Optional[datetime] = None,
    ) -> DeploymentRecord:
        with self.db.session() as s:
            return SyncSqlAlchemyDeploymentStore(s).create(
                repository=repository,
                initial_commit_sha=initial_commit_sha,
                deployment_id=deployment_id,
                owner_key=owner_key,
                approval_expires_at=approval_expires_at,
            )

    def get(self, deployment_id: str) -> Optional[DeploymentRecord]:
        with self.db.session() as s:
            return SyncSqlAlchemyDeploymentStore(s).get(deployment_id)

    def list_all(self) -> list[DeploymentRecord]:
        with self.db.session() as s:
            models = s.execute(select(Deployment).order_by(Deployment.created_at.desc())).scalars().all()
            return [model_to_record(m) for m in models]

    def list_for_owner(self, owner_key: str) -> list[DeploymentRecord]:
        with self.db.session() as s:
            models = (
                s.execute(
                    select(Deployment)
                    .where(Deployment.owner_key == owner_key)
                    .order_by(Deployment.created_at.desc())
                )
                .scalars()
                .all()
            )
            return [model_to_record(m) for m in models]

    def update_fields(self, deployment_id: str, **updates: Any) -> Optional[DeploymentRecord]:
        dep_uuid = _coerce_uuid(deployment_id)
        with self.db.session() as s:
            model = s.execute(select(Deployment).where(Deployment.id == dep_uuid)).scalar_one_or_none()
            if not model:
                return None
            for key, val in updates.items():
                if hasattr(Deployment, key):
                    setattr(model, key, _serialize_json_value(val))
            model.updated_at = datetime.now(timezone.utc)
            s.commit()
            s.refresh(model)
            return model_to_record(model)

    def record_remediation_attempt(self, deployment_id: str, attempt: RemediationAttemptRecord) -> None:
        dep_uuid = _coerce_uuid(deployment_id)
        with self.db.session() as s:
            s.add(
                RemediationAttempt(
                    id=uuid.uuid4(),
                    deployment_id=dep_uuid,
                    attempt_number=attempt.attempt_number,
                    git_diff=attempt.git_diff,
                    files_modified=list(attempt.files_modified or []),
                    created_at=attempt.timestamp,
                )
            )
            s.commit()

    def transition(
        self,
        deployment_id: str,
        target_state: DeploymentState,
        expected_version: int,
        error: Optional[str] = None,
        **updates: Any,
    ) -> DeploymentRecord:
        with self.db.session() as s:
            return SyncSqlAlchemyDeploymentStore(s).transition(
                deployment_id=deployment_id,
                target_state=target_state,
                expected_version=expected_version,
                error=error,
                **updates,
            )

    def clear_transient_history(self, deployment_id: str) -> None:
        dep_uuid = _coerce_uuid(deployment_id)
        with self.db.session() as s:
            s.query(DeploymentEvent).filter(DeploymentEvent.deployment_id == dep_uuid).delete()
            s.commit()

    def delete(self, deployment_id: str) -> None:
        dep_uuid = _coerce_uuid(deployment_id)
        with self.db.session() as s:
            model = s.execute(select(Deployment).where(Deployment.id == dep_uuid)).scalar_one_or_none()
            if model is not None:
                s.delete(model)
                s.commit()


def migrate_legacy_pickle_to_sql(
    sql_store: SqlDurableDeploymentStore,
    pickle_path: str = "/tmp/agentcloud_durable_deployments.pkl",
) -> int:
    """One-time migration of legacy /tmp pickle records into PostgreSQL."""
    if not os.path.exists(pickle_path):
        return 0
    try:
        with open(pickle_path, "rb") as f:
            data = pickle.load(f)
    except Exception:
        return 0
    if not isinstance(data, dict):
        return 0

    imported = 0
    for dep_id, rec in data.items():
        if sql_store.get(dep_id) is not None:
            continue
        try:
            dep_uuid = _coerce_uuid(dep_id)
            with sql_store.db.session() as s:
                state_val = rec.state.value if hasattr(rec.state, "value") else str(rec.state)
                model = Deployment(
                    id=dep_uuid,
                    owner_key=getattr(rec, "owner_key", "") or "",
                    repository_info=getattr(rec, "repository", {}) or {},
                    state=state_val,
                    version=int(getattr(rec, "version", 1) or 1),
                    initial_commit_sha=getattr(rec, "initial_commit_sha", None),
                    approved_artifact_hash=getattr(rec, "approved_artifact_hash", None),
                    workspace_snapshot_uri=getattr(rec, "workspace_snapshot_uri", None),
                    scan_report=_serialize_json_value(getattr(rec, "scan_report", None)),
                    last_test_result=_serialize_json_value(getattr(rec, "last_test_result", None)),
                    deployment_handle=_serialize_json_value(getattr(rec, "deployment_handle", None)),
                    sandbox_id=getattr(rec, "sandbox_id", None),
                    error=getattr(rec, "error", None),
                    requires_manual_approval=bool(getattr(rec, "requires_manual_approval", False)),
                    approved_by=getattr(rec, "approved_by", None),
                    approval_expires_at=getattr(rec, "approval_expires_at", None),
                    created_at=getattr(rec, "created_at", datetime.now(timezone.utc)),
                    updated_at=getattr(rec, "updated_at", datetime.now(timezone.utc)),
                )
                s.add(model)
                s.commit()
                imported += 1
        except Exception as exc:
            logger.warning("Skipping legacy pickle record %s during migration: %s", dep_id, exc)

    try:
        os.replace(pickle_path, f"{pickle_path}.migrated")
    except Exception:
        pass
    return imported
