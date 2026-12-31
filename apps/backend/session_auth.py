"""Bearer-session authentication, JWT fallback verification, role checks, and resource ownership."""

from __future__ import annotations

from typing import Any
import logging
import secrets
import uuid
from fastapi import Depends, Header, HTTPException, Request, Response
from sqlalchemy.exc import SQLAlchemyError

from dependencies import get_database, get_deployment_store, get_session_store
from deployment import Deployment
from session_lifecycle import token_is_active
from stores import SessionRecord

from config import settings as _settings

logger = logging.getLogger("agentcloud.backend.session_auth")

COOKIE_NAME = "__Host-agentcloud_session_token" if _settings.is_production else "agentcloud_session_token"
LEGACY_COOKIE_NAME = "agentcloud_session_token"
CSRF_COOKIE_NAME = "__Host-agentcloud_csrf" if _settings.is_production else "agentcloud_csrf"
SESSION_MAX_AGE = max(3600, int(_settings.SESSION_TTL_HOURS) * 3600)


def extract_session_token(request: Request, authorization: str = "") -> str:
    """Extract session token from Authorization Bearer header (priority) or HttpOnly session cookie."""
    auth_header = authorization or request.headers.get("authorization", "")
    if auth_header:
        scheme, _, raw = auth_header.partition(" ")
        if scheme.lower() == "bearer" and raw.strip():
            return raw.strip()
    return (request.cookies.get(COOKIE_NAME) or request.cookies.get(LEGACY_COOKIE_NAME) or "").strip()


def set_session_cookies(
    response: Response,
    session_token: str,
    csrf_token: str | None = None,
) -> str:
    """Set HttpOnly session cookie and readable double-submit CSRF cookie."""
    csrf_val = csrf_token or secrets.token_urlsafe(32)
    response.set_cookie(
        COOKIE_NAME,
        session_token,
        max_age=SESSION_MAX_AGE,
        httponly=True,
        secure=_settings.is_production,
        samesite="lax",
        path="/",
    )
    response.set_cookie(
        CSRF_COOKIE_NAME,
        csrf_val,
        max_age=SESSION_MAX_AGE,
        httponly=False,
        secure=_settings.is_production,
        samesite="lax",
        path="/",
    )
    return csrf_val


def clear_session_cookies(response: Response) -> None:
    """Clear session and CSRF cookies across both production __Host- and dev names."""
    for name in (COOKIE_NAME, LEGACY_COOKIE_NAME, CSRF_COOKIE_NAME, "agentcloud_csrf"):
        response.delete_cookie(
            name,
            path="/",
            samesite="lax",
            secure=_settings.is_production,
        )


def bearer_token(authorization: str = Header(default="")) -> str:
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise HTTPException(
            status_code=401,
            detail="Missing bearer session token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return token.strip()


def _cannot_check_session() -> HTTPException:
    """The account can't be read right now, so nobody is let through or signed out."""
    logger.exception("session check failed")
    return HTTPException(status_code=503, detail="Couldn't check your session. Please try again.")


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
                    .where(GitHubConnection.user_id == user.id, GitHubConnection.is_active.is_(True))
                    .order_by(GitHubConnection.created_at.desc())
                    .limit(1)
                ).scalar_one_or_none()
                if conn_inst:
                    inst_id = int(conn_inst)
            except Exception:
                inst_id = 0
            role = "admin" if user.is_superuser else "user"
            owner_key = f"user:{user.id}"
            if not token_is_active(owner_key, payload.get("sid"), payload.get("iat")):
                return None
            return SessionRecord(
                id=str(payload.get("sid") or user.id),
                installation_id=inst_id,
                github_login=user.username,
                owner_key_override=owner_key,
                role=role,
            )
    except HTTPException:
        raise
    except Exception as exc:
        raise _cannot_check_session() from exc


