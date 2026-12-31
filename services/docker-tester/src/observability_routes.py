"""Read-only REST endpoints and Server-Sent Events (SSE) stream for Sandbox Observability.

Moved here from the backend: only the docker-tester holds a SandboxManager. The backend
proxies these routes per deployment after checking ownership.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import AsyncGenerator

from fastapi import APIRouter, HTTPException, Query, Depends, Request
from fastapi.responses import StreamingResponse

from auth import require_service_token
from sandbox.exceptions import SandboxNotFoundError
from sandbox.manager import SandboxManager
from sandbox.observability.models import (
    SandboxSnapshot,
    SandboxMetrics,
    ProcessInfo,
    LogEvent,
    SandboxLifecycleEvent,
    SecurityState,
)

logger = logging.getLogger("agentcloud.docker_tester.observability_routes")

router = APIRouter(prefix="/sandboxes", tags=["sandboxes"], dependencies=[Depends(require_service_token)])


def get_sandbox_manager(request: Request) -> SandboxManager:
    """The docker-tester's single SandboxManager, stored on the app at start-up."""
    return request.app.state.manager


@router.get("/{sandbox_id}", response_model=SandboxSnapshot)
async def get_sandbox_snapshot(
    sandbox_id: str,
    manager: SandboxManager = Depends(get_sandbox_manager),
) -> SandboxSnapshot:
    """Fetch complete normalized real-time snapshot of the sandbox."""
    try:
        return manager.get_snapshot(sandbox_id)
    except SandboxNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        logger.error("Error retrieving snapshot for sandbox '%s': %s", sandbox_id, e)
        raise HTTPException(status_code=500, detail="Failed to fetch sandbox snapshot")


@router.get("/{sandbox_id}/metrics")
async def get_sandbox_metrics(
    sandbox_id: str,
    history: bool = Query(default=False, description="If true, returns historical samples list"),
    limit: int = Query(default=100, ge=1, le=1000),
    manager: SandboxManager = Depends(get_sandbox_manager),
) -> SandboxMetrics | list[SandboxMetrics]:
    """Fetch current metrics or recent historical telemetry metrics."""
    try:
        if history:
            return manager.get_metrics_history(sandbox_id, limit=limit)
        return manager.get_normalized_metrics(sandbox_id, sample_now=True)
    except SandboxNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        logger.error("Error fetching metrics for sandbox '%s': %s", sandbox_id, e)
        raise HTTPException(status_code=500, detail="Failed to fetch sandbox metrics")


@router.get("/{sandbox_id}/processes", response_model=list[ProcessInfo])
async def get_sandbox_processes(
    sandbox_id: str,
    manager: SandboxManager = Depends(get_sandbox_manager),
) -> list[ProcessInfo]:
    """Fetch sandbox-scoped process telemetry (never host processes)."""
    try:
        return manager.get_processes(sandbox_id)
    except SandboxNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        logger.error("Error fetching processes for sandbox '%s': %s", sandbox_id, e)
        raise HTTPException(status_code=500, detail="Failed to fetch sandbox processes")


