"""Reconcile persisted deployment states against live Docker container statuses."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import logging
import os
import sys
import threading
import time
import uuid
from typing import Any

from sqlalchemy import select

try:
    from db_models import DeploymentRow
    from dependencies import get_database, get_docker_tester, get_durable_deployment_store
    from deployment_state import DeploymentState as DurableDeploymentState
    from models.project import Project
except ImportError:
    from apps.backend.db_models import DeploymentRow
    from apps.backend.dependencies import get_database, get_docker_tester, get_durable_deployment_store
    from apps.backend.deployment_state import DeploymentState as DurableDeploymentState
    from apps.backend.models.project import Project

logger = logging.getLogger("agentcloud.backend.runtime_reconciler")

RECONCILE_MIN_INTERVAL_SECONDS = 15.0
RECENT_UPDATE_GRACE_SECONDS = 30.0

_LIVE_STATES = {"LIVE", "RUNNING"}
_RUNNING_CONTAINER_STATUSES = {"running"}
_STOPPED_CONTAINER_STATUSES = {"exited", "dead", "created", "removing", "paused"}

_last_reconcile_ts: float = 0.0
_reconcile_lock = threading.Lock()


def reset_reconciler_throttle() -> None:
    """Reset the module-level throttle timestamp (primarily for tests)."""
    global _last_reconcile_ts
    _last_reconcile_ts = 0.0


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _sync_durable_state(deployment_id: str, target_state: str) -> None:
    try:
        durable_store = get_durable_deployment_store()
        if durable_store is not None:
            durable_store.update_fields(deployment_id, state=target_state)
    except Exception as exc:
        logger.debug("Durable state sync skipped for '%s': %s", deployment_id, exc)


def reconcile_runtime_states_sync(
    *,
    database: Any = None,
    docker_tester: Any = None,
    force: bool = False,
) -> dict[str, int]:
    """Compare LIVE/RUNNING/STOPPED deployments against docker-tester container state."""
    global _last_reconcile_ts

    from env_validation import is_test_mode

    explicit_deps = database is not None or docker_tester is not None
    if not force and not explicit_deps and is_test_mode():
        return {"checked": 0, "stopped": 0, "restored": 0, "skipped": 1}

    now_mono = time.monotonic()
    if not force and _last_reconcile_ts > 0.0 and (now_mono - _last_reconcile_ts) < RECONCILE_MIN_INTERVAL_SECONDS:
        return {"checked": 0, "stopped": 0, "restored": 0, "skipped": 1}

    if not _reconcile_lock.acquire(blocking=False):
        return {"checked": 0, "stopped": 0, "restored": 0, "skipped": 1}

    try:
        dt = docker_tester or get_docker_tester()
        db = database or get_database()

        try:
            apps = dt.list_apps()
        except Exception as exc:
            logger.debug("Skipping runtime reconciliation (docker-tester unavailable): %s", exc)
            return {"checked": 0, "stopped": 0, "restored": 0, "skipped": 1}

        if not isinstance(apps, list):
            return {"checked": 0, "stopped": 0, "restored": 0, "skipped": 1}

        by_deployment_id: dict[str, str] = {}
        by_slug: dict[str, str] = {}
        for app in apps:
            if not isinstance(app, dict):
                continue
            c_status = str(app.get("status") or "").strip().lower()
            if not c_status:
                continue
            dep_id = str(app.get("deployment_id") or "").strip()
            slug = str(app.get("slug") or "").strip()
            if dep_id:
                by_deployment_id[dep_id] = c_status
            if slug:
                by_slug[slug] = c_status

        now_utc = datetime.now(timezone.utc)
        checked = 0
        stopped = 0
        restored = 0
        durable_updates: list[tuple[str, str]] = []

        with db.session() as session:
            rows = (
                session.execute(
                    select(DeploymentRow).where(DeploymentRow.state.in_(["LIVE", "RUNNING", "STOPPED"]))
                )
                .scalars()
                .all()
            )

            for dep in rows:
                checked += 1
                dep_id = str(dep.id)
                slug = str(dep.slug or "")
                container_status = by_deployment_id.get(dep_id) or by_slug.get(slug)

                repo_dict = dep.repository if isinstance(dep.repository, dict) else {}
                repo_full = str(repo_dict.get("full_name") or "").lower()
                is_demo = repo_full.startswith("agentcloud/demo-")

                updated_utc = _ensure_utc(dep.updated_at)
                recently_updated = (
                    updated_utc is not None
                    and (now_utc - updated_utc).total_seconds() < RECENT_UPDATE_GRACE_SECONDS
                )

                current_state = str(dep.state or "").upper()
                if current_state in _LIVE_STATES:
                    if container_status in _RUNNING_CONTAINER_STATUSES:
                        continue
                    if container_status in _STOPPED_CONTAINER_STATUSES or (
                        container_status is None and not is_demo
                    ):
                        if recently_updated:
                            continue
                        dep.state = "STOPPED"
                        dep.updated_at = now_utc
                        if dep.project_id:
                            try:
                                proj_uuid = uuid.UUID(str(dep.project_id))
                                proj = session.get(Project, proj_uuid)
                                if proj is not None:
                                    proj.status = "STOPPED"
                            except (ValueError, TypeError):
                                pass
                        durable_updates.append((dep_id, "STOPPED"))
                        stopped += 1
                elif current_state == "STOPPED":
                    if container_status in _RUNNING_CONTAINER_STATUSES:
                        dep.state = "LIVE"
                        dep.updated_at = now_utc
                        if dep.project_id:
                            try:
                                proj_uuid = uuid.UUID(str(dep.project_id))
                                proj = session.get(Project, proj_uuid)
                                if proj is not None:
                                    proj.status = "ACTIVE"
                            except (ValueError, TypeError):
                                pass
                        durable_updates.append((dep_id, DurableDeploymentState.RUNNING.value))
                        restored += 1

            if stopped > 0 or restored > 0:
                session.commit()

        # Sync durable store strictly AFTER releasing Postgres row locks above.
        for dep_id, target_state in durable_updates:
            _sync_durable_state(dep_id, target_state)

        _last_reconcile_ts = time.monotonic()
        if stopped > 0 or restored > 0:
            logger.info(
                "Runtime state reconciliation updated deployments (checked=%d, stopped=%d, restored=%d)",
                checked,
                stopped,
                restored,
            )
        return {"checked": checked, "stopped": stopped, "restored": restored, "skipped": 0}
    finally:
        _reconcile_lock.release()


async def reconcile_runtime_states_async(*, force: bool = False) -> dict[str, int]:
    """Run runtime state reconciliation in a worker thread without blocking the event loop."""
    return await asyncio.to_thread(reconcile_runtime_states_sync, force=force)


async def periodic_runtime_reconcile_loop(interval_seconds: int = 60) -> None:
    """Periodically reconcile container state against PostgreSQL deployment rows."""
    while True:
        try:
            await reconcile_runtime_states_async(force=True)
        except Exception as exc:
            logger.debug("Periodic runtime reconciliation error: %s", exc)
        await asyncio.sleep(interval_seconds)