def _resolve_session_from_token(token: str, sessions) -> SessionRecord | None:
    session = sessions.get(token)
    if session is not None:
        if not token_is_active(session.owner_key, session.id, check_iat=False):
            return None
        owner_key = getattr(session, "owner_key", "") or ""
        if owner_key.startswith("user:"):
            raw_uid = owner_key.split(":", 1)[1]
            try:
                user_uuid = uuid.UUID(raw_uid)
            except (ValueError, TypeError):
                user_uuid = None
            if user_uuid is not None:
                try:
                    try:
                        from apps.backend.models.user import User
                        from apps.backend.models.github_connection import GitHubConnection
                    except ImportError:
                        from models.user import User
                        from models.github_connection import GitHubConnection
                    from sqlalchemy import select

                    with get_database().session() as s:
                        user = s.execute(select(User).where(User.id == user_uuid)).scalar_one_or_none()
                        if user is not None:
                            if not user.is_active:
                                return None
                            session.role = "admin" if user.is_superuser else "user"
                            if not getattr(session, "installation_id", 0):
                                conn_inst = s.execute(
                                    select(GitHubConnection.installation_id)
                                    .where(
                                        GitHubConnection.user_id == user.id,
                                        GitHubConnection.is_active.is_(True),
                                    )
                                    .order_by(GitHubConnection.created_at.desc())
                                    .limit(1)
                                ).scalar_one_or_none()
                                if conn_inst:
                                    session.installation_id = int(conn_inst)
                except Exception as exc:
                    raise _cannot_check_session() from exc
        return session
    return _resolve_jwt_session(token)


def get_current_session(
    request: Request,
    authorization: str = Header(default=""),
    sessions=Depends(get_session_store),
) -> SessionRecord:
    if isinstance(request, str):
        token = request
        if not isinstance(authorization, str):
            sessions = authorization
    else:
        token = extract_session_token(request, authorization)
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


def get_stream_session(
    request: Request,
    authorization: str = Header(default=""),
    sessions=Depends(get_session_store),
) -> SessionRecord:
    """Authenticate SSE stream via Bearer header OR HttpOnly session cookie (never query param)."""
    token = extract_session_token(request, authorization)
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


def _may_use_shared(session: SessionRecord, deployment: Any, installation_id: int, db: Any) -> bool:
    import repo_access

    return repo_access.may_use_app(
        session,
        installation_id,
        repo_access.app_repositories(getattr(deployment, "repository", None)),
        deployed_it=(getattr(deployment, "owner_key", None) or "") == session.owner_key,
        db=db,
    )


def owned_deployments(session: SessionRecord, deployments: list[Any], db: Any = None) -> list[Any]:
    """The deployments this session may use. Asks GitHub about them in parallel first."""
    if not session.is_admin:
        import repo_access

        repo_access.prepare(
            session,
            [
                (d.installation_id, repo_access.app_repositories(d.repository))
                for d in deployments
                if getattr(d, "installation_id", None)
            ],
            db,
        )
    return [d for d in deployments if owns_deployment(session, d, db=db)]


def owns_deployment(session: SessionRecord, deployment: Any, db: Any = None) -> bool:
    """Return True if session owns deployment via Project access rule, owner_key, or admin role.

    Apps shared through a GitHub installation also need read access to their repository on GitHub.
    That can wait for the network, so async code must run this in a thread.
    """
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
                found = proj is not None
                allowed = found and can_access_project(session, proj, s)
                inst_id = getattr(proj, "github_installation_id", None)
        except Exception:
            found = False
        if found:
            return allowed and (inst_id is None or _may_use_shared(session, deployment, int(inst_id), db))

    dep_owner = getattr(deployment, "owner_key", None) or ""
    if dep_owner.startswith("user:"):
        return getattr(session, "owner_key", None) == dep_owner

    allowed_keys = accessible_owner_keys(session, db=db)
    if dep_owner and dep_owner in allowed_keys:
        if dep_owner.startswith("installation:"):
            return _may_use_shared(session, deployment, int(dep_owner.split(":", 1)[1]), db)
        return True
    dep_inst = getattr(deployment, "installation_id", None)
    if not dep_owner and dep_inst and int(dep_inst) in get_linked_installation_ids(session, db=db):
        return _may_use_shared(session, deployment, int(dep_inst), db)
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
        if deployment is not None:
            if owns_deployment(session, deployment, db=store_db):
                return deployment
            raise HTTPException(status_code=404, detail="Deployment not found")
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
