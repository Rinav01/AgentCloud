"""Bearer-session authentication, JWT fallback verification, role checks, and resource ownership."""

from __future__ import annotations

from typing import Any
import uuid
from fastapi import Depends, Header, HTTPException, Request
from sqlalchemy.exc import SQLAlchemyError

from dependencies import get_database, get_deployment_store, get_session_store
from deployment import Deployment
from stores import SessionRecord

from config import settings as _settings

COOKIE_NAME = "__Host-agentcloud_session_token" if _settings.is_production else "agentcloud_session_token"
LEGACY_COOKIE_NAME = "agentcloud_session_token"


def bearer_token(authorization: str = Header(default="")) -> str:
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise HTTPException(
            status_code=401,
            detail="Missing bearer session token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return token.strip()


def _resolve_jwt_session(token: str) -> SessionRecord | None:
    """Resolve a JWT issued by /api/auth/login into a SessionRecord backed by the users table."""
    try:
        from core.security import decode_access_token
        payload = decode_access_token(token)
    except Exception:
        return None

    if not payload or payload.get("purpose") or not payload.get("sub"):
        return None

    try:
        user_id = uuid.UUID(str(payload["sub"]))
    except (ValueError, TypeError):
        return None

    try:
        try:
            from apps.backend.models.user import User
            from apps.backend.models.github_connection import GitHubConnection
        except ImportError:
            from models.user import User
            from models.github_connection import GitHubConnection
        from sqlalchemy import select

        db = get_database()
        with db.session() as s:
            user = s.execute(select(User).where(User.id == user_id)).scalar_one_or_none()
            if user is None or not user.is_active:
                return None
            inst_id = 0
            try:
                conn_inst = s.execute(
                    select(GitHubConnection.installation_id)
                    .where(GitHubConnection.user_id == user.id)
                    .order_by(GitHubConnection.created_at.desc())
                ).scalar_one_or_none()
                if conn_inst:
                    inst_id = int(conn_inst)
            except Exception:
                inst_id = 0
            role = "admin" if user.is_superuser else "user"
            owner_key = f"user:{user.id}"
            try:
                from session_lifecycle import session_lifecycle
                if not session_lifecycle.is_sid_active(owner_key, payload.get("sid")):
                    return None
                if not session_lifecycle.is_token_valid_for_owner(owner_key, payload.get("iat")):
                    return None
            except Exception:
                pass
            return SessionRecord(
                id=str(payload.get("sid") or user.id),
                installation_id=inst_id,
                github_login=user.username,
                owner_key_override=owner_key,
                role=role,
            )
    except Exception:
        return None


def _resolve_session_from_token(token: str, sessions) -> SessionRecord | None:
    session = sessions.get(token)
    if session is not None:
        return session
    return _resolve_jwt_session(token)


def get_current_session(
    token: str = Depends(bearer_token),
    sessions=Depends(get_session_store),
) -> SessionRecord:
    session = _resolve_session_from_token(token, sessions)
    if session is None:
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired session",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return session


def get_stream_session(
    request: Request,
    authorization: str = Header(default=""),
    sessions=Depends(get_session_store),
) -> SessionRecord:
    """Authenticate SSE stream via Bearer header OR HttpOnly/JS session cookie (never query param)."""
    token = ""
    if authorization:
        scheme, _, raw = authorization.partition(" ")
        if scheme.lower() == "bearer" and raw.strip():
            token = raw.strip()
    if not token:
        token = (request.cookies.get(COOKIE_NAME) or request.cookies.get(LEGACY_COOKIE_NAME) or "").strip()

    if not token:
        raise HTTPException(
            status_code=401,
            detail="Missing bearer session token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    session = _resolve_session_from_token(token, sessions)
    if session is None:
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired session",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return session


def require_admin(
    session: SessionRecord = Depends(get_current_session),
) -> SessionRecord:
    """Require an authenticated administrator session."""
    if not session.is_admin:
        raise HTTPException(status_code=403, detail="Admin access required")
    return session


def get_linked_installation_ids(session: SessionRecord, db: Any = None) -> set[int]:
    """Return all active GitHub installation_ids linked to this session's user."""
    ids: set[int] = set()
    if getattr(session, "installation_id", None):
        try:
            if int(session.installation_id) > 0:
                ids.add(int(session.installation_id))
        except (TypeError, ValueError):
            pass

    owner = getattr(session, "owner_key", "") or ""
    if owner.startswith("user:"):
        try:
            user_uuid = uuid.UUID(owner.split(":", 1)[1])
            database = db or get_database()
            try:
                from apps.backend.models.github_connection import GitHubConnection
            except ImportError:
                from models.github_connection import GitHubConnection
            from sqlalchemy import select

            with database.session() as s:
                rows = s.execute(
                    select(GitHubConnection.installation_id).where(
                        GitHubConnection.user_id == user_uuid,
                        GitHubConnection.is_active.is_(True),
                    )
                ).scalars().all()
                ids.update(int(r) for r in rows if r is not None)
        except Exception:
            pass
    return ids


def accessible_owner_keys(session: SessionRecord, db: Any = None) -> set[str]:
    """Return all owner_keys accessible to this session: user:<uuid> plus installation:<id>."""
    keys = {session.owner_key} if getattr(session, "owner_key", None) else set()
    for inst_id in get_linked_installation_ids(session, db=db):
        keys.add(f"installation:{inst_id}")
    return keys


def owns_deployment(session: SessionRecord, deployment: Any, db: Any = None) -> bool:
    """Return True if session owns deployment via Project access rule, owner_key, or admin role."""
    if session.is_admin:
        return True
    try:
        from access_control import _extract_user_uuid, can_access_project
        session_uid = _extract_user_uuid(session)
    except Exception:
        can_access_project = None  # type: ignore[assignment]
        session_uid = None

    proj_id = getattr(deployment, "project_id", None)
    if proj_id and session_uid is not None and can_access_project is not None:
        try:
            try:
                from apps.backend.models.project import Project
            except ImportError:
                from models.project import Project
            database = db or get_database()
            with database.session() as s:
                proj = s.get(Project, uuid.UUID(str(proj_id)))
                if proj is not None:
                    return can_access_project(session, proj, s)
        except Exception:
            pass

    dep_owner = getattr(deployment, "owner_key", None) or ""
    if dep_owner.startswith("user:"):
        return getattr(session, "owner_key", None) == dep_owner

    allowed_keys = accessible_owner_keys(session, db=db)
    if dep_owner and dep_owner in allowed_keys:
        return True
    dep_inst = getattr(deployment, "installation_id", None)
    if not dep_owner and dep_inst and int(dep_inst) in get_linked_installation_ids(session, db=db):
        return True
    return False


def get_owned_deployment(
    deployment_id: str,
    session: SessionRecord = Depends(get_current_session),
    store=Depends(get_deployment_store),
) -> Deployment:
    store_db = getattr(store, "db", None)
    # 1. Check primary Postgres/SQL store first so full analysis/build_result/sandbox metadata are preserved
    try:
        deployment = store.get(deployment_id)
        if deployment is not None and owns_deployment(session, deployment, db=store_db):
            return deployment
    except SQLAlchemyError:
        pass

    # 2. Fallback to DurableDeploymentStore (e.g., demo fixture flows without SQL row)
    try:
        from deployment_routes import deployment_store
        durable = deployment_store.get(deployment_id)
        if durable is not None:
            if not owns_deployment(session, durable, db=store_db):
                raise HTTPException(status_code=404, detail="Deployment not found")
            from deployment import DeploymentState
            repo_name = durable.repository.get("name") or durable.repository.get("full_name") or "app"
            raw_state = str(durable.state.value if hasattr(durable.state, "value") else durable.state)
            if raw_state in DeploymentState._value2member_map_:
                mapped_state = DeploymentState(raw_state)
            else:
                mapped_state = (
                    DeploymentState.LIVE
                    if raw_state in ("PASSED", "DEPLOYING")
                    else DeploymentState.FAILED
                    if raw_state == "BLOCKED"
                    else DeploymentState.SCANNING
                )
            scan_raw = (durable.scan_report or {}).get("raw_analysis") if isinstance(durable.scan_report, dict) else None
            return Deployment(
                id=durable.id,
                repository=durable.repository,
                owner_key=durable.owner_key or session.owner_key,
                installation_id=getattr(session, "installation_id", None),
                slug=f"{repo_name.lower().replace('/', '-')}-{durable.id[:6]}",
                state=mapped_state,
                created_at=durable.created_at,
                updated_at=durable.updated_at,
                error=durable.error,
                url=getattr(durable, "url", ""),
                analysis=scan_raw or getattr(durable, "analysis", {}) or {},
            )
    except HTTPException:
        raise
    except Exception:
        pass

    raise HTTPException(status_code=404, detail="Deployment not found")