@router.get("/{sandbox_id}/logs", response_model=list[LogEvent])
async def get_sandbox_logs(
    sandbox_id: str,
    limit: int = Query(default=100, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
    service: str | None = Query(default=None),
    level: str | None = Query(default=None),
    manager: SandboxManager = Depends(get_sandbox_manager),
) -> list[LogEvent]:
    """Fetch structured, paginated log events."""
    try:
        return manager.get_structured_logs(
            sandbox_id=sandbox_id,
            limit=limit,
            offset=offset,
            service=service,
            level=level,
        )
    except SandboxNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        logger.error("Error fetching logs for sandbox '%s': %s", sandbox_id, e)
        raise HTTPException(status_code=500, detail="Failed to fetch sandbox logs")


@router.get("/{sandbox_id}/timeline", response_model=list[SandboxLifecycleEvent])
async def get_sandbox_timeline(
    sandbox_id: str,
    manager: SandboxManager = Depends(get_sandbox_manager),
) -> list[SandboxLifecycleEvent]:
    """Fetch ordered lifecycle events with calculated elapsed durations."""
    try:
        return manager.get_timeline(sandbox_id)
    except SandboxNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        logger.error("Error fetching timeline for sandbox '%s': %s", sandbox_id, e)
        raise HTTPException(status_code=500, detail="Failed to fetch sandbox timeline")


@router.get("/{sandbox_id}/security", response_model=SecurityState)
async def get_sandbox_security(
    sandbox_id: str,
    manager: SandboxManager = Depends(get_sandbox_manager),
) -> SecurityState:
    """Fetch enforced security posture and isolation bounds."""
    try:
        return manager.get_security_state(sandbox_id)
    except SandboxNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        logger.error("Error fetching security state for sandbox '%s': %s", sandbox_id, e)
        raise HTTPException(status_code=500, detail="Failed to fetch security state")


METRICS_SAMPLE_INTERVAL_SECONDS = 1.0  # Normalized, throttled 1-second interval


async def sse_event_generator(
    sandbox_id: str,
    manager: SandboxManager,
    max_seconds: float | None = None,
) -> AsyncGenerator[str, None]:
    """Stream normalized SSE events to the client.
    
    Emits events for state changes, metrics samples, logs, health changes,
    security posture, and threshold resource warnings.
    """
    store = manager.get_observability_store()
    queue = store.subscribe(sandbox_id)

    try:
        # 1. Send initial snapshot & security events upon connection
        try:
            snapshot = manager.get_snapshot(sandbox_id)
            yield f"event: snapshot\ndata: {json.dumps(snapshot.model_dump(mode='json'))}\n\n"
        except Exception:
            pass

        last_sample_time = 0.0
        loop = asyncio.get_event_loop()
        stop_at = loop.time() + max_seconds if max_seconds else None

        while stop_at is None or loop.time() < stop_at:
            # Check if active sandbox should sample periodic metrics
            now = asyncio.get_event_loop().time()
            if now - last_sample_time >= METRICS_SAMPLE_INTERVAL_SECONDS:
                last_sample_time = now
                try:
                    if sandbox_id in manager.active_sandbox_ids:
                        manager.get_normalized_metrics(sandbox_id, sample_now=True)
                except Exception:
                    pass

            # Await next queued event or timeout for heartbeat keepalive
            try:
                wait = 2.0 if stop_at is None else max(0.05, min(2.0, stop_at - loop.time()))
                msg = await asyncio.wait_for(queue.get(), timeout=wait)
                event_name = msg.get("event", "message")
                event_data = json.dumps(msg.get("data", {}))
                yield f"event: {event_name}\ndata: {event_data}\n\n"
            except asyncio.TimeoutError:
                # SSE keepalive comment to keep connection alive
                yield ": keepalive\n\n"

            # Check if lifecycle reached terminal state and queue is empty
            lifecycle = manager.get_lifecycle(sandbox_id)
            if lifecycle and lifecycle.is_terminal and queue.empty():
                # Emit final terminal event
                yield f"event: terminal\ndata: {json.dumps({'sandbox_id': sandbox_id, 'state': 'DESTROYED'})}\n\n"
                break

    except asyncio.CancelledError:
        logger.debug("SSE client disconnected for sandbox '%s'", sandbox_id)
    finally:
        store.unsubscribe(sandbox_id, queue)


@router.get("/{sandbox_id}/events")
async def stream_sandbox_events(
    sandbox_id: str,
    max_seconds: float | None = Query(default=None, gt=0, le=3600, description="Close the stream after this many seconds"),
    manager: SandboxManager = Depends(get_sandbox_manager),
) -> StreamingResponse:
    """Server-Sent Events (SSE) stream delivering real-time normalized telemetry."""
    # Verify sandbox exists or was previously registered
    if manager.get_lifecycle(sandbox_id) is None and manager.get_observability_store().get_final_snapshot(sandbox_id) is None:
        raise HTTPException(status_code=404, detail=f"Sandbox '{sandbox_id}' not found.")

    return StreamingResponse(
        sse_event_generator(sandbox_id, manager, max_seconds),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
