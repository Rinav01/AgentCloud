"""GitHub App Webhook receiver with HMAC-SHA256 verification and push auto-deploy."""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Request, status

from config import settings
from dependencies import get_deployment_store, get_durable_deployment_store, get_orchestrator
from deployment import IN_FLIGHT_STATES, DeploymentOrchestrator, DeploymentState
from pipeline_queue import PipelineQueue, get_pipeline_queue

logger = logging.getLogger("agentcloud.backend.webhook")

router = APIRouter(prefix="/github", tags=["webhooks"])
webhooks_root_router = APIRouter(tags=["webhooks"])

_ZERO_SHA = "0" * 40


def _verify_signature(secret: str, payload: bytes, signature_header: str) -> None:
    if not secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="GitHub webhook secret not configured",
        )
    if not signature_header or not signature_header.startswith("sha256="):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or malformed webhook signature",
        )
    digest = hmac.new(secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()
    expected = f"sha256={digest}"
    if not hmac.compare_digest(signature_header.strip(), expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid webhook signature",
        )


def _matches_repo(candidate_repo: dict[str, Any], repo_id: Any, full_name: str | None) -> bool:
    if not isinstance(candidate_repo, dict):
        return False
    if repo_id is not None and candidate_repo.get("id") == repo_id:
        return True
    if full_name and candidate_repo.get("full_name") == full_name:
        return True
    return False


@router.post("/webhook", status_code=status.HTTP_202_ACCEPTED)
@webhooks_root_router.post("/webhooks/github", status_code=status.HTTP_202_ACCEPTED)
async def github_webhook(
    request: Request,
    background_tasks: BackgroundTasks,
    x_github_event: str = Header(default="", alias="X-GitHub-Event"),
    x_hub_signature_256: str = Header(default="", alias="X-Hub-Signature-256"),
    store=Depends(get_deployment_store),
    orchestrator: DeploymentOrchestrator = Depends(get_orchestrator),
    queue: PipelineQueue = Depends(get_pipeline_queue),
) -> dict[str, Any]:
    raw_body = await request.body()
    _verify_signature(settings.GITHUB_WEBHOOK_SECRET, raw_body, x_hub_signature_256)

    try:
        payload: dict[str, Any] = json.loads(raw_body.decode("utf-8") or "{}")
    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="Invalid JSON payload")

    if x_github_event == "ping":
        return {"status": "pong"}

    if x_github_event == "installation":
        action = str(payload.get("action") or "")
        inst_id = (payload.get("installation") or {}).get("id")
        if action in {"deleted", "suspend"} and inst_id is not None:
            from dependencies import get_database
            from access_control import record_audit_event
            from sqlalchemy import delete as _sa_delete
            try:
                from apps.backend.models.github_connection import GitHubConnection
            except ImportError:
                from models.github_connection import GitHubConnection

            db = get_database()
            with db.session() as s:
                s.execute(_sa_delete(GitHubConnection).where(GitHubConnection.installation_id == int(inst_id)))
                record_audit_event(
                    s,
                    actor_user_id=None,
                    event_type="connection.removed",
                    target_type="github_installation",
                    target_id=str(inst_id),
                    meta={"reason": f"webhook_installation_{action}"},
                )
                s.commit()
            return {"status": "processed", "event": "installation", "action": action, "installation_id": int(inst_id)}
        return {"status": "ignored", "event": "installation", "action": action}

    if x_github_event == "installation_repositories":
        action = str(payload.get("action") or "")
        inst_id = (payload.get("installation") or {}).get("id")
        removed = payload.get("repositories_removed") or []
        if action == "removed" and inst_id is not None and removed:
            from dependencies import get_database
            from access_control import record_audit_event
            from sqlalchemy import delete as _sa_delete
            try:
                from apps.backend.models.repository import Repository
            except ImportError:
                from models.repository import Repository

            removed_ids = [int(r["id"]) for r in removed if isinstance(r, dict) and r.get("id") is not None]
            db = get_database()
            with db.session() as s:
                if removed_ids:
                    s.execute(_sa_delete(Repository).where(Repository.github_repo_id.in_(removed_ids)))
                record_audit_event(
                    s,
                    actor_user_id=None,
                    event_type="connection.repositories_removed",
                    target_type="github_installation",
                    target_id=str(inst_id),
                    meta={"removed_repo_ids": removed_ids},
                )
                s.commit()
            return {"status": "processed", "event": "installation_repositories", "removed_count": len(removed_ids)}
        return {"status": "ignored", "event": "installation_repositories", "action": action}

    if x_github_event == "push":
        ref = str(payload.get("ref") or "")
        after_sha = str(payload.get("after") or "")
        if not ref.startswith("refs/heads/") or not after_sha or after_sha == _ZERO_SHA:
            return {"status": "ignored", "reason": "non_branch_or_delete_event"}

        repo = payload.get("repository") or {}
        repo_id = repo.get("id")
        full_name = repo.get("full_name")
        default_branch = repo.get("default_branch") or "main"
        pushed_branch = ref.removeprefix("refs/heads/")
        if pushed_branch != default_branch:
            return {"status": "ignored", "reason": f"branch_{pushed_branch}_not_default_{default_branch}"}

        triggered: list[str] = []

        # 1. Trigger redeploy for matching DeploymentStore apps
        all_states = set(DeploymentState)
        for dep in store.list_by_state(all_states):
            if not _matches_repo(dep.repository, repo_id, full_name):
                continue
            if dep.state in IN_FLIGHT_STATES:
                continue
            try:
                await orchestrator.prepare_redeploy(dep.id)
                store.update(dep.id, commit_sha=after_sha)
                queue.enqueue_run(dep.id)
                triggered.append(dep.id)
            except Exception as exc:
                logger.warning("Webhook redeploy skipped for %s: %s", dep.id, exc)

        # 2. Trigger orchestrated runs for durable deployments tracking this repo
        durable_store = get_durable_deployment_store()
        seen_owners: set[str] = set()
        for rec in durable_store.list_all():
            if rec.id in triggered or not _matches_repo(rec.repository, repo_id, full_name):
                continue
            if rec.owner_key and rec.owner_key in seen_owners:
                continue
            seen_owners.add(rec.owner_key)
            new_rec = durable_store.create(
                repository=rec.repository,
                initial_commit_sha=after_sha,
                owner_key=rec.owner_key,
            )
            if settings.USE_CELERY:
                from tasks import run_deployment_pipeline
                run_deployment_pipeline.delay(
                    new_rec.id,
                    new_rec.repository,
                    "",
                    after_sha,
                    rec.requires_manual_approval,
                )
            else:
                from deployment_routes import _run_pipeline_background
                background_tasks.add_task(
                    _run_pipeline_background,
                    new_rec.id,
                    "",
                    rec.requires_manual_approval,
                )
            triggered.append(new_rec.id)

        return {"status": "accepted", "triggered_deployments": triggered, "commit_sha": after_sha}

    return {"status": "ignored", "event": x_github_event}

