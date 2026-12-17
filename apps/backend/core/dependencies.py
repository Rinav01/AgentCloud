from datetime import datetime, timezone
from typing import Annotated, Any
from uuid import NAMESPACE_OID, UUID, uuid5

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

try:
    from dependencies import get_session_store
except ImportError:
    from apps.backend.dependencies import get_session_store

try:
    from apps.backend.core.security import decode_access_token
    from apps.backend.db.session import get_db
    from apps.backend.models.user import User
except ImportError:
    from core.security import decode_access_token
    from db.session import get_db
    from models.user import User


oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")
oauth2_scheme_optional = OAuth2PasswordBearer(tokenUrl="/api/auth/login", auto_error=False)


async def _resolve_user_from_session_record(session_rec: Any, db: AsyncSession) -> User:
    """Resolve a DB User matching an opaque GitHub session record, or synthesize and persist a User."""
    owner_key = str(getattr(session_rec, "owner_key", "") or "")
    github_login = getattr(session_rec, "github_login", None)
    user: User | None = None

    try:
        if owner_key.startswith("user:"):
            uid = UUID(owner_key.removeprefix("user:"))
            user = (await db.execute(select(User).where(User.id == uid))).scalar_one_or_none()
    except Exception:
        user = None

    if user is not None:
        return user

    synth_id = uuid5(NAMESPACE_OID, owner_key or str(getattr(session_rec, "id", "session")))
    user = (await db.execute(select(User).where(User.id == synth_id))).scalar_one_or_none()
    if user is not None:
        return user

    user = User(
        id=synth_id,
        email=f"{getattr(session_rec, 'id', 'github')}@session.agentcloud.local",
        username=github_login or f"github-user-{str(synth_id)[:8]}",
        is_active=True,
        is_superuser=getattr(session_rec, "role", "user") == "admin",
        created_at=datetime.now(timezone.utc),
    )
    db.add(user)
    try:
        await db.commit()
        await db.refresh(user)
    except Exception:
        await db.rollback()
        user = (await db.execute(select(User).where(User.id == synth_id))).scalar_one_or_none() or user

    return user


async def _resolve_user(
    token: str,
    db: AsyncSession,
    sessions: Any,
    *,
    strict: bool,
) -> User | None:
    payload = decode_access_token(token)
    if payload is not None:
        if payload.get("purpose"):
            if strict:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Token is not authorized for API authentication",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            return None

        subject = payload.get("sub")
        if not subject:
            if strict:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Authentication token is missing subject",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            return None

        try:
            user_id = UUID(subject)
        except (ValueError, TypeError):
            if strict:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid user identifier in authentication token",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            return None

        user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
        if user is None or not user.is_active:
            if strict:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="User not found or inactive",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            return None

        owner_key = f"user:{user.id}"
        try:
            from session_lifecycle import session_lifecycle
            sid_ok = session_lifecycle.is_sid_active(owner_key, payload.get("sid"))
            iat_ok = session_lifecycle.is_token_valid_for_owner(owner_key, payload.get("iat"))
            if not sid_ok or not iat_ok:
                if strict:
                    raise HTTPException(
                        status_code=status.HTTP_401_UNAUTHORIZED,
                        detail="Session has been revoked",
                        headers={"WWW-Authenticate": "Bearer"},
                    )
                return None
        except HTTPException:
            raise
        except Exception:
            pass
        return user

    session_rec = sessions.get(token) if sessions is not None else None
    if session_rec is not None:
        try:
            from session_lifecycle import session_lifecycle
            if not session_lifecycle.is_sid_active(session_rec.owner_key, session_rec.id):
                if strict:
                    raise HTTPException(
                        status_code=status.HTTP_401_UNAUTHORIZED,
                        detail="Session has been revoked",
                        headers={"WWW-Authenticate": "Bearer"},
                    )
                return None
        except HTTPException:
            raise
        except Exception:
            pass
        user = await _resolve_user_from_session_record(session_rec, db)
        if not user.is_active:
            if strict:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="User not found or inactive",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            return None
        return user

    if strict:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return None


def _cookie_token(request: Request) -> str:
    try:
        from session_auth import COOKIE_NAME, LEGACY_COOKIE_NAME
    except ImportError:
        from apps.backend.session_auth import COOKIE_NAME, LEGACY_COOKIE_NAME
    return (request.cookies.get(COOKIE_NAME) or request.cookies.get(LEGACY_COOKIE_NAME) or "").strip()


async def get_current_user(
    request: Request,
    token: Annotated[str | None, Depends(oauth2_scheme_optional)],
    db: Annotated[AsyncSession, Depends(get_db)],
    sessions: Annotated[Any, Depends(get_session_store)],
) -> User:
    """Retrieve the authenticated AgentCloud user from a verified session cookie or Bearer token."""
    resolved_token = token or _cookie_token(request)
    if not resolved_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated",
            headers={"WWW-Authenticate": "Bearer"},
        )
    user = await _resolve_user(resolved_token, db, sessions, strict=True)
    assert user is not None
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User account is inactive",
        )
    return user


require_authenticated_user = get_current_user


async def require_admin_user(
    current_user: Annotated[User, Depends(get_current_user)],
) -> User:
    """Require an active administrator (superuser) account."""
    if not current_user.is_superuser:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin access required",
        )
    return current_user


async def get_optional_current_user(
    request: Request,
    token: Annotated[str | None, Depends(oauth2_scheme_optional)],
    db: Annotated[AsyncSession, Depends(get_db)],
    sessions: Annotated[Any, Depends(get_session_store)],
) -> User | None:
    """Retrieve the authenticated user if token present, or None if anonymous."""
    resolved_token = token or _cookie_token(request)
    if not resolved_token:
        return None
    try:
        user = await _resolve_user(resolved_token, db, sessions, strict=False)
        return user if (user and user.is_active) else None
    except Exception:
        return None