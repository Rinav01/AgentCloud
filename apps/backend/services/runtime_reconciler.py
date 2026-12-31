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


def _default_cleanup_sandbox(sandbox_id: str) -> bool:
    """Best-effort cleanup of an orphaned sandbox workspace via docker-tester."""
    try:
        import httpx
        try:
            from config import settings
        except ImportError:
            from apps.backend.config import settings

        base_url = (settings.DOCKER_TESTER_URL or "").rstrip("/")
        if not base_url:
            return False
        headers = {}
        if getattr(settings, "DOCKER_TESTER_TOKEN", None):
            headers["Authorization"] = f"Bearer {settings.DOCKER_TESTER_TOKEN}"
        resp = httpx.delete(f"{base_url}/workspaces/{sandbox_id}", headers=headers, timeout=5.0)
        return resp.status_code in (200, 204, 404)
    except Exception:
        return False


def recover_interrupted_in_flight_deployments_sync(
    *,
    sql_store: Any = None,
    durable_store: Any = None,
    cleanup_sandbox_fn: Any = None,
) -> dict[str, int]:
    """Mark orphaned in-flight deployments as ERROR on backend startup and clean up stale sandboxes."""
    try:
        from deployment import DeploymentState, IN_FLIGHT_STATES
    except ImportError:
        from apps.backend.deployment import DeploymentState, IN_FLIGHT_STATES

    if sql_store is None:
        try:
            from dependencies import get_deployment_store
        except ImportError:
            from apps.backend.dependencies import get_deployment_store
        sql_store = get_deployment_store()

    if durable_store is None:
        try:
            from deployment_routes import deployment_store as _durable_store
        except ImportError:
            from apps.backend.deployment_routes import deployment_store as _durable_store
        durable_store = _durable_store

    cleanup_fn = cleanup_sandbox_fn or _default_cleanup_sandbox
    msg = "Pipeline was interrupted by a backend restart — click Retry Deployment to resume."
    in_flight_names = {s.value if hasattr(s, "value") else str(s) for s in IN_FLIGHT_STATES}
    handled_ids: set[str] = set()
    recovered = 0
    cleaned = 0

    try:
        if hasattr(sql_store, "list_all"):
            sql_items = sql_store.list_all()
        elif hasattr(sql_store, "list_by_state"):
            sql_items = list(sql_store.list_by_state(set(IN_FLIGHT_STATES)))
        else:
            sql_items = []
    except Exception as exc:
        logger.debug("Skipping SQL startup recovery: %s", exc)
        sql_items = []

    for dep in sql_items:
        dep_state_str = dep.state.value if hasattr(dep.state, "value") else str(dep.state)
        if dep_state_str not in in_flight_names:
            continue
        old_sbx = getattr(dep, "sandbox_id", None)
        try:
            target_err = type(dep.state)("ERROR") if hasattr(dep.state, "value") else DeploymentState.ERROR
            sql_store.transition(dep.id, target_err, error=msg, sandbox_id=None)
            handled_ids.add(dep.id)
            recovered += 1
        except Exception as exc:
            logger.warning("Failed recovering SQL deployment %s: %s", dep.id, exc)
            continue

        try:
            dur = durable_store.get(dep.id)
            if dur is not None:
                durable_store.update_fields(dep.id, state="ERROR", error=msg, sandbox_id=None)
        except Exception as exc:
            logger.debug("Failed syncing recovered durable deployment %s: %s", dep.id, exc)

        if old_sbx:
            try:
                if cleanup_fn(old_sbx):
                    cleaned += 1
            except Exception:
                pass

    try:
        dur_items = durable_store.list_all()
    except Exception:
        dur_items = []

    for dur in dur_items:
        if dur.id in handled_ids:
            continue
        dur_state = dur.state.value if hasattr(dur.state, "value") else str(dur.state)
        if dur_state not in in_flight_names:
            continue
        old_sbx = getattr(dur, "sandbox_id", None)
        try:
            durable_store.update_fields(dur.id, state="ERROR", error=msg, sandbox_id=None)
            recovered += 1
        except Exception:
            continue
        if old_sbx:
            try:
                if cleanup_fn(old_sbx):
                    cleaned += 1
            except Exception:
                pass

    if recovered > 0:
        logger.warning(
            "Recovered %d interrupted in-flight deployment(s) on startup (sandboxes_cleaned=%d)",
            recovered,
            cleaned,
        )
    return {"recovered": recovered, "sandboxes_cleaned": cleaned}


async def recover_interrupted_in_flight_deployments_async() -> dict[str, int]:
    """Run startup recovery of interrupted in-flight deployments without blocking the event loop."""
    return await asyncio.to_thread(recover_interrupted_in_flight_deployments_sync)
