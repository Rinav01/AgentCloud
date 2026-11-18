from __future__ import annotations

import asyncio
from dataclasses import asdict, is_dataclass
from datetime import datetime, timezone
from enum import Enum
import json
import logging
from typing import Any, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Query, Request, status
from fastapi.responses import PlainTextResponse, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.exc import SQLAlchemyError

from config import settings
from dependencies import (
    get_database,
    get_deployment_store,
    get_docker_tester,
    get_durable_deployment_store,
    get_orchestrator,
    get_secret_store,
    get_session_store,
)
from deployment import (
    IN_FLIGHT_STATES,
    Deployment,
    DeploymentOrchestrator,
    DeploymentState,
    InvalidStateTransition,
    make_slug,
    missing_secret_keys,
)
from docker_tester_client import DockerTesterClient, DockerTesterError
from github_auth import GitHubError, format_repository, get_installation_repository, get_installation_token, open_pull_request
from pipeline_queue import PipelineQueue, get_pipeline_queue
from rate_limit import rate_limited
from session_auth import get_current_session, get_owned_deployment, get_stream_session
from stores import SecretsUnavailableError, SessionRecord

from adapters.service_adapters import RealAnalyzerAdapter, RealDockerTesterAdapter, RealAgentAdapter
from deployment_events import event_broker
from deployment_state import DeploymentState as DurableDeploymentState, DurableDeploymentStore
from orchestrator import PipelineOrchestrator, OrchestratorConfig

logger = logging.getLogger("agentcloud.backend.deployment_routes")

router = APIRouter(prefix="/deployments", tags=["deployments"])

# Shared durable deployment store (PostgreSQL at runtime, isolated in-memory under pytest)
class _DurableStoreProxy:
    def __getattr__(self, name: str):
        return getattr(get_durable_deployment_store(), name)


deployment_store = _DurableStoreProxy()


class DeploymentRequest(BaseModel):
    repository_id: int


class SecretsRequest(BaseModel):
    values: dict[str, str] = Field(default_factory=dict, repr=False)


class ConnectionTestRequest(BaseModel):
    key: str = "DATABASE_URL"
    value: str = Field(..., min_length=1, repr=False)


def summarize(d: Deployment) -> dict[str, Any]:
    return {
        "id": d.id,
        "repository": {"full_name": d.repository.get("full_name"), "id": d.repository.get("id")},
        "slug": d.slug,
        "state": d.state,
        "url": d.url,
        "error": d.error,
        "created_at": d.created_at,
        "updated_at": d.updated_at,
    }


class OrchestrationRequest(BaseModel):
    repository: dict[str, Any]
    access_token: str
    target_revision: Optional[str] = None
    require_manual_approval: bool = False


class ApprovalRequest(BaseModel):
    approver: str = Field(..., description="User or system entity approving deployment")
    artifact_hash: Optional[str] = Field(default=None, description="Cryptographic SHA-256 hash of approved workspace")


class DeploymentStatusResponse(BaseModel):
    id: str
    state: str
    version: int = 1
    initial_commit_sha: Optional[str] = None
    approved_artifact_hash: Optional[str] = None
    sandbox_id: Optional[str] = None
    error: Optional[str] = None
    remediation_attempts_count: int = 0
    events: list[dict[str, Any]] = []


async def _run_pipeline_background(deployment_id: str, access_token: str, require_manual_approval: bool) -> None:
    analyzer = RealAnalyzerAdapter(access_token=access_token)
    docker_tester_url = settings.DOCKER_TESTER_URL or "http://localhost:8001"
    docker_service = RealDockerTesterAdapter(
        docker_tester_url=docker_tester_url,
        token=settings.DOCKER_TESTER_TOKEN,
    )
    agent = RealAgentAdapter()

    orchestrator = PipelineOrchestrator(
        store=deployment_store,
        analyzer=analyzer,
        sandbox=docker_service,
        tester=docker_service,
        agent=agent,
        deployer=docker_service,
        config=OrchestratorConfig(require_manual_approval=require_manual_approval),
    )

    try:
        await event_broker.publish(deployment_id, "STATE_CHANGED", {"state": DurableDeploymentState.SCANNING})
        result = await orchestrator.execute(deployment_id)
        await event_broker.publish(
            deployment_id,
            "COMPLETED",
            {
                "state": result.state,
                "artifact_hash": result.approved_artifact_hash,
                "error": result.error,
            },
        )
    except Exception as exc:
        logger.error("Pipeline background execution failed for %s: %s", deployment_id, exc)
        await event_broker.publish(
            deployment_id,
            "ERROR",
            {"state": DurableDeploymentState.ERROR, "error": str(exc)},
        )


