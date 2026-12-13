"""Platform administration routes restricted to admin users."""

from __future__ import annotations

import asyncio
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

try:
    from apps.backend.core.dependencies import require_admin_user
    from apps.backend.db.session import get_db
    from apps.backend.models.observability import AlertEvent, LlmUsageLog
    from apps.backend.models.project import Project
    from apps.backend.models.user import User
except ImportError:
    from core.dependencies import require_admin_user
    from db.session import get_db
    from models.observability import AlertEvent, LlmUsageLog
    from models.project import Project
    from models.user import User

from dependencies import get_docker_tester
from docker_tester_client import DockerTesterClient, DockerTesterError
from session_auth import require_admin
from stores import SessionRecord

router = APIRouter(prefix="/api/admin", tags=["Admin"])


class UserStatusPatch(BaseModel):
    is_active: bool


@router.get("/users")
async def list_platform_users(
    _admin: Annotated[User, Depends(require_admin_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, Any]:
    """List real registered users with project counts (admin only)."""
    counts_res = await db.execute(
        select(Project.user_id, func.count(Project.id)).group_by(Project.user_id)
    )
    project_counts = {row[0]: int(row[1]) for row in counts_res.all()}

    users_res = await db.execute(select(User).order_by(User.created_at.desc()))
    users = []
    for u in users_res.scalars().all():
        users.append({
            "id": str(u.id),
            "name": u.username,
            "email": u.email,
            "role": "Admin" if u.is_superuser else "Developer",
            "projects": project_counts.get(u.id, 0),
            "is_active": bool(u.is_active),
            "status": "Active" if u.is_active else "Inactive",
            "created_at": u.created_at.isoformat() if u.created_at else None,
        })
    return {"users": users}


@router.patch("/users/{user_id}/status")
async def update_user_status(
    user_id: UUID,
    body: UserStatusPatch,
    admin: Annotated[User, Depends(require_admin_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, Any]:
    """Activate or deactivate a platform user account (admin only)."""
    if user_id == admin.id and not body.is_active:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Administrators cannot deactivate their own account",
        )
    res = await db.execute(select(User).where(User.id == user_id))
    target = res.scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    target.is_active = body.is_active
    db.add(target)
    await db.commit()
    await db.refresh(target)
    return {
        "id": str(target.id),
        "is_active": bool(target.is_active),
        "status": "Active" if target.is_active else "Inactive",
    }


@router.get("/sandboxes")
async def list_platform_sandboxes(
    _admin: SessionRecord = Depends(require_admin),
    client: DockerTesterClient = Depends(get_docker_tester),
) -> dict[str, Any]:
    """Aggregate live deployments and docker-tester container telemetry (admin only)."""
    from deployment_routes import deployment_store

    sandboxes: list[dict[str, Any]] = []
    try:
        telemetry = await asyncio.to_thread(client.server_metrics, False, 1)
        for comp in telemetry.get("components", []):
            sandboxes.append({
                "id": comp.get("container") or comp.get("name"),
                "project": comp.get("name"),
                "cpu": f"{comp.get('cpu_percent', 0.0):.2f}%",
                "memory": f"{comp.get('memory_used_mb', 0.0):.1f} / {comp.get('memory_limit_mb', 0.0):.0f} MB",
                "uptime": f"{comp.get('pids', 0)} PIDs",
                "state": comp.get("state", "RUNNING"),
            })
    except DockerTesterError:
        pass

    seen = {s["id"] for s in sandboxes}
    for d in deployment_store.list_all():
        repo_name = d.repository.get("name") or d.repository.get("full_name") or "app"
        sid = d.sandbox_id or d.id
        if sid in seen:
            continue
        sandboxes.append({
            "id": sid,
            "project": repo_name,
            "cpu": "—",
            "memory": "—",
            "uptime": "—",
            "state": str(d.state.value if hasattr(d.state, "value") else d.state),
        })

    return {"sandboxes": sandboxes}


@router.get("/llm-usage")
async def list_llm_usage(
    _admin: Annotated[User, Depends(require_admin_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, Any]:
    """Return aggregated real LLM remediation token usage & estimated costs (admin only)."""
    rows = (
        await db.execute(
            select(
                LlmUsageLog.model,
                func.count(LlmUsageLog.id),
                func.coalesce(func.sum(LlmUsageLog.prompt_tokens), 0),
                func.coalesce(func.sum(LlmUsageLog.completion_tokens), 0),
                func.coalesce(func.sum(LlmUsageLog.estimated_cost_usd), 0.0),
            ).group_by(LlmUsageLog.model)
        )
    ).all()
    usage = [
        {
            "model": row[0],
            "calls": int(row[1]),
            "promptTokens": f"{int(row[2]):,}",
            "completionTokens": f"{int(row[3]):,}",
            "cost": f"${float(row[4]):.4f}",
        }
        for row in rows
    ]
    return {"usage": usage}


@router.get("/alerts")
async def list_recent_alerts(
    _admin: Annotated[User, Depends(require_admin_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, Any]:
    """Return recent platform resource & probe alerts (admin only)."""
    res = await db.execute(select(AlertEvent).order_by(AlertEvent.created_at.desc()).limit(50))
    alerts = [
        {
            "id": str(a.id),
            "target_id": a.target_id,
            "resource": a.resource,
            "severity": a.severity,
            "message": a.message,
            "current_value": a.current_value,
            "limit_value": a.limit_value,
            "acknowledged": a.acknowledged,
            "created_at": a.created_at.isoformat() if a.created_at else None,
        }
        for a in res.scalars().all()
    ]
    return {"alerts": alerts}


def _router_control_cfg() -> tuple[str, dict[str, str]]:
    import os
    from config import settings

    url = os.getenv("APP_ROUTER_CONTROL_URL", "http://127.0.0.1:8082").rstrip("/")
    token = os.getenv("APP_ROUTER_TOKEN") or settings.DOCKER_TESTER_TOKEN
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    return url, headers


@router.get("/diagnostics/routing")
async def get_routing_diagnostics(
    _admin: Annotated[User, Depends(require_admin_user)],
    refresh: bool = False,
) -> dict[str, Any]:
    """Return latest wildcard DNS/TLS/tunnel/router self-check and edge HTML comparison."""
    from routing_diagnostics import get_latest_self_check, run_routing_self_check

    snap = None if refresh else get_latest_self_check()
    if snap is None:
        snap = await run_routing_self_check()
    return snap


@router.get("/routes")
async def list_app_routes(
    _admin: Annotated[User, Depends(require_admin_user)],
) -> dict[str, Any]:
    """List all active subdomain routes and audit log from app-router."""
    import httpx

    url, headers = _router_control_cfg()
    try:
        async with httpx.AsyncClient(timeout=5.0) as http:
            r_routes = await http.get(f"{url}/_router/routes", headers=headers)
            r_audit = await http.get(f"{url}/_router/audit", headers=headers)
            routes = r_routes.json().get("routes", []) if r_routes.status_code == 200 else []
            audit = r_audit.json().get("audit", []) if r_audit.status_code == 200 else []
            return {"routes": routes, "audit": audit}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"App router unreachable: {exc}")


@router.post("/routes/{slug}/suspend")
async def admin_suspend_route(
    slug: str,
    body: dict[str, Any],
    _admin: Annotated[User, Depends(require_admin_user)],
) -> dict[str, Any]:
    import httpx

    url, headers = _router_control_cfg()
    async with httpx.AsyncClient(timeout=5.0) as http:
        resp = await http.post(f"{url}/_router/routes/{slug}/suspend", json={"suspended": bool(body.get("suspended", True))}, headers=headers)
        if resp.status_code >= 400:
            raise HTTPException(status_code=resp.status_code, detail="Failed to update route")
        return resp.json()


@router.delete("/routes/{slug}")
async def admin_delete_route(
    slug: str,
    _admin: Annotated[User, Depends(require_admin_user)],
    tester: DockerTesterClient = Depends(get_docker_tester),
) -> dict[str, Any]:
    import httpx

    url, headers = _router_control_cfg()
    try:
        await asyncio.to_thread(tester.remove_app, slug)
    except DockerTesterError:
        pass
    async with httpx.AsyncClient(timeout=5.0) as http:
        resp = await http.delete(f"{url}/_router/routes/{slug}", headers=headers)
        return resp.json() if resp.status_code == 200 else {"deleted": True, "slug": slug}


@router.delete("/users/{user_id}/github")
async def admin_unlink_user_github(
    user_id: str,
    admin_user: Annotated[User, Depends(require_admin_user)],
) -> dict[str, Any]:
    """Unlink a stale GitHub identity and its connections from any user account (admin only)."""
    try:
        from apps.backend.dependencies import get_database
        from apps.backend.github_linking import unlink_github_for_user
    except ImportError:
        from dependencies import get_database
        from github_linking import unlink_github_for_user

    try:
        return unlink_github_for_user(get_database(), user_id, actor_user_id=admin_user.id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid user_id")
    except LookupError:
        raise HTTPException(status_code=404, detail="User not found")


@router.get("/security-audit")
async def list_security_audit_events(
    _admin: Annotated[User, Depends(require_admin_user)],
    limit: int = Query(default=100, ge=1, le=500),
    decision: str | None = Query(default=None),
    action: str | None = Query(default=None),
) -> dict[str, Any]:
    """List tamper-resistant hash-chained security audit events (admin only)."""
    from db_models import SecurityAuditEventRow
    from dependencies import get_database

    database = get_database()
    with database.session() as s:
        stmt = select(SecurityAuditEventRow)
        if decision:
            stmt = stmt.where(SecurityAuditEventRow.policy_decision == decision.strip().upper())
        if action:
            stmt = stmt.where(SecurityAuditEventRow.action.ilike(f"%{action.strip()}%"))
        total = int(s.execute(select(func.count()).select_from(stmt.subquery())).scalar() or 0)
        rows = (
            s.execute(
                stmt.order_by(SecurityAuditEventRow.timestamp_utc.desc(), SecurityAuditEventRow.id.desc()).limit(limit)
            )
            .scalars()
            .all()
        )

    events = [
        {
            "id": row.id,
            "correlation_id": row.correlation_id,
            "user_id": row.user_id,
            "project_id": row.project_id,
            "action": row.action,
            "policy_decision": row.policy_decision,
            "details": row.details or {},
            "prev_hash": row.prev_hash,
            "entry_hash": row.entry_hash,
            "timestamp_utc": row.timestamp_utc.isoformat() if row.timestamp_utc else None,
        }
        for row in rows
    ]
    return {"events": events, "total": total}


@router.get("/security-audit/verify")
async def verify_security_audit_chain(
    _admin: Annotated[User, Depends(require_admin_user)],
) -> dict[str, Any]:
    """Verify SHA-256 hash-chain integrity across all security_audit_events (admin only)."""
    from audit_logger import verify_audit_chain
    from dependencies import get_database

    intact, checked_count, error = verify_audit_chain(get_database())
    return {
        "intact": intact,
        "checked_count": checked_count,
        "error": error,
    }


