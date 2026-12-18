"""Platform administration routes restricted to admin users."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

try:
    from apps.backend.core.dependencies import require_admin_user
    from apps.backend.db.session import get_db
    from apps.backend.models.github_connection import GitHubConnection
    from apps.backend.models.observability import AlertEvent, LlmUsageLog
    from apps.backend.models.project import Project
    from apps.backend.models.user import User
except ImportError:
    from core.dependencies import require_admin_user
    from db.session import get_db
    from models.github_connection import GitHubConnection
    from models.observability import AlertEvent, LlmUsageLog
    from models.project import Project
    from models.user import User

from db_models import DeploymentRow
from dependencies import get_database, get_docker_tester
from docker_tester_client import DockerTesterClient, DockerTesterError
from session_auth import require_admin
from stores import SessionRecord

router = APIRouter(prefix="/api/admin", tags=["Admin"])


class UserStatusPatch(BaseModel):
    is_active: bool


class ImpersonateStartRequest(BaseModel):
    user_id: str
    reason: str | None = None


class ImpersonateStopRequest(BaseModel):
    user_id: str


@router.get("/users")
async def list_platform_users(
    _admin: Annotated[User, Depends(require_admin_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, Any]:
    """List real registered users with project counts, GitHub link state, and running deployment counts (admin only)."""
    counts_res = await db.execute(
        select(Project.user_id, func.count(Project.id)).group_by(Project.user_id)
    )
    project_counts = {row[0]: int(row[1]) for row in counts_res.all()}

    gh_map: dict[UUID, str | None] = {}
    try:
        gh_res = await db.execute(
            select(GitHubConnection.user_id, GitHubConnection.account_login)
            .where(GitHubConnection.is_active.is_(True))
            .order_by(GitHubConnection.created_at.desc())
        )
        for uid, login in gh_res.all():
            if uid not in gh_map:
                gh_map[uid] = login
    except Exception:
        gh_map = {}

    running_by_user: dict[UUID, int] = {}
    try:
        proj_owner_res = await db.execute(select(Project.id, Project.user_id))
        proj_to_owner = {str(pid): uid for pid, uid in proj_owner_res.all()}
        dep_res = await db.execute(
            select(DeploymentRow.project_id).where(DeploymentRow.state.in_(("RUNNING", "LIVE")))
        )
        for (pid,) in dep_res.all():
            owner_uid = proj_to_owner.get(str(pid)) if pid else None
            if owner_uid is not None:
                running_by_user[owner_uid] = running_by_user.get(owner_uid, 0) + 1
    except Exception:
        running_by_user = {}

    users_res = await db.execute(select(User).order_by(User.created_at.desc()))
    users = []
    for u in users_res.scalars().all():
        gh_login = gh_map.get(u.id)
        gh_linked = bool(gh_login or getattr(u, "github_user_id", None) is not None)
        users.append({
            "id": str(u.id),
            "name": u.username,
            "email": u.email,
            "role": "Admin" if u.is_superuser else "Developer",
            "projects": project_counts.get(u.id, 0),
            "is_active": bool(u.is_active),
            "status": "Active" if u.is_active else "Inactive",
            "github_linked": gh_linked,
            "github_login": gh_login,
            "deployments_running": running_by_user.get(u.id, 0),
            "created_at": u.created_at.isoformat() if u.created_at else None,
        })
    return {"users": users}


@router.get("/overview")
async def get_admin_overview(
    _admin: Annotated[User, Depends(require_admin_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    client: DockerTesterClient = Depends(get_docker_tester),
) -> dict[str, Any]:
    """Aggregate high-level counts, service health checks, and actionable triage items (admin only)."""
    import os as _os
    import httpx as _httpx

    total_users = int((await db.execute(select(func.count()).select_from(User))).scalar() or 0)
    active_users = int(
        (await db.execute(select(func.count()).select_from(User).where(User.is_active.is_(True)))).scalar() or 0
    )
    total_projects = int((await db.execute(select(func.count()).select_from(Project))).scalar() or 0)

    since_24h = datetime.now(timezone.utc) - timedelta(hours=24)
    running_apps = 0
    failed_24h = 0
    needs_attention: list[dict[str, Any]] = []
    live_slugs: set[str] = set()

    try:
        deps = (await db.execute(select(DeploymentRow).order_by(DeploymentRow.updated_at.desc()))).scalars().all()
        for d in deps:
            state_str = str(d.state or "").upper()
            if state_str in {"RUNNING", "LIVE"}:
                running_apps += 1
                if d.slug:
                    live_slugs.add(d.slug)
            elif state_str in {"FAILED", "BLOCKED"}:
                updated = d.updated_at
                if updated is not None and updated.tzinfo is None:
                    updated = updated.replace(tzinfo=timezone.utc)
                if updated is not None and updated >= since_24h:
                    failed_24h += 1
                    repo_name = (d.repository or {}).get("full_name") if isinstance(d.repository, dict) else None
                    needs_attention.append({
                        "id": f"failed-{d.id}",
                        "severity": "error",
                        "category": "deployment",
                        "title": f"Deployment failed: {repo_name or d.slug}",
                        "detail": (d.error or f"State is {state_str}")[:160],
                        "href": f"/projects/{d.id}/fixes",
                        "action_label": "Inspect Failure",
                    })
            elif state_str in {"AWAITING_SECRETS", "AWAITING_APPROVAL"}:
                repo_name = (d.repository or {}).get("full_name") if isinstance(d.repository, dict) else None
                needs_attention.append({
                    "id": f"gate-{d.id}",
                    "severity": "warning",
                    "category": "gate",
                    "title": f"Action waiting ({state_str.replace('_', ' ').lower()}): {repo_name or d.slug}",
                    "detail": "Deployment is paused awaiting user input or gate approval.",
                    "href": f"/projects/{d.id}",
                    "action_label": "Review Gate",
                })
    except Exception:
        pass

    # Service health checks
    services: list[dict[str, str]] = []
    try:
        await db.execute(text("SELECT 1"))
        services.append({"name": "PostgreSQL", "status": "healthy", "detail": "Database responding"})
    except Exception as exc:
        services.append({"name": "PostgreSQL", "status": "offline", "detail": str(exc)[:100]})

    try:
        from config import settings as _cfg
        if _cfg.REDIS_URL:
            import redis as _redis
            r = _redis.Redis.from_url(_cfg.REDIS_URL, socket_connect_timeout=1)
            r.ping()
            services.append({"name": "Redis", "status": "healthy", "detail": "Session revocation cache active"})
        else:
            services.append({"name": "Redis", "status": "degraded", "detail": "REDIS_URL not configured"})
    except Exception as exc:
        services.append({"name": "Redis", "status": "offline", "detail": str(exc)[:100]})

    active_containers = 0
    try:
        telemetry = await asyncio.to_thread(client.server_metrics, False, 1)
        raw_components = telemetry.get("components") or {}
        comp_items = (
            list(raw_components.values())
            if isinstance(raw_components, dict)
            else list(raw_components)
            if isinstance(raw_components, list)
            else []
        )
        active_containers = len(comp_items)
        services.append({"name": "Docker Tester", "status": "healthy", "detail": f"{active_containers} containers tracked"})
        for comp in comp_items:
            if not isinstance(comp, dict):
                continue
            cname = str(comp.get("name") or comp.get("id") or "")
            role = str(comp.get("role") or "")
            if role == "deployed_app" and cname.startswith("app-"):
                slug_guess = cname.removeprefix("app-")
                if slug_guess not in live_slugs:
                    needs_attention.append({
                        "id": f"orphan-{cname}",
                        "severity": "warning",
                        "category": "runtime",
                        "title": f"Orphaned runtime container: {cname}",
                        "detail": "Container is running without a matching LIVE deployment record.",
                        "href": "/admin/routes",
                        "action_label": "Inspect Route",
                    })
    except Exception as exc:
        services.append({"name": "Docker Tester", "status": "offline", "detail": str(exc)[:100]})

    try:
        url, headers = _router_control_cfg()
        async with _httpx.AsyncClient(timeout=2.0) as http:
            resp = await http.get(f"{url}/_router/routes", headers=headers)
            if resp.status_code < 400:
                services.append({"name": "App Router", "status": "healthy", "detail": "Wildcard ingress control online"})
            else:
                services.append({"name": "App Router", "status": "degraded", "detail": f"HTTP {resp.status_code}"})
    except Exception as exc:
        services.append({"name": "App Router", "status": "offline", "detail": str(exc)[:100]})

    return {
        "counts": {
            "users": total_users,
            "active_users": active_users,
            "projects": total_projects,
            "running_apps": running_apps,
            "failed_last_24h": failed_24h,
            "active_containers": active_containers,
        },
        "services": services,
        "needs_attention": needs_attention[:25],
    }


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
    if not body.is_active:
        owner_key = f"user:{target.id}"
        try:
            from dependencies import get_session_store
            from session_lifecycle import session_lifecycle
            sessions = get_session_store()
            if hasattr(sessions, "revoke_all_for_owner"):
                sessions.revoke_all_for_owner(owner_key)
            session_lifecycle.revoke_all_for_owner(owner_key)
        except Exception:
            pass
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
        raw_components = telemetry.get("components") or []
        comp_items = (
            list(raw_components.values())
            if isinstance(raw_components, dict)
            else list(raw_components)
            if isinstance(raw_components, list)
            else []
        )
        for comp in comp_items:
            if not isinstance(comp, dict):
                continue
            mem_mb = float(comp.get("memory_mb") if comp.get("memory_mb") is not None else comp.get("memory_used_mb", 0.0) or 0.0)
            mem_lim = float(comp.get("memory_limit_mb") or 0.0)
            cpu_pct = float(comp.get("cpu_percent") or 0.0)
            sandboxes.append({
                "id": comp.get("container") or comp.get("id") or comp.get("name"),
                "project": comp.get("name") or comp.get("id") or "container",
                "cpu": f"{cpu_pct:.2f}%",
                "memory": f"{mem_mb:.1f} / {mem_lim:.0f} MB" if mem_lim > 0 else f"{mem_mb:.1f} MB",
                "uptime": f"{int(comp.get('pids') or 0)} PIDs",
                "state": str(comp.get("status") or comp.get("state") or "RUNNING"),
            })
    except DockerTesterError:
        pass

    seen = {s["id"] for s in sandboxes}
    for d in deployment_store.list_all():
        repo = d.repository if isinstance(d.repository, dict) else {}
        repo_name = repo.get("name") or repo.get("full_name") or "app"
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


def _audit_impersonate(action: str, admin_user: User, details: dict[str, Any]) -> None:
    try:
        from audit_logger import record_security_audit_event
    except ImportError:
        from apps.backend.audit_logger import record_security_audit_event
    record_security_audit_event(
        action=action,
        policy_decision="ALLOW",
        user_id=str(admin_user.id),
        details=details,
        database=get_database(),
    )


@router.post("/impersonate/start")
async def start_impersonation_view(
    body: ImpersonateStartRequest,
    admin_user: Annotated[User, Depends(require_admin_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, Any]:
    """Start a strictly read-only, 30-minute, audited support view for a target user (admin only)."""
    try:
        target_uuid = UUID(body.user_id)
    except (ValueError, TypeError):
        raise HTTPException(status_code=400, detail="Invalid user_id")
    if target_uuid == admin_user.id:
        raise HTTPException(status_code=400, detail="Cannot start support view for your own account")

    target = (await db.execute(select(User).where(User.id == target_uuid))).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=404, detail="Target user not found")

    expires_at = datetime.now(timezone.utc) + timedelta(minutes=30)
    _audit_impersonate(
        "admin.impersonate.start",
        admin_user,
        {
            "target_user_id": str(target.id),
            "target_email": target.email,
            "target_username": target.username,
            "reason": (body.reason or "support")[:200],
            "read_only": True,
            "expires_at": expires_at.isoformat(),
        },
    )
    try:
        from notifications import create_notification
    except ImportError:
        from apps.backend.notifications import create_notification
    create_notification(
        get_database(),
        user_id=str(target.id),
        kind="info",
        title="Read-only support view started",
        body=f"Administrator {admin_user.username} opened a 30-minute read-only support view of your workspace.",
        href="/profile",
    )
    return {
        "target_user": {
            "id": str(target.id),
            "username": target.username,
            "email": target.email,
        },
        "read_only": True,
        "expires_at": expires_at.isoformat(),
    }


@router.post("/impersonate/stop")
async def stop_impersonation_view(
    body: ImpersonateStopRequest,
    admin_user: Annotated[User, Depends(require_admin_user)],
) -> dict[str, Any]:
    """Record termination of a read-only support view session (admin only)."""
    _audit_impersonate(
        "admin.impersonate.stop",
        admin_user,
        {"target_user_id": str(body.user_id), "read_only": True},
    )
    return {"stopped": True}


@router.get("/users/{user_id}/projects")
async def get_user_projects_read_only(
    user_id: str,
    admin_user: Annotated[User, Depends(require_admin_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, Any]:
    """Read-only support view of a user's projects and latest deployment statuses (admin only)."""
    try:
        target_uuid = UUID(user_id)
    except (ValueError, TypeError):
        raise HTTPException(status_code=400, detail="Invalid user_id")

    target = (await db.execute(select(User).where(User.id == target_uuid))).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=404, detail="Target user not found")

    projs = (
        await db.execute(select(Project).where(Project.user_id == target_uuid).order_by(Project.created_at.desc()))
    ).scalars().all()
    proj_ids = [str(p.id) for p in projs]

    latest_by_proj: dict[str, DeploymentRow] = {}
    if proj_ids:
        dep_res = await db.execute(
            select(DeploymentRow)
            .where(DeploymentRow.project_id.in_(proj_ids))
            .order_by(DeploymentRow.updated_at.desc())
        )
        for dep in dep_res.scalars().all():
            pid = str(dep.project_id)
            if pid not in latest_by_proj:
                latest_by_proj[pid] = dep

    items: list[dict[str, Any]] = []
    for p in projs:
        dep = latest_by_proj.get(str(p.id))
        repo_full = (dep.repository or {}).get("full_name") if dep and isinstance(dep.repository, dict) else None
        updated_dt = dep.updated_at if dep is not None and dep.updated_at is not None else p.updated_at
        items.append({
            "id": str(p.id),
            "name": p.name,
            "slug": dep.slug if dep else p.slug,
            "status": p.status,
            "deployment_id": str(dep.id) if dep else None,
            "deployment_state": dep.state if dep else None,
            "url": dep.url if dep else None,
            "repo_full_name": repo_full,
            "updated_at": updated_dt.isoformat() if updated_dt is not None else None,
        })

    _audit_impersonate(
        "admin.impersonate.view_projects",
        admin_user,
        {"target_user_id": str(target.id), "project_count": len(items), "read_only": True},
    )
    return {
        "user": {"id": str(target.id), "username": target.username, "email": target.email},
        "read_only": True,
        "projects": items,
    }


