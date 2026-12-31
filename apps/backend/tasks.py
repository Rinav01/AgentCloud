"""Celery tasks. Only IDs cross the queue: deployments are loaded from Postgres and the
worker mints its own short-lived GitHub installation token when it needs to clone.
"""

import asyncio
from contextlib import contextmanager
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


class _DeploymentLockBusy(RuntimeError):
    """Raised when another worker actively holds the Redis lock for a deployment."""


@worker_process_init.connect
def _init_logging(**_):
    configure_logging(settings.LOG_LEVEL)


def _acquire_redis_client():
    import redis
    client = redis.Redis.from_url(settings.REDIS_URL, socket_connect_timeout=1, socket_timeout=2)
    client.ping()
    return client


@contextmanager
def _deployment_lock(deployment_id: str, timeout: int = 900):
    """Redis distributed lock; fails closed when contended and falls back only if Redis is unreachable."""
    lock = None
    try:
        client = _acquire_redis_client()
    except Exception:
        client = None

    if client is not None:
        lock = client.lock(f"lock:deployment:{deployment_id}", timeout=timeout, blocking_timeout=5)
        if not lock.acquire(blocking=True):
            logger.warning("deployment lock busy; skipping concurrent run", extra={"deployment_id": deployment_id})
            raise _DeploymentLockBusy(f"Lock busy for deployment {deployment_id}")

    try:
        yield
    finally:
        if lock is not None:
            try:
                lock.release()
            except Exception:
                pass


def _consume_clone_token(deployment_id: str, explicit_token: str | None) -> str:
    if explicit_token:
        return explicit_token
    try:
        client = _acquire_redis_client()
        key = f"agentcloud:clone_token:{deployment_id}"
        tok = client.get(key)
        if tok:
            client.delete(key)
            return tok.decode("utf-8") if isinstance(tok, bytes) else str(tok)
    except Exception:
        pass
    return ""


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
    try:
        with _deployment_lock(deployment_id):
            if repository is not None:
                from deployment_routes import _run_pipeline_background

                resolved_token = _consume_clone_token(deployment_id, access_token)
                logger.info("orchestrator pipeline start", extra={"deployment_id": deployment_id})
                asyncio.run(_run_pipeline_background(deployment_id, resolved_token, require_manual_approval))
                return {"status": "completed", "deployment_id": deployment_id}

            from dependencies import build_orchestrator

            logger.info("pipeline start", extra={"deployment_id": deployment_id})
            deployment = asyncio.run(build_orchestrator().run(deployment_id))
            logger.info("pipeline stop", extra={"deployment_id": deployment_id, "state": str(deployment.state)})
            return {"status": str(deployment.state), "deployment_id": deployment_id}
    except _DeploymentLockBusy:
        return {"status": "locked_skip", "deployment_id": deployment_id}


@celery_app.task(bind=True, name="retry_deployment_test")
def retry_deployment_test(self, deployment_id: str):
    """Retry TESTING -> DEPLOYING -> HEALTH_CHECKING from last good image inside Celery worker."""
    try:
        with _deployment_lock(deployment_id):
            from dependencies import build_orchestrator

            deployment = asyncio.run(build_orchestrator().retry_from_last_good_image(deployment_id))
            return {"status": str(deployment.state), "deployment_id": deployment_id}
    except _DeploymentLockBusy:
        return {"status": "locked_skip", "deployment_id": deployment_id}


@celery_app.task(bind=True, name="run_deployment_remediation")
def run_deployment_remediation(self, deployment_id: str):
    """Run manual AI remediation inside Celery worker."""
    try:
        with _deployment_lock(deployment_id):
            from dependencies import build_orchestrator

            deployment = asyncio.run(build_orchestrator().trigger_remediation(deployment_id))
            return {"status": str(deployment.state), "deployment_id": deployment_id}
    except _DeploymentLockBusy:
        return {"status": "locked_skip", "deployment_id": deployment_id}


@celery_app.task(name="reconcile_apps")
def reconcile_apps():
    """Compare app containers with the database (single-leader reconciler).

    - containers whose deployment no longer exists are removed;
    - RUNNING/LIVE deployments whose container vanished/stopped transition to STOPPED;
    - deployments stuck in a worker stage with no worker behind them go to ERROR;
    - deployments waiting for approval/secrets for more than a day release their sandbox.
    """
    from dependencies import get_deployment_store, get_docker_tester, get_session_store

    store = get_deployment_store()
    client = get_docker_tester()
    report = {"removed_orphans": [], "marked_stopped": [], "marked_error": []}

    apps = {a["slug"]: a for a in client.list_apps() if a.get("slug")}
    known = {d.id: d for d in store.list_by_state(set(DeploymentState))}
    known_slugs = {d.slug for d in known.values() if d.slug}

    # Match on deployment id first: a monorepo backend, or an app whose slug changed, runs under a
    # slug the database does not list.
    primary_by_id: dict[str, dict] = {}
    for slug, app in apps.items():
        owner = known.get(str(app.get("deployment_id") or ""))
        if owner is not None:
            if slug != (owner.deployment_result or {}).get("backend_slug"):
                primary_by_id[owner.id] = app
        elif slug not in known_slugs:
            client.remove_app(slug)
            report["removed_orphans"].append(slug)

    for deployment in store.list_by_state({DeploymentState.RUNNING, DeploymentState.LIVE}):
        app = apps.get(deployment.slug) or primary_by_id.get(deployment.id)
        if app is None or app.get("status") not in {"running", "restarting", "sleeping"}:
            store.transition(deployment.id, DeploymentState.STOPPED, error="App container is not running")
            report["marked_stopped"].append(deployment.id)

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


@celery_app.task(name="evaluate_runtime_alerts", ignore_result=True)
def evaluate_runtime_alerts():
    """Periodic task evaluating container metrics and dispatching runtime alerts."""
    try:
        from services.alerting import run_scheduled_alert_sweep
    except ImportError:
        from apps.backend.services.alerting import run_scheduled_alert_sweep

    try:
        with _deployment_lock("alert-sweep", timeout=55):
            return run_scheduled_alert_sweep()
    except _DeploymentLockBusy:
        return {"checked": 0, "alerts_emitted": 0, "errors": 0, "skipped": True}


@worker_ready.connect
def _reconcile_on_start(sender=None, **_):
    try:
        sender.app.send_task("reconcile_apps")
    except Exception:
        logger.warning("could not schedule start-up reconciliation")
