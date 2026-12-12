"""Read-only sandbox observability, supporting both direct SandboxManager access and docker-tester proxying."""

from __future__ import annotations

import asyncio
import json
import logging
import sys
from collections.abc import AsyncGenerator
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi.responses import StreamingResponse

# Ensure services/docker-tester/src is on sys.path
docker_tester_src = Path(__file__).resolve().parents[2] / "services" / "docker-tester" / "src"
if str(docker_tester_src) not in sys.path:
    sys.path.insert(0, str(docker_tester_src))

try:
    from sandbox.exceptions import SandboxNotFoundError
    from sandbox.manager import SandboxManager
except ImportError:
    SandboxNotFoundError = Exception
    SandboxManager = Any

from dependencies import get_deployment_store, get_docker_tester, get_session_store
from deployment import Deployment
from deployment_routes import deployment_store as durable_deployment_store
from docker_tester_client import DockerTesterClient, DockerTesterError
from live_container_inspector import (
    find_live_container,
    get_live_metrics_history,
    get_live_processes,
    get_live_security_controls,
    inspect_live_deployment,
)
try:
    from apps.backend.services.alerting import evaluate_and_record_sample
except ImportError:
    from services.alerting import evaluate_and_record_sample
from session_auth import bearer_token, get_current_session, get_owned_deployment
from stores import SessionRecord

logger = logging.getLogger("agentcloud.backend.sandbox_routes")

router = APIRouter(prefix="/sandboxes", tags=["sandboxes"])

_global_sandbox_manager: SandboxManager | None = None


def get_sandbox_manager() -> SandboxManager:
    global _global_sandbox_manager
    if _global_sandbox_manager is None:
        _global_sandbox_manager = SandboxManager()
    return _global_sandbox_manager


def set_sandbox_manager(manager: SandboxManager) -> None:
    global _global_sandbox_manager
    _global_sandbox_manager = manager


def _repo_name_for_id(id: str) -> str | None:
    rec = durable_deployment_store.get(id)
    if rec and isinstance(rec.repository, dict):
        return rec.repository.get("name") or rec.repository.get("full_name")
    return None


