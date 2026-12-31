"""
memory_routes.py
----------------
API endpoints for Hindsight Memory visibility, ON/OFF toggle, learning curve,
and reproducible Demo Mode (isolated to the dedicated demo bank).
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel

try:
    from hindsight_memory import default_memory_service
    from memory_demo import run_seeded_demo_sequence
    from session_auth import get_current_session, require_admin
except ImportError:
    from apps.backend.hindsight_memory import default_memory_service
    from apps.backend.memory_demo import run_seeded_demo_sequence
    from apps.backend.session_auth import get_current_session, require_admin

router = APIRouter(prefix="/memory", tags=["memory"], dependencies=[Depends(get_current_session)])


class ToggleMemoryRequest(BaseModel):
    enabled: bool


class RunDemoRequest(BaseModel):
    reset_first: bool = True
    memory_enabled: bool | None = None


@router.get("/status")
def get_memory_status() -> dict[str, Any]:
    health = default_memory_service.health()
    return {
        "enabled": default_memory_service.enabled,
        "configured": default_memory_service.config_problem() is None,
        "available": health["state"] == "available",
        "state": health["state"],
        "reason": health["reason"],
        "bank_exists": health["bank_exists"],
        "latency_ms": health["latency_ms"],
        "base_url": default_memory_service.base_url,
        "workspace_bank_id": default_memory_service.default_bank_id,
        "demo_bank_id": default_memory_service.demo_bank_id,
    }


@router.post("/toggle", dependencies=[Depends(require_admin)])
def toggle_memory(body: ToggleMemoryRequest) -> dict[str, Any]:
    default_memory_service.enabled = bool(body.enabled)
    default_memory_service._health_cache = None
    return {"enabled": default_memory_service.enabled}


# The workspace bank holds no one's memory: each person has their own bank, which administrators can't list here.
@router.get("/items", dependencies=[Depends(require_admin)])
def list_memories(
    demo: bool = Query(default=False),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    return default_memory_service.list_bank_memories(demo=demo, limit=limit)


@router.get("/metrics", dependencies=[Depends(require_admin)])
def get_memory_metrics(demo: bool = Query(default=False)) -> dict[str, Any]:
    return {
        "demo": demo,
        "learning_curve": default_memory_service.get_learning_curve(demo=demo),
    }


@router.post("/demo/run", dependencies=[Depends(require_admin)])
def run_demo(body: RunDemoRequest | None = None) -> dict[str, Any]:
    req = body or RunDemoRequest()
    mem_on = default_memory_service.enabled if req.memory_enabled is None else req.memory_enabled
    return run_seeded_demo_sequence(
        memory_service=default_memory_service,
        reset_first=req.reset_first,
        memory_enabled=mem_on,
    )


@router.post("/demo/reset", dependencies=[Depends(require_admin)])
def reset_demo_memory() -> dict[str, Any]:
    ok = default_memory_service.reset_bank(demo=True)
    return {
        "reset": ok,
        "demo_bank_id": default_memory_service.demo_bank_id,
    }
