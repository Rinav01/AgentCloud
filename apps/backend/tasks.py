"""Celery tasks. Only IDs cross the queue: deployments are loaded from Postgres and the
worker mints its own short-lived GitHub installation token when it needs to clone.
"""

import asyncio
import logging
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from celery.signals import worker_process_init, worker_ready

from worker import celery_app

repo_scanner_path = Path(__file__).resolve().parents[2] / "services" / "repo-scanner"
if str(repo_scanner_path) not in sys.path:
    sys.path.insert(0, str(repo_scanner_path))

from config import settings
from deployment import IN_FLIGHT_STATES, WAITING_STATES, DeploymentState
from logging_config import configure_logging

logger = logging.getLogger("agentcloud.worker.tasks")

# Longer than the broker visibility timeout: by then a lost task would have been redelivered.
STUCK_AFTER = timedelta(hours=3)
# Approval / secrets requests that nobody answers would otherwise hold a sandbox forever.
WAITING_EXPIRES_AFTER = timedelta(hours=24)


@worker_process_init.connect
def _init_logging(**_):
    configure_logging(settings.LOG_LEVEL)


from contextlib import contextmanager

@contextmanager
def _deployment_lock(deployment_id: str, timeout: int = 900):
    """Best-effort Redis distributed lock complementing Postgres OCC checks."""
    lock = None
    try:
        import redis
        client = redis.Redis.from_url(settings.REDIS_URL, socket_connect_timeout=1, socket_timeout=2)
        lock = client.lock(f"lock:deployment:{deployment_id}", timeout=timeout, blocking_timeout=5)
        if not lock.acquire(blocking=True):
            logger.warning("deployment lock busy; continuing under OCC protection", extra={"deployment_id": deployment_id})
            lock = None
    except Exception:
        lock = None
    try:
        yield
    finally:
        if lock is not None:
            try:
                lock.release()
            except Exception:
                pass


@celery_app.task(bind=True, name="run_deployment_pipeline")
def run_deployment_pipeline(
    self,
    deployment_id: str,
    repository: dict | None = None,
    access_token: str | None = None,
    target_revision: str | None = None,
    require_manual_approval: bool = False,
):
    """Advance one deployment through the pipeline (resumes after approval/secrets)."""
    with _deployment_lock(deployment_id):
        if repository is not None:
            from deployment_routes import _run_pipeline_background

            logger.info("orchestrator pipeline start", extra={"deployment_id": deployment_id})
            asyncio.run(_run_pipeline_background(deployment_id, access_token or "", require_manual_approval))
            return {"status": "completed", "deployment_id": deployment_id}

        from dependencies import build_orchestrator

        logger.info("pipeline start", extra={"deployment_id": deployment_id})
        deployment = asyncio.run(build_orchestrator().run(deployment_id))
        logger.info("pipeline stop", extra={"deployment_id": deployment_id, "state": str(deployment.state)})
        return {"status": str(deployment.state), "deployment_id": deployment_id}


@celery_app.task(name="reconcile_apps")
def reconcile_apps():
    """Compare app containers with the database.

    - containers whose deployment no longer exists are removed;
    - RUNNING deployments whose container vanished go to ERROR;
    - deployments stuck in a worker stage with no worker behind them (e.g. after a crash and
      a lost message) are moved to ERROR so the user can redeploy;
    - deployments waiting for approval/secrets for more than a day release their sandbox.
    """
    from dependencies import get_deployment_store, get_docker_tester, get_session_store

    store = get_deployment_store()
    client = get_docker_tester()
    report = {"removed_orphans": [], "marked_error": []}

    apps = {a["slug"]: a for a in client.list_apps() if a.get("slug")}
    known = {d.slug: d for d in store.list_by_state(set(DeploymentState))}

    for slug in apps:
        if slug not in known:
            client.remove_app(slug)
            report["removed_orphans"].append(slug)

    for deployment in store.list_by_state({DeploymentState.RUNNING}):
        app = apps.get(deployment.slug)
        if app is None or app.get("status") not in {"running", "restarting"}:
            store.transition(deployment.id, DeploymentState.ERROR, error="App container is not running")
            report["marked_error"].append(deployment.id)

    now = datetime.now(timezone.utc)
    expiries = [
        (IN_FLIGHT_STATES, now - STUCK_AFTER, "Pipeline timed out; redeploy to retry"),
        (WAITING_STATES, now - WAITING_EXPIRES_AFTER, "Waited too long for approval or secrets; redeploy to retry"),
    ]
    for states, cutoff, reason in expiries:
        for deployment in store.list_by_state(set(states)):
            if deployment.updated_at >= cutoff:
                continue
            store.transition(deployment.id, DeploymentState.ERROR, error=reason)
            report["marked_error"].append(deployment.id)
            if deployment.sandbox_id:
                try:
                    client.delete_workspace(deployment.sandbox_id)
                    store.update(deployment.id, sandbox_id=None)
                except Exception:
                    logger.warning("workspace cleanup failed", extra={"deployment_id": deployment.id})

    try:
        get_session_store().purge_expired()
    except Exception:
        logger.warning("session purge failed")

    logger.info("reconciliation", extra={"report": report})
    return report


@worker_ready.connect
def _reconcile_on_start(sender=None, **_):
    try:
        sender.app.send_task("reconcile_apps")
    except Exception:
        logger.warning("could not schedule start-up reconciliation")