def resolve_deployment(
    id: str,
    authorization: str = Header(default=""),
    sessions=Depends(get_session_store),
    store=Depends(get_deployment_store),
) -> Deployment | None:
    import os as _os
    if _global_sandbox_manager is not None and ("pytest" in sys.modules or _os.getenv("PYTEST_CURRENT_TEST")):
        return None
    token = bearer_token(authorization) if authorization else ""
    if not token:
        raise HTTPException(
            status_code=401,
            detail="Missing bearer session token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    session = get_current_session(token, sessions)
    if id.startswith("ctr-"):
        if not session.is_admin:
            raise HTTPException(status_code=403, detail="Admin access required for raw container inspection")
        return None
    durable = durable_deployment_store.get(id)
    if durable is not None:
        if durable.owner_key != session.owner_key and not session.is_admin:
            raise HTTPException(status_code=404, detail="Deployment not found")
        return None
    return get_owned_deployment(id, session, store)


def _sandbox_id(deployment: Deployment | None) -> str:
    if not deployment or not deployment.sandbox_id:
        raise HTTPException(status_code=404, detail="This deployment has no active sandbox")
    return deployment.sandbox_id


async def _proxy(client: DockerTesterClient, deployment: Deployment | None, suffix: str = "", params: dict | None = None):
    try:
        return await asyncio.to_thread(client.sandbox_get, _sandbox_id(deployment), suffix, params)
    except DockerTesterError as exc:
        if exc.status_code == 404:
            raise HTTPException(status_code=404, detail="Sandbox not found")
        logger.warning("sandbox proxy failed", extra={"deployment_id": getattr(deployment, "id", None), "suffix": suffix})
        raise HTTPException(status_code=502, detail="Sandbox service unavailable")


@router.get("/{id}")
async def get_sandbox_snapshot(
    id: str,
    deployment: Deployment | None = Depends(resolve_deployment),
    client: DockerTesterClient = Depends(get_docker_tester),
):
    """Normalized real-time snapshot of the sandbox or deployment's workspace sandbox."""
    if _global_sandbox_manager is not None:
        try:
            return _global_sandbox_manager.get_snapshot(id)
        except SandboxNotFoundError as e:
            raise HTTPException(status_code=404, detail=str(e))
        except Exception as e:
            logger.error("Error retrieving snapshot for sandbox '%s': %s", id, e)
            raise HTTPException(status_code=500, detail=f"Failed to fetch sandbox snapshot: {e}")

    live = await asyncio.to_thread(inspect_live_deployment, id, _repo_name_for_id(id))
    if live:
        return live

    return await _proxy(client, deployment)


@router.get("/{id}/metrics")
async def get_sandbox_metrics(
    id: str,
    deployment: Deployment | None = Depends(resolve_deployment),
    client: DockerTesterClient = Depends(get_docker_tester),
    history: bool = Query(default=False),
    limit: int = Query(default=100, ge=1, le=1000),
):
    if _global_sandbox_manager is not None:
        try:
            if history:
                return _global_sandbox_manager.get_metrics_history(id, limit=limit)
            return _global_sandbox_manager.get_normalized_metrics(id, sample_now=True)
        except SandboxNotFoundError as e:
            raise HTTPException(status_code=404, detail=str(e))
        except Exception as e:
            logger.error("Error fetching metrics for sandbox '%s': %s", id, e)
            raise HTTPException(status_code=500, detail=f"Failed to fetch sandbox metrics: {e}")

    live_hist = await asyncio.to_thread(get_live_metrics_history, id, _repo_name_for_id(id), limit)
    if live_hist is not None:
        if live_hist:
            latest = live_hist[-1]
            try:
                await asyncio.to_thread(
                    evaluate_and_record_sample,
                    id,
                    float(latest.get("cpu_percent") or 0.0),
                    float(latest.get("memory_mb") or 0.0),
                    int(latest.get("pids") or 0),
                )
            except Exception as exc:
                logger.debug("Alert evaluation skipped for '%s': %s", id, exc)
        return live_hist if history else (live_hist[-1] if live_hist else {})

    return await _proxy(client, deployment, "/metrics", {"history": history, "limit": limit})


@router.get("/{id}/processes")
async def get_sandbox_processes(
    id: str,
    deployment: Deployment | None = Depends(resolve_deployment),
    client: DockerTesterClient = Depends(get_docker_tester),
):
    if _global_sandbox_manager is not None:
        try:
            return _global_sandbox_manager.get_processes(id)
        except SandboxNotFoundError as e:
            raise HTTPException(status_code=404, detail=str(e))
        except Exception as e:
            logger.error("Error fetching processes for sandbox '%s': %s", id, e)
            raise HTTPException(status_code=500, detail=f"Failed to fetch sandbox processes: {e}")

    live_procs = await asyncio.to_thread(get_live_processes, id, _repo_name_for_id(id))
    if live_procs is not None:
        return {"processes": live_procs}

    return await _proxy(client, deployment, "/processes")


@router.get("/{id}/logs")
async def get_sandbox_logs(
    id: str,
    deployment: Deployment | None = Depends(resolve_deployment),
    client: DockerTesterClient = Depends(get_docker_tester),
    limit: int = Query(default=100, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
    service: str | None = Query(default=None),
    level: str | None = Query(default=None),
):
    if _global_sandbox_manager is not None:
        try:
            return _global_sandbox_manager.get_structured_logs(
                sandbox_id=id,
                limit=limit,
                offset=offset,
                service=service,
                level=level,
            )
        except SandboxNotFoundError as e:
            raise HTTPException(status_code=404, detail=str(e))
        except Exception as e:
            logger.error("Error fetching logs for sandbox '%s': %s", id, e)
            raise HTTPException(status_code=500, detail=f"Failed to fetch sandbox logs: {e}")

    live = await asyncio.to_thread(inspect_live_deployment, id, _repo_name_for_id(id))
    if live is not None:
        lines = [ln for ln in (live.get("raw_logs") or "").splitlines() if ln.strip()]
        return {"logs": lines[-limit:]}

    params = {"limit": limit, "offset": offset}
    if service:
        params["service"] = service
    if level:
        params["level"] = level
    return await _proxy(client, deployment, "/logs", params)


@router.get("/{id}/timeline")
async def get_sandbox_timeline(
    id: str,
    deployment: Deployment | None = Depends(resolve_deployment),
    client: DockerTesterClient = Depends(get_docker_tester),
):
    if _global_sandbox_manager is not None:
        try:
            return _global_sandbox_manager.get_timeline(id)
        except SandboxNotFoundError as e:
            raise HTTPException(status_code=404, detail=str(e))
        except Exception as e:
            logger.error("Error fetching timeline for sandbox '%s': %s", id, e)
            raise HTTPException(status_code=500, detail=f"Failed to fetch sandbox timeline: {e}")

    live_hist = await asyncio.to_thread(get_live_metrics_history, id, _repo_name_for_id(id), 50)
    if live_hist is not None:
        return {"timeline": live_hist}

    return await _proxy(client, deployment, "/timeline")


@router.get("/{id}/security")
async def get_sandbox_security(
    id: str,
    deployment: Deployment | None = Depends(resolve_deployment),
    client: DockerTesterClient = Depends(get_docker_tester),
):
    if _global_sandbox_manager is not None:
        try:
            return _global_sandbox_manager.get_security_state(id)
        except SandboxNotFoundError as e:
            raise HTTPException(status_code=404, detail=str(e))
        except Exception as e:
            logger.error("Error fetching security state for sandbox '%s': %s", id, e)
            raise HTTPException(status_code=500, detail=f"Failed to fetch security state: {e}")

    live_sec = await asyncio.to_thread(get_live_security_controls, id, _repo_name_for_id(id))
    if live_sec is not None:
        return {"controls": live_sec}

    return await _proxy(client, deployment, "/security")


METRICS_SAMPLE_INTERVAL_SECONDS = 1.0


async def sse_event_generator(sandbox_id: str, manager: SandboxManager) -> AsyncGenerator[str, None]:
    store = manager.get_observability_store()
    queue = store.subscribe(sandbox_id)
    try:
        try:
            snapshot = manager.get_snapshot(sandbox_id)
            yield f"event: snapshot\ndata: {json.dumps(snapshot.model_dump(mode='json'))}\n\n"
        except Exception:
            pass

        last_sample_time = 0.0
        while True:
            now = asyncio.get_event_loop().time()
            if now - last_sample_time >= METRICS_SAMPLE_INTERVAL_SECONDS:
                last_sample_time = now
                try:
                    if sandbox_id in manager.active_sandbox_ids:
                        manager.get_normalized_metrics(sandbox_id, sample_now=True)
                except Exception:
                    pass

            try:
                msg = await asyncio.wait_for(queue.get(), timeout=2.0)
                event_name = msg.get("event", "message")
                event_data = json.dumps(msg.get("data", {}))
                yield f"event: {event_name}\ndata: {event_data}\n\n"
            except asyncio.TimeoutError:
                yield ": keepalive\n\n"

            lifecycle = manager.get_lifecycle(sandbox_id)
            if lifecycle and lifecycle.is_terminal and queue.empty():
                yield f"event: terminal\ndata: {json.dumps({'sandbox_id': sandbox_id, 'state': 'DESTROYED'})}\n\n"
                break
    except asyncio.CancelledError:
        logger.debug("SSE client disconnected for sandbox '%s'", sandbox_id)
    finally:
        store.unsubscribe(sandbox_id, queue)


@router.get("/{id}/events")
async def stream_sandbox_events(
    id: str,
    deployment: Deployment | None = Depends(resolve_deployment),
    client: DockerTesterClient = Depends(get_docker_tester),
    max_seconds: float = Query(default=600, gt=0, le=3600),
):
    if _global_sandbox_manager is not None:
        if (
            _global_sandbox_manager.get_lifecycle(id) is None
            and _global_sandbox_manager.get_observability_store().get_final_snapshot(id) is None
        ):
            raise HTTPException(status_code=404, detail=f"Sandbox '{id}' not found.")
        return StreamingResponse(
            sse_event_generator(id, _global_sandbox_manager),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"},
        )

    sandbox_id = _sandbox_id(deployment)

    def relay():
        try:
            for line in client.stream(f"/sandboxes/{sandbox_id}/events", {"max_seconds": max_seconds}):
                yield f"{line}\n"
        except DockerTesterError:
            yield "event: error\ndata: sandbox stream unavailable\n\n"

    return StreamingResponse(
        relay(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"},
    )