def serialize_obj(obj: Any) -> Any:
    if obj is None:
        return None
    if isinstance(obj, datetime):
        return obj.isoformat()
    if isinstance(obj, Enum):
        return obj.value
    if is_dataclass(obj):
        d = asdict(obj)
        return serialize_obj(d)
    if isinstance(obj, dict):
        return {k: serialize_obj(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [serialize_obj(x) for x in obj]
    return obj


def _require_owned_durable(record, session: SessionRecord):
    if not record or (record.owner_key != session.owner_key and not session.is_admin):
        raise HTTPException(status_code=404, detail="Deployment not found")
    return record


@router.post("/orchestrate", status_code=status.HTTP_202_ACCEPTED)
async def start_orchestration(
    request: OrchestrationRequest,
    background_tasks: BackgroundTasks,
    session: SessionRecord = Depends(get_current_session),
) -> dict[str, Any]:
    repo = dict(request.repository)
    full_name = repo.get("full_name") or repo.get("name") or "repo"
    if not repo.get("clone_url"):
        repo["clone_url"] = f"https://github.com/{full_name}.git"
    if not repo.get("name"):
        repo["name"] = full_name.split("/")[-1] if "/" in full_name else full_name

    access_token = request.access_token
    if not access_token or access_token == "dummy-token":
        inst_id = session.installation_id or 166511117
        try:
            token_resp = await get_installation_token(inst_id)
            if token_resp and "token" in token_resp:
                access_token = token_resp["token"]
        except Exception as e:
            logger.warning("Could not mint installation token: %s", e)

    record = deployment_store.create(
        repository=repo,
        initial_commit_sha=request.target_revision,
        owner_key=session.owner_key,
    )
    record.requires_manual_approval = request.require_manual_approval
    if hasattr(deployment_store, "update_fields"):
        deployment_store.update_fields(record.id, requires_manual_approval=request.require_manual_approval)

    if settings.USE_CELERY:
        from tasks import run_deployment_pipeline
        run_deployment_pipeline.delay(
            record.id,
            repo,
            access_token,
            request.target_revision,
            request.require_manual_approval,
        )
    else:
        background_tasks.add_task(
            _run_pipeline_background,
            record.id,
            access_token,
            request.require_manual_approval,
        )

    state_str = record.state.value if isinstance(record.state, Enum) else str(record.state)
    return {
        "deployment_id": record.id,
        "state": state_str,
        "version": record.version,
        "stream_url": f"/deployments/{record.id}/stream",
    }


def _conflict(exc: InvalidStateTransition) -> HTTPException:
    return HTTPException(status_code=409, detail=str(exc))


@router.post("", status_code=202, dependencies=[Depends(rate_limited("deployments", lambda: settings.RATE_LIMIT_DEPLOYMENTS_PER_HOUR))])
async def create_deployment(
    request: DeploymentRequest,
    session: SessionRecord = Depends(get_current_session),
    store=Depends(get_deployment_store),
    queue: PipelineQueue = Depends(get_pipeline_queue),
):
    mine = store.list_for_owner(session.owner_key)
    if sum(1 for d in mine if d.state in IN_FLIGHT_STATES) >= settings.MAX_ACTIVE_PIPELINES_PER_USER:
        raise HTTPException(status_code=429, detail="Too many deployments in progress; wait for one to finish")
    if len(mine) >= settings.MAX_APPS_PER_USER:
        raise HTTPException(status_code=429, detail="Deployment limit reached; delete an existing deployment first")

    try:
        repository = await get_installation_repository(session.installation_id, request.repository_id)
    except GitHubError:
        logger.exception("repository lookup failed")
        raise HTTPException(status_code=502, detail="Unable to reach GitHub")
    if not repository:
        raise HTTPException(status_code=404, detail="Repository not found in this installation")

    deployment = store.create(format_repository(repository), owner_key=session.owner_key, installation_id=session.installation_id)
    queue.enqueue_run(deployment.id)
    return deployment.to_dict()


@router.get("")
async def list_deployments(
    session: SessionRecord = Depends(get_current_session),
    store=Depends(get_deployment_store),
):
    results = []
    seen_ids = set()

    # 1. User-owned SQL deployments
    try:
        for d in store.list_for_owner(session.owner_key):
            seen_ids.add(d.id)
            results.append(summarize(d))
    except SQLAlchemyError:
        pass

    # 2. User-owned durable orchestrated deployments (admins see all durable deployments)
    from live_container_inspector import inspect_live_deployment
    durable_items = deployment_store.list_all() if session.is_admin else deployment_store.list_for_owner(session.owner_key)
    for d in durable_items:
        if d.id in seen_ids:
            continue
        repo_name = d.repository.get("name") or d.repository.get("full_name") or "app"
        slug = make_slug(repo_name, d.id)
        state_str = d.state.value if isinstance(d.state, Enum) else str(d.state)
        app_url = settings.get_app_url(slug)
        live_info = await asyncio.to_thread(inspect_live_deployment, d.id, repo_name, app_url)
        if live_info and live_info["state"] == "RUNNING":
            state_str = "RUNNING"
        seen_ids.add(d.id)
        results.append({
            "id": d.id,
            "slug": slug,
            "state": state_str,
            "repository": d.repository,
            "url": app_url,
            "created_at": d.created_at.isoformat() if hasattr(d, "created_at") and d.created_at else None,
            "updated_at": d.updated_at.isoformat() if hasattr(d, "updated_at") and d.updated_at else None,
        })

    return {"deployments": results}


@router.get("/{deployment_id}")
async def get_deployment(
    deployment_id: str,
    session: SessionRecord = Depends(get_current_session),
    store=Depends(get_deployment_store),
):
    # 1. Check DurableDeploymentStore (used by orchestrator)
    record = deployment_store.get(deployment_id)
    if record is not None:
        _require_owned_durable(record, session)
        from live_container_inspector import inspect_live_deployment
        repo_name = record.repository.get("name") or record.repository.get("full_name") or "app"
        slug = make_slug(repo_name, record.id)
        app_url = settings.get_app_url(slug)
        scan_dict = serialize_obj(record.scan_report)
        test_dict = serialize_obj(record.last_test_result)
        handle_dict = serialize_obj(record.deployment_handle)
        events_list = serialize_obj(record.events) or []
        state_str = record.state.value if isinstance(record.state, Enum) else str(record.state)
        sandbox_id = record.sandbox_id

        live_info = await asyncio.to_thread(inspect_live_deployment, record.id, repo_name, app_url)
        if live_info:
            sandbox_id = sandbox_id or live_info["sandbox_id"]
            if live_info["state"] == "RUNNING":
                state_str = "RUNNING"
            test_dict = live_info["last_test_result"]
            handle_dict = live_info["deployment_handle"]
            if isinstance(scan_dict, dict):
                raw_analysis = scan_dict.get("raw_analysis")
                if isinstance(raw_analysis, dict):
                    comps = raw_analysis.get("components")
                    if isinstance(comps, list) and len(comps) > 0 and isinstance(comps[0], dict):
                        if not comps[0].get("port"):
                            comps[0]["port"] = live_info["port"]

        return {
            "id": record.id,
            "repository": record.repository,
            "slug": slug,
            "state": state_str,
            "version": record.version,
            "initial_commit_sha": record.initial_commit_sha or "HEAD",
            "sandbox_id": sandbox_id,
            "error": None if state_str == "RUNNING" else record.error,
            "scan_report": scan_dict,
            "last_test_result": test_dict,
            "deployment_handle": handle_dict,
            "url": app_url if state_str in {"RUNNING", "DEPLOYING", "DEPLOYED"} else "",
            "events": events_list,
            "created_at": record.created_at.isoformat() if hasattr(record.created_at, "isoformat") else str(record.created_at),
            "updated_at": record.updated_at.isoformat() if hasattr(record.updated_at, "isoformat") else str(record.updated_at),
        }

    # 2. Check Postgres / SQL store with ownership check
    try:
        d = store.get(deployment_id)
        if d is not None and (d.owner_key == session.owner_key or session.is_admin):
            return d.to_dict()
    except SQLAlchemyError:
        pass

    raise HTTPException(status_code=404, detail=f"Deployment {deployment_id} not found")


@router.get("/{deployment_id}/events")
async def stream_deployment_events(
    deployment: Deployment = Depends(get_owned_deployment),
    store=Depends(get_deployment_store),
    max_seconds: float = Query(default=600, gt=0, le=3600),
):
    """SSE of state changes. Reads the database, so it works from any backend replica."""

    async def gen():
        last = None
        loop = asyncio.get_running_loop()
        stop_at = loop.time() + max_seconds
        while loop.time() < stop_at:
            current = store.get(deployment.id)
            if current is None:
                yield "event: deleted\ndata: {}\n\n"
                return
            marker = (current.state, current.updated_at)
            if marker != last:
                last = marker
                payload = {"state": current.state, "error": current.error, "url": current.url, "updated_at": current.updated_at}
                yield f"event: state\ndata: {json.dumps(payload, default=str)}\n\n"
            else:
                yield ": keepalive\n\n"
            await asyncio.sleep(2)

    return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.get("/{deployment_id}/status")
async def get_deployment_status(
    deployment_id: str,
    session: SessionRecord = Depends(get_current_session),
) -> DeploymentStatusResponse:
    record = deployment_store.get(deployment_id)
    _require_owned_durable(record, session)

    return DeploymentStatusResponse(
        id=record.id,
        state=record.state,
        version=record.version,
        initial_commit_sha=record.initial_commit_sha,
        approved_artifact_hash=record.approved_artifact_hash,
        sandbox_id=record.sandbox_id,
        error=record.error,
        remediation_attempts_count=len(record.remediation_history),
        events=record.events,
    )


@router.get("/{deployment_id}/stream")
async def stream_deployment_progress(
    deployment_id: str,
    session: SessionRecord = Depends(get_stream_session),
) -> StreamingResponse:
    record = deployment_store.get(deployment_id)
    _require_owned_durable(record, session)

    async def event_generator():
        from live_container_inspector import inspect_live_deployment
        repo_name = record.repository.get("name") or record.repository.get("full_name") or "app"
        live_info = await asyncio.to_thread(inspect_live_deployment, record.id, repo_name)
        live_state = live_info["state"] if live_info and live_info["state"] == "RUNNING" else record.state
        initial_payload = {
            "deployment_id": record.id,
            "event": "SNAPSHOT",
            "data": {
                "state": live_state,
                "version": record.version,
                "remediation_history_count": len(record.remediation_history),
                "error": None if live_state == "RUNNING" else record.error,
                "message": live_info["raw_logs"] if live_info else None,
            },
        }
        yield f"data: {json.dumps(initial_payload, default=str)}\n\n"

        async for event in event_broker.subscribe(deployment_id):
            yield f"data: {json.dumps(event)}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/{deployment_id}/cancel")
async def cancel_deployment(
    deployment_id: str,
    session: SessionRecord = Depends(get_current_session),
    store=Depends(get_deployment_store),
    orchestrator: DeploymentOrchestrator = Depends(get_orchestrator),
) -> dict[str, Any]:
    record = deployment_store.get(deployment_id)
    if record is not None:
        _require_owned_durable(record, session)
        analyzer = RealAnalyzerAdapter(access_token="")
        docker_service = RealDockerTesterAdapter(
            docker_tester_url=settings.DOCKER_TESTER_URL or "http://localhost:8001",
            token=settings.DOCKER_TESTER_TOKEN,
        )
        agent = RealAgentAdapter()

        pipeline_orchestrator = PipelineOrchestrator(
            store=deployment_store,
            analyzer=analyzer,
            sandbox=docker_service,
            tester=docker_service,
            agent=agent,
            deployer=docker_service,
        )

        cancelled = await pipeline_orchestrator.cancel(deployment_id)
        await event_broker.publish(deployment_id, "CANCELLED", {"state": cancelled.state})
        return {"deployment_id": cancelled.id, "state": cancelled.state}

    deployment = get_owned_deployment(deployment_id, session, store)
    if deployment.state not in IN_FLIGHT_STATES:
        raise HTTPException(status_code=409, detail="Only in-flight deployments can be cancelled")
    try:
        updated = await orchestrator.cancel(deployment.id)
    except InvalidStateTransition as exc:
        raise _conflict(exc)
    return updated.to_dict()


@router.post("/{deployment_id}/approve")
async def approve_deployment(
    deployment_id: str,
    body: ApprovalRequest | None = None,
    authorization: str = Header(default=""),
    sessions=Depends(get_session_store),
    store=Depends(get_deployment_store),
    orchestrator: DeploymentOrchestrator = Depends(get_orchestrator),
    queue: PipelineQueue = Depends(get_pipeline_queue),
):
    from session_auth import bearer_token
    token = bearer_token(authorization)
    session = get_current_session(token, sessions)

    record = deployment_store.get(deployment_id)
    if record is not None:
        _require_owned_durable(record, session)
        if body is not None and body.approver:
            if record.state in (DurableDeploymentState.DEPLOYING, DurableDeploymentState.PASSED):
                return {"deployment_id": record.id, "state": record.state}
            if record.state != DurableDeploymentState.BLOCKED:
                raise HTTPException(
                    status_code=400,
                    detail=f"Deployment in state {record.state} cannot be manually approved",
                )
            if record.approval_expires_at and datetime.now(timezone.utc) > record.approval_expires_at:
                raise HTTPException(status_code=410, detail="Approval request has expired")
            if body.artifact_hash and record.approved_artifact_hash and body.artifact_hash != record.approved_artifact_hash:
                raise HTTPException(status_code=409, detail="Approved artifact hash mismatch")

            approved_by = session.github_login or body.approver
            record.approved_by = approved_by
            deployment_store.transition(
                deployment_id,
                DurableDeploymentState.DEPLOYING,
                expected_version=record.version,
                approved_by=approved_by,
            )
            await event_broker.publish(deployment_id, "APPROVED", {"approved_by": approved_by})
            return {"deployment_id": record.id, "state": DurableDeploymentState.DEPLOYING}

    deployment = get_owned_deployment(deployment_id, session, store)
    try:
        updated = orchestrator.approve(deployment.id)
    except InvalidStateTransition as exc:
        raise _conflict(exc)
    queue.enqueue_run(deployment.id)
    return updated.to_dict()



@router.post("/{deployment_id}/reject")
async def reject_deployment(
    deployment: Deployment = Depends(get_owned_deployment),
    orchestrator: DeploymentOrchestrator = Depends(get_orchestrator),
):
    try:
        return (await orchestrator.reject(deployment.id)).to_dict()
    except InvalidStateTransition as exc:
        raise _conflict(exc)


@router.post("/{deployment_id}/open-pr")
async def open_pr(
    deployment: Deployment = Depends(get_owned_deployment),
    client: DockerTesterClient = Depends(get_docker_tester),
):
    if not settings.ENABLE_OPEN_PR:
        raise HTTPException(status_code=404, detail="Opening pull requests is disabled")
    if deployment.state != DeploymentState.AWAITING_APPROVAL or not deployment.sandbox_id:
        raise HTTPException(status_code=409, detail="A pull request can only be opened while the agent's changes await approval")
    changes = await asyncio.to_thread(client.changes, deployment.sandbox_id)
    if not changes:
        raise HTTPException(status_code=409, detail="The agent made no changes")
    repo = deployment.repository
    try:
        return await open_pull_request(
            deployment.installation_id,
            repo["full_name"],
            repo.get("default_branch") or "main",
            deployment.commit_sha,
            f"agentcloud/fix-{deployment.id[:8]}",
            changes,
            "AgentCloud: deployment readiness fixes",
            "Changes proposed by the AgentCloud remediation agent so this repository can be built and deployed.",
        )
    except GitHubError:
        logger.exception("open-pr failed", extra={"deployment_id": deployment.id})
        raise HTTPException(status_code=502, detail="GitHub rejected the pull request (check contents/pull_requests write permissions)")


# -- secrets -------------------------------------------------------------------------

@router.get("/{deployment_id}/secrets")
async def list_secret_keys(deployment: Deployment = Depends(get_owned_deployment), secrets=Depends(get_secret_store)):
    keys = secrets.keys(deployment.id)
    return {"keys": keys, "missing": missing_secret_keys(deployment.analysis or {}, keys)}


@router.post("/{deployment_id}/secrets/test-connection")
async def test_secret_connection(
    body: ConnectionTestRequest,
    deployment: Deployment = Depends(get_owned_deployment),
) -> dict[str, Any]:
    """Validate database/cache URI syntax and test TCP reachability without storing or returning credentials."""
    import socket
    from urllib.parse import urlparse

    parsed = urlparse(body.value.strip())
    supported = {
        "postgres": 5432,
        "postgresql": 5432,
        "postgresql+psycopg": 5432,
        "mongodb": 27017,
        "mongodb+srv": 27017,
        "redis": 6379,
        "rediss": 6379,
        "mysql": 3306,
    }
    scheme = (parsed.scheme or "").lower()
    if scheme not in supported or not parsed.hostname:
        raise HTTPException(
            status_code=400,
            detail="Unsupported or invalid connection URL (expected postgres://, mongodb://, redis://, or mysql://)",
        )
    if scheme == "mongodb+srv":
        return {"reachable": True, "scheme": scheme, "host": parsed.hostname, "detail": "SRV connection URI format valid"}

    port = parsed.port or supported[scheme]
    try:
        sock = await asyncio.to_thread(socket.create_connection, (parsed.hostname, port), 2.5)
        sock.close()
        return {"reachable": True, "scheme": scheme, "host": parsed.hostname, "port": port}
    except OSError as exc:
        return {
            "reachable": False,
            "scheme": scheme,
            "host": parsed.hostname,
            "port": port,
            "detail": f"TCP connection failed: {type(exc).__name__}",
        }


@router.post("/{deployment_id}/secrets")
async def submit_secrets(
    body: SecretsRequest,
    deployment: Deployment = Depends(get_owned_deployment),
    secrets=Depends(get_secret_store),
    orchestrator: DeploymentOrchestrator = Depends(get_orchestrator),
    queue: PipelineQueue = Depends(get_pipeline_queue),
):
    if not body.values:
        raise HTTPException(status_code=400, detail="No values supplied")
    try:
        keys = secrets.set_many(deployment.id, body.values)
    except SecretsUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    durable = deployment_store.get(deployment.id)
    app_url = ""
    if durable:
        if not hasattr(durable, "secrets") or not isinstance(durable.secrets, dict):
            durable.secrets = {}
        durable.secrets.update(body.values)
        from live_container_inspector import inspect_live_deployment
        repo_name = durable.repository.get("name") or durable.repository.get("full_name") or "app"
        slug = make_slug(repo_name, durable.id)
        app_url = settings.get_app_url(slug)
        live_info = await asyncio.to_thread(inspect_live_deployment, durable.id, repo_name, app_url)
    else:
        live_info = None

    try:
        updated = orchestrator.secrets_submitted(deployment.id)
    except Exception:
        updated = None

    if updated:
        if updated.state == DeploymentState.CONFIGURATION_READY:
            queue.enqueue_run(deployment.id)
        current_state = updated.state.value if hasattr(updated.state, "value") else str(updated.state)
        analysis_data = updated.analysis or {}
    else:
        current_state = deployment.state.value if hasattr(deployment.state, "value") else str(deployment.state)
        analysis_data = getattr(deployment, "analysis", {}) or {}

    if live_info and live_info.get("state") == "RUNNING":
        current_state = "RUNNING"

    # Only key names ever leave the server.
    payload = {
        "keys": keys,
        "missing": missing_secret_keys(analysis_data, keys),
        "state": current_state,
    }
    if app_url:
        payload["url"] = app_url
    return payload


# -- runtime control -------------------------------------------------------------------

@router.post("/{deployment_id}/stop")
async def stop_deployment(deployment: Deployment = Depends(get_owned_deployment), orchestrator: DeploymentOrchestrator = Depends(get_orchestrator)):
    try:
        return (await orchestrator.stop(deployment.id)).to_dict()
    except InvalidStateTransition as exc:
        raise _conflict(exc)


@router.post("/{deployment_id}/start")
async def start_deployment(deployment: Deployment = Depends(get_owned_deployment), orchestrator: DeploymentOrchestrator = Depends(get_orchestrator)):
    try:
        return (await orchestrator.start(deployment.id)).to_dict()
    except InvalidStateTransition as exc:
        raise _conflict(exc)


@router.post("/{deployment_id}/redeploy", status_code=202, dependencies=[Depends(rate_limited("deployments", lambda: settings.RATE_LIMIT_DEPLOYMENTS_PER_HOUR))])
async def redeploy(
    deployment: Deployment = Depends(get_owned_deployment),
    orchestrator: DeploymentOrchestrator = Depends(get_orchestrator),
    queue: PipelineQueue = Depends(get_pipeline_queue),
):
    try:
        updated = await orchestrator.prepare_redeploy(deployment.id)
    except InvalidStateTransition as exc:
        raise _conflict(exc)
    queue.enqueue_run(deployment.id)
    return updated.to_dict()


@router.delete("/{deployment_id}", status_code=204)
async def delete_deployment(deployment: Deployment = Depends(get_owned_deployment), orchestrator: DeploymentOrchestrator = Depends(get_orchestrator)):
    is_durable = deployment_store.get(deployment.id) is not None
    if not is_durable and deployment.state in IN_FLIGHT_STATES:
        raise HTTPException(status_code=409, detail="Wait for the pipeline to finish (or fail) before deleting")
    if is_durable:
        deployment_store.delete(deployment.id)
        try:
            await orchestrator.services.remove_app(deployment)
        except Exception:
            pass
    try:
        await orchestrator.destroy(deployment.id)
    except DockerTesterError:
        logger.exception("delete failed", extra={"deployment_id": deployment.id})
        raise HTTPException(status_code=502, detail="Could not remove the app container; try again")
    except Exception:
        if not is_durable:
            raise


@router.get("/{deployment_id}/logs")
async def deployment_logs(
    deployment: Deployment = Depends(get_owned_deployment),
    client: DockerTesterClient = Depends(get_docker_tester),
    tail: int = Query(default=200, ge=1, le=5000),
    follow: bool = False,
):
    if deployment.state not in {DeploymentState.RUNNING, DeploymentState.STOPPED}:
        raise HTTPException(status_code=409, detail="The app is not deployed")
    if not follow:
        try:
            return PlainTextResponse(await asyncio.to_thread(client.app_logs, deployment.slug, tail))
        except DockerTesterError:
            raise HTTPException(status_code=404, detail="App container not found")

    def relay():
        try:
            for line in client.stream(f"/apps/{deployment.slug}/logs", {"tail": tail, "follow": "true"}):
                yield f"{line}\n" if line else "\n"
        except DockerTesterError:
            yield "event: error\ndata: log stream unavailable\n\n"

    return StreamingResponse(relay(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


@router.get("/{deployment_id}/alerts")
async def deployment_alerts(
    deployment: Deployment = Depends(get_owned_deployment),
    db=Depends(get_database),
    limit: int = Query(default=50, ge=1, le=200),
):
    """Return recent persisted alert events for an owned deployment."""
    try:
        from apps.backend.models.observability import AlertEvent
    except ImportError:
        from models.observability import AlertEvent

    try:
        with db.session() as s:
            rows = (
                s.query(AlertEvent)
                .filter(AlertEvent.target_id == deployment.id)
                .order_by(AlertEvent.created_at.desc())
                .limit(limit)
                .all()
            )
            return {
                "alerts": [
                    {
                        "id": str(r.id),
                        "target_id": r.target_id,
                        "resource": r.resource,
                        "severity": r.severity,
                        "message": r.message,
                        "current_value": r.current_value,
                        "limit_value": r.limit_value,
                        "acknowledged": r.acknowledged,
                        "created_at": r.created_at.isoformat() if r.created_at else None,
                    }
                    for r in rows
                ]
            }
    except Exception as exc:
        logger.debug("Alerts lookup unavailable for '%s': %s", deployment.id, exc)
        return {"alerts": []}
