"""
remediation_routes.py
---------------------
FastAPI endpoints for the Phase 3 AI Remediation Agent.

Remediation now runs inside the deployment pipeline (REMEDIATING → AWAITING_APPROVAL) and its
results live in the ``remediation_jobs`` table. Routes are scoped by deployment and require a
session that owns the deployment; clients never pass raw sandbox IDs.

Routes
------
  POST  /remediate/{deployment_id}          Re-run the agent while the deployment awaits approval
  GET   /remediate/{deployment_id}/status   Status of the latest remediation job
  GET   /remediate/{deployment_id}/result   Full result (tool calls, diff, user actions)
  GET   /remediate/{deployment_id}/changes  Change manifest for the diff viewer
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from config import settings
from dependencies import get_orchestrator, get_remediation_store
from deployment import Deployment, DeploymentOrchestrator, DeploymentState, InvalidStateTransition
from pipeline_queue import PipelineQueue, get_pipeline_queue
from rate_limit import rate_limited
from session_auth import get_owned_deployment

logger = logging.getLogger("agentcloud.backend.remediation_routes")

router = APIRouter(prefix="/remediate", tags=["remediation"])


# ---------------------------------------------------------------------------
# Response schemas
# ---------------------------------------------------------------------------

class RemediationJobStatus(BaseModel):
    deployment_id: str
    status: str                       # RemediationStatus value
    attempt: int = 1
    issues_resolved: list[str] = []
    issues_skipped: list[str] = []
    files_changed: list[str] = []
    tool_calls_count: int = 0
    error: str | None = None
    result_available: bool = False


def _latest_job(deployment: Deployment, jobs):
    job = jobs.latest(deployment.id)
    if job is None:
        if deployment.state == DeploymentState.REMEDIATING:
            return None
        raise HTTPException(status_code=404, detail="No remediation job found for this deployment.")
    return job


def _extract_durable_attempts(deployment_id: str) -> list[dict[str, Any]]:
    """Extract persisted remediation attempt history (no synthetic/fake diffs)."""
    try:
        from deployment_routes import deployment_store
        durable = deployment_store.get(deployment_id)
    except Exception:
        durable = None
    if durable is None:
        return []
    history = getattr(durable, "remediation_history", None) or []
    entries: list[dict[str, Any]] = []
    for h in history:
        entries.append(
            {
                "attempt": getattr(h, "attempt_number", len(entries) + 1),
                "failed_stage": "REMEDIATING",
                "failure_reason": getattr(h, "reasoning", None) or "Verification issue detected",
                "diagnosis": getattr(h, "reasoning", None) or "Applied automated patch",
                "files_changed": list(getattr(h, "files_modified", None) or []),
                "git_diff": getattr(h, "git_diff", "") or "",
                "result": "completed" if getattr(h, "success", False) else "failed",
            }
        )
    return entries


def _durable_remediation_result(deployment_id: str) -> tuple[str, dict[str, Any]] | None:
    """Return real persisted remediation history for durable deployments if present."""
    try:
        from deployment_routes import deployment_store
        durable = deployment_store.get(deployment_id)
    except Exception:
        return None
    if durable is None:
        return None
    attempts = _extract_durable_attempts(deployment_id)
    if not attempts:
        return None
    state_str = str(durable.state.value if hasattr(durable.state, "value") else durable.state)
    latest = attempts[-1]
    return (
        state_str,
        {
            "deployment_id": deployment_id,
            "status": latest["result"],
            "attempt": latest["attempt"],
            "files_changed": latest["files_changed"],
            "git_diff": latest["git_diff"],
            "diagnosis": latest["diagnosis"],
            "attempts": attempts,
            "tool_calls": [],
            "issues_resolved": [],
            "issues_skipped": [],
            "user_actions": [],
        },
    )


_DIFF_HEADER = re.compile(r"^diff --git a/(.+?) b/(.+)$")


def _files_from_diff(git_diff: str) -> list[str]:
    """List changed paths from ``diff --git`` headers (deleted files get the ``[DELETED] `` prefix)."""
    files: list[str] = []
    lines = git_diff.splitlines()
    for idx, line in enumerate(lines):
        m = _DIFF_HEADER.match(line)
        if not m:
            continue
        if line.startswith("--- git status ---"):
            break
        path = m.group(2)
        deleted = any(
            nxt.startswith("deleted file mode")
            for nxt in lines[idx + 1 : idx + 4]
        )
        entry = f"[DELETED] {path}" if deleted else path
        if entry not in files:
            files.append(entry)
    return files


def _job_has_diff(job: Any) -> bool:
    result = getattr(job, "result", None) or {}
    return bool((result.get("git_diff") or "").strip().split("--- git status ---")[0].strip())


def _best_job_with_diff(deployment: Deployment, jobs, latest: Any) -> Any:
    """The latest job, unless it produced no diff (e.g. a failed/reverted retry) and an earlier one did."""
    if latest is not None and _job_has_diff(latest):
        return latest
    try:
        all_jobs = jobs.list_for(deployment.id) if hasattr(jobs, "list_for") else []
    except Exception:
        all_jobs = []
    for candidate in reversed(list(all_jobs)):
        if _job_has_diff(candidate):
            return candidate
    return latest


def repairs_fingerprint(full_diff: str) -> str:
    """Fingerprint of the exact repairs shown to the user (the full diff).

    Approving repairs sends this back; if the diff changed in between, the
    approval is refused, so nobody approves changes they did not see.
    """
    return "sha256:" + hashlib.sha256((full_diff or "").encode("utf-8")).hexdigest()


def _build_changes_payload(deployment_id: str, state: Any, result: dict[str, Any]) -> dict[str, Any]:
    git_diff: str = result.get("git_diff", "") or ""
    changes = []
    # Some runs record a diff but an empty file list; derive the list from the diff itself.
    changed_files = list(result.get("files_changed") or []) or _files_from_diff(git_diff)
    for file_path in changed_files:
        if file_path.startswith("[DELETED] "):
            actual_path = file_path[len("[DELETED] "):]
            file_diff = _extract_file_diff(actual_path, git_diff) or f"--- {actual_path}\n+++ /dev/null\n"
            change_type = "deleted"
        else:
            actual_path = file_path
            file_diff = _extract_file_diff(file_path, git_diff)
            change_type = "added" if "new file mode" in file_diff else "modified"
        insertions, deletions = _count(file_diff)
        changes.append({
            "file_path": actual_path,
            "change_type": change_type,
            "insertions": insertions,
            "deletions": deletions,
            "diff": file_diff,
        })

    total_insertions, total_deletions = _count(git_diff)
    return {
        "deployment_id": deployment_id,
        "state": state,
        "summary": {
            "files_added": len([c for c in changes if c["change_type"] == "added"]),
            "files_modified": len([c for c in changes if c["change_type"] == "modified"]),
            "files_deleted": len([c for c in changes if c["change_type"] == "deleted"]),
            "total_insertions": total_insertions,
            "total_deletions": total_deletions,
        },
        "changes": changes,
        "full_diff": git_diff,
        "fingerprint": repairs_fingerprint(git_diff),
        "user_actions": result.get("user_actions", []),
    }


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@router.post(
    "/{deployment_id}",
    response_model=RemediationJobStatus,
    status_code=202,
    dependencies=[Depends(rate_limited("remediate", lambda: settings.RATE_LIMIT_REMEDIATIONS_PER_HOUR))],
)
async def rerun_remediation(
    deployment: Deployment = Depends(get_owned_deployment),
    orchestrator: DeploymentOrchestrator = Depends(get_orchestrator),
    queue: PipelineQueue = Depends(get_pipeline_queue),
) -> RemediationJobStatus:
    """Trigger the locked remediation pipeline (manually or from FAILED / AWAITING_APPROVAL)."""
    if deployment.state == DeploymentState.AWAITING_APPROVAL:
        try:
            orchestrator.request_remediation_rerun(deployment.id)
        except InvalidStateTransition as exc:
            raise HTTPException(status_code=409, detail=str(exc))
        queue.enqueue_run(deployment.id)
        return RemediationJobStatus(deployment_id=deployment.id, status="pending")

    if deployment.state in {
        DeploymentState.FAILED,
        DeploymentState.ERROR,
        DeploymentState.RUNNING,
        DeploymentState.LIVE,
    }:
        try:
            orchestrator.store.transition(deployment.id, DeploymentState.REMEDIATING)
        except InvalidStateTransition:
            pass
        try:
            from deployment_events import event_broker

            event_broker.record_log(
                deployment.id,
                "[REMEDIATE] Remediation loop started — preparing sandbox & collecting failure logs...",
            )
        except Exception:
            pass

    if settings.USE_CELERY:
        queue.enqueue_remediation(deployment.id)
        return RemediationJobStatus(deployment_id=deployment.id, status="pending")

    async def _run_manual_heal() -> None:
        try:
            await orchestrator.trigger_remediation(deployment.id)
        except Exception as exc:
            logger.warning("Manual remediation failed for %s: %s", deployment.id, exc)

    asyncio.create_task(_run_manual_heal())
    return RemediationJobStatus(deployment_id=deployment.id, status="running")


@router.get("/{deployment_id}/status", response_model=RemediationJobStatus)
async def get_remediation_status(
    deployment: Deployment = Depends(get_owned_deployment),
    jobs=Depends(get_remediation_store),
) -> RemediationJobStatus:
    """Returns pending/running while the agent works, then completed, failed or blocked_by_user."""
    try:
        job = _latest_job(deployment, jobs)
    except HTTPException:
        job = None

    if job is None:
        synth = _durable_remediation_result(deployment.id)
        if synth is not None:
            _, res = synth
            return RemediationJobStatus(
                deployment_id=deployment.id,
                status="completed",
                attempt=int(res.get("attempt", 1)),
                issues_resolved=list(res.get("issues_resolved", [])),
                issues_skipped=list(res.get("issues_skipped", [])),
                files_changed=list(res.get("files_changed", [])),
                tool_calls_count=len(res.get("tool_calls", [])),
                result_available=True,
            )
        is_active = deployment.state == DeploymentState.REMEDIATING
        return RemediationJobStatus(
            deployment_id=deployment.id,
            status="running" if is_active else "completed",
            attempt=1,
            result_available=False,
        )

    result: dict[str, Any] = job.result or {}
    return RemediationJobStatus(
        deployment_id=deployment.id,
        status=job.status,
        attempt=result.get("attempt", 1),
        issues_resolved=result.get("issues_resolved", []),
        issues_skipped=result.get("issues_skipped", []),
        files_changed=result.get("files_changed", []),
        tool_calls_count=len(result.get("tool_calls", [])),
        error=job.error or result.get("error"),
        result_available=bool(job.result),
    )


@router.get("/{deployment_id}/result")
async def get_remediation_result(
    deployment: Deployment = Depends(get_owned_deployment),
    jobs=Depends(get_remediation_store),
) -> dict[str, Any]:
    """Full RemediationResult: tool-call audit log, git diff, user actions, post-analysis."""
    try:
        job = _latest_job(deployment, jobs)
    except HTTPException:
        job = None

    if job is None or not job.result:
        synth = _durable_remediation_result(deployment.id)
        if synth is not None:
            return synth[1]
        return {
            "deployment_id": deployment.id,
            "status": "idle",
            "attempt": 0,
            "attempts": [],
            "tool_calls": [],
            "git_diff": "",
            "files_changed": [],
            "issues_resolved": [],
            "issues_skipped": [],
            "user_actions": [],
        }
    all_jobs = jobs.list_for(deployment.id) if hasattr(jobs, "list_for") else [job]
    timeline_meta = list(
        getattr(deployment, "remediation_timeline", None)
        or ((deployment.build_result or {}).get("_timeline"))
        or ((deployment.analysis or {}).get("_remediation_timeline"))
        or []
    )
    attempts = []
    for idx, j in enumerate(all_jobs):
        r = j.result or {}
        t = timeline_meta[idx] if idx < len(timeline_meta) and isinstance(timeline_meta[idx], dict) else {}
        raw_outcome = t.get("outcome") or r.get("result") or j.status
        norm_outcome = "succeeded" if raw_outcome in {"completed", "applied"} else raw_outcome
        attempts.append({
            "attempt": t.get("attempt", r.get("attempt", idx + 1)),
            "failed_stage": t.get("stage") or r.get("failed_stage", "REMEDIATING"),
            "failure_class": t.get("failure_class") or r.get("failure_class") or "UNKNOWN",
            "short_root_cause": t.get("short_root_cause") or r.get("failure_reason") or j.error,
            "action": t.get("action") or r.get("diagnosis"),
            "failure_reason": t.get("short_root_cause") or r.get("failure_reason") or j.error,
            "diagnosis": t.get("action") or r.get("diagnosis"),
            "files_changed": t.get("files_changed") or r.get("files_changed", []),
            "git_diff": t.get("git_diff") or r.get("git_diff", ""),
            "result": norm_outcome,
            "outcome": norm_outcome,
            "duration_sec": t.get("duration_sec") or r.get("duration_sec") or 0.0,
            "timestamp": j.created_at.isoformat() if hasattr(j, "created_at") and j.created_at else None,
        })
    return {**(job.result or {}), "attempts": attempts, "timeline": attempts}


def current_changes_payload(deployment: Deployment, jobs) -> dict[str, Any]:
    """The change manifest the diff viewer shows, including its fingerprint.

    Shared by GET /changes and by approval, so both see exactly the same repairs.
    """
    try:
        job = _latest_job(deployment, jobs)
    except HTTPException:
        job = None
    job = _best_job_with_diff(deployment, jobs, job)

    if job is None or not job.result:
        synth = _durable_remediation_result(deployment.id)
        if synth is not None:
            state_str, res = synth
            return _build_changes_payload(deployment.id, state_str, res)
        return {
            "deployment_id": deployment.id,
            "state": deployment.state,
            "summary": {
                "files_added": 0,
                "files_modified": 0,
                "files_deleted": 0,
                "total_insertions": 0,
                "total_deletions": 0,
            },
            "changes": [],
            "full_diff": "",
            "fingerprint": repairs_fingerprint(""),
        }
    return _build_changes_payload(deployment.id, deployment.state, job.result)


@router.get("/{deployment_id}/changes")
async def get_sandbox_changes(
    deployment: Deployment = Depends(get_owned_deployment),
    jobs=Depends(get_remediation_store),
) -> dict[str, Any]:
    """
    Phase 4 handoff endpoint: the git diff and changed file list for the diff inspector UI.
    """
    return current_changes_payload(deployment, jobs)


def _count(diff: str) -> tuple[int, int]:
    lines = diff.splitlines()
    return (
        sum(line.startswith("+") and not line.startswith("+++") for line in lines),
        sum(line.startswith("-") and not line.startswith("---") for line in lines),
    )


def _extract_file_diff(file_path: str, full_diff: str) -> str:
    """Extract the diff section for a specific file from the full git diff output."""
    header = re.compile(rf"^diff --git a/{re.escape(file_path)} b/")
    lines = full_diff.splitlines(keepends=True)
    capturing = False
    file_diff_lines = []

    for line in lines:
        if line.startswith("diff --git"):
            if capturing:
                break  # Next file started
            capturing = bool(header.match(line))
        elif line.startswith("--- git status ---"):
            break

        if capturing:
            file_diff_lines.append(line)

    return "".join(file_diff_lines)
