from datetime import timedelta
from typing import Annotated
from uuid import UUID

import logging
from urllib.parse import urlencode, urlsplit

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response, status
from fastapi.responses import RedirectResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

try:
    from apps.backend.core.dependencies import get_current_user
    from apps.backend.core.security import create_access_token, decode_access_token, hash_password, verify_password
    from apps.backend.db.session import get_db
    from apps.backend.models.user import User
    from apps.backend.schemas.auth import (
        ForgotPasswordRequest,
        PasswordResetResponse,
        ResetPasswordRequest,
        TokenResponse,
        UserLoginRequest,
        UserRegisterRequest,
        UserResponse,
    )
except ModuleNotFoundError as err:
    if err.name and (err.name.startswith("apps") or err.name in ("core", "db", "models", "schemas")):
        from core.dependencies import get_current_user
        from core.security import create_access_token, decode_access_token, hash_password, verify_password
        from db.session import get_db
        from models.user import User
        from schemas.auth import (
            ForgotPasswordRequest,
            PasswordResetResponse,
            ResetPasswordRequest,
            TokenResponse,
            UserLoginRequest,
            UserRegisterRequest,
            UserResponse,
        )
    else:
        raise

try:
    from config import settings
    from rate_limit import rate_limited_ip
except ImportError:
    from apps.backend.config import settings
    from apps.backend.rate_limit import rate_limited_ip

router = APIRouter(prefix="/api/auth", tags=["Authentication"])
logger = logging.getLogger("agentcloud.backend.auth")


async def _issue_user_session(db: AsyncSession, user: User, response: Response) -> str:
    """Revoke the user's old sessions, create a fresh one and set its HttpOnly cookies on ``response``."""
    owner_key = f"user:{user.id}"
    linked_inst_id = 0
    try:
        try:
            from apps.backend.models.github_connection import GitHubConnection
        except ImportError:
            from models.github_connection import GitHubConnection
        inst_res = await db.execute(
            select(GitHubConnection.installation_id)
            .where(GitHubConnection.user_id == user.id, GitHubConnection.is_active.is_(True))
            .order_by(GitHubConnection.created_at.desc())
            .limit(1)
        )
        conn_inst = inst_res.scalar_one_or_none()
        if conn_inst:
            linked_inst_id = int(conn_inst)
    except Exception:
        linked_inst_id = 0

    try:
        from apps.backend.dependencies import get_session_store
        from apps.backend.session_auth import set_session_cookies
    except ImportError:
        from dependencies import get_session_store
        from session_auth import set_session_cookies

    sessions = get_session_store()
    if hasattr(sessions, "revoke_all_for_owner"):
        sessions.revoke_all_for_owner(owner_key)

    opaque_token, record = sessions.create_direct(
        owner_key=owner_key,
        role="admin" if user.is_superuser else "user",
        installation_id=linked_inst_id,
        github_login=user.username,
    )

    try:
        try:
            from apps.backend.session_lifecycle import session_lifecycle
        except ImportError:
            from session_lifecycle import session_lifecycle
        session_lifecycle.register_new_session(
            owner_key,
            sid=record.id,
            session_store=sessions,
        )
    except Exception:
        pass

    set_session_cookies(response, opaque_token)
    return opaque_token


@router.post(
    "/register",
    response_model=UserResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new user",
    dependencies=[Depends(rate_limited_ip("auth", lambda: settings.RATE_LIMIT_AUTH_PER_MINUTE, window_seconds=60))],
)
async def register(
    user_in: UserRegisterRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> User:
    """
    Register a new user account.

    - Validates email and username uniqueness (returns 409 Conflict if duplicate)
    - Hashes password with bcrypt
    - Persists user to database using AsyncSession
    - Returns safe user representation (no passwords or credentials exposed)
    """
    # Check whether email already exists
    existing_email = await db.execute(
        select(User).where(User.email == user_in.email)
    )
    if existing_email.scalar_one_or_none() is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A user with this email already exists",
        )

    # Check whether username already exists
    existing_username = await db.execute(
        select(User).where(User.username == user_in.username)
    )
    if existing_username.scalar_one_or_none() is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A user with this username already exists",
        )

    # Hash the password and create a User model instance
    hashed_password = hash_password(user_in.password)
    new_user = User(
        email=str(user_in.email),
        username=user_in.username,
        hashed_password=hashed_password,
    )

    db.add(new_user)

    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A user with this email or username already exists",
        )

    await db.refresh(new_user)

    return new_user


@router.post(
    "/login",
    response_model=TokenResponse,
    summary="Authenticate and establish HttpOnly session cookie",
    dependencies=[Depends(rate_limited_ip("auth", lambda: settings.RATE_LIMIT_AUTH_PER_MINUTE, window_seconds=60))],
)
async def login(
    credentials: UserLoginRequest,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> TokenResponse:
    """
    Authenticate user credentials, rotate/create a server-side session, and set HttpOnly cookies.
    """
    from rate_limit import enforce_email_rate_limit
    enforce_email_rate_limit(credentials.email, name="login_email")

    result = await db.execute(
        select(User).where(User.email == credentials.email)
    )
    user = result.scalar_one_or_none()

    if (
        user is None
        or not user.hashed_password
        or not verify_password(credentials.password, user.hashed_password)
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User account is inactive",
        )

    opaque_token = await _issue_user_session(db, user, response)
    return TokenResponse(access_token=opaque_token, token_type="bearer")


@router.get(
    "/me",
    response_model=UserResponse,
    summary="Get current authenticated user profile",
)
async def get_me(
    current_user: Annotated[User, Depends(get_current_user)],
) -> User:
    """
    Retrieve profile details of the currently authenticated user.

    - Protected using get_current_user dependency
    - Returns safe user representation (no hashed_password exposed)
    """
    return current_user


@router.delete(
    "/github",
    status_code=status.HTTP_200_OK,
    summary="Disconnect GitHub account from the current user",
)
async def disconnect_github(
    current_user: Annotated[User, Depends(get_current_user)],
) -> dict[str, object]:
    """Unlink GitHub identity and remove active GitHub App connections for the authenticated user."""
    try:
        from apps.backend.dependencies import get_database
        from apps.backend.github_linking import unlink_github_for_user
    except ImportError:
        from dependencies import get_database
        from github_linking import unlink_github_for_user

    return unlink_github_for_user(get_database(), current_user.id, actor_user_id=current_user.id)


def _send_password_reset_email(to_email: str, reset_token: str) -> None:
    try:
        from apps.backend.services.alerting import send_email_alert
    except ImportError:
        from services.alerting import send_email_alert

    frontend = urlsplit(settings.FRONTEND_URL)
    link = f"{frontend.scheme}://{frontend.netloc}/reset-password?token={reset_token}"
    sent = send_email_alert(
        to_email,
        "Reset your password",
        "Someone asked to reset the password for your AgentCloud account.\n\n"
        f"To choose a new password, open this link within 30 minutes:\n{link}\n\n"
        "If this wasn't you, ignore this email. Your password stays the same.",
    )
    if not sent:
        logger.error("Password reset email could not be delivered; check the SMTP settings")


@router.post(
    "/forgot-password",
    response_model=PasswordResetResponse,
    summary="Request a password recovery reset token",
    dependencies=[Depends(rate_limited_ip("auth", lambda: settings.RATE_LIMIT_AUTH_PER_MINUTE, window_seconds=60))],
)
async def forgot_password(
    request: ForgotPasswordRequest,
    background_tasks: BackgroundTasks,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> PasswordResetResponse:
    """
    Initiate the password recovery process.
    - Locates user by email
    - If found, issues a single-use signed password-reset token (valid for 30 minutes)
    - Emails the link after the response is sent, so timing does not reveal whether an account exists
    - Never discloses the reset token in the HTTP response
    """
    if not settings.SMTP_HOST:
        # Decided before any lookup: the answer is the same for every address.
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Password reset by email isn't available on this server. Contact the administrator.",
        )
    generic_msg = (
        f"If an account is associated with {request.email}, password reset instructions have been sent."
    )
    result = await db.execute(
        select(User).where(User.email == request.email)
    )
    user = result.scalar_one_or_none()

    if user is None or not user.is_active:
        return PasswordResetResponse(message=generic_msg)

    import hashlib
    import secrets as _secrets

    pwh_fp = hashlib.sha256((user.hashed_password or "").encode("utf-8")).hexdigest()[:16]
    jti = _secrets.token_hex(16)
    # Issue single-use signed token bound to current password hash fingerprint
    reset_token = create_access_token(
        subject=str(user.id),
        expires_delta=timedelta(minutes=30),
        extra_claims={
            "purpose": "password_reset",
            "email": str(user.email),
            "jti": jti,
            "pwh": pwh_fp,
        },
    )
    background_tasks.add_task(_send_password_reset_email, str(user.email), reset_token)
    return PasswordResetResponse(message=generic_msg)


@router.post(
    "/reset-password",
    response_model=PasswordResetResponse,
    summary="Reset password using verified token",
    dependencies=[Depends(rate_limited_ip("auth", lambda: settings.RATE_LIMIT_AUTH_PER_MINUTE, window_seconds=60))],
)
async def reset_password(
    request: ResetPasswordRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> PasswordResetResponse:
    """
    Validate the reset token and apply the new password.
    - Decodes and verifies token signature and expiration
    - Checks that token purpose is 'password_reset'
    - Hashes new password and updates user record
    """
    payload = decode_access_token(request.token)
    if not payload:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password reset token is invalid or has expired",
        )

    if payload.get("purpose") != "password_reset":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Token is not authorized for password recovery",
        )

    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Malformed token subject",
        )

    try:
        user_uuid = UUID(user_id)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid user ID format in token",
        )

    result = await db.execute(select(User).where(User.id == user_uuid))
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User account not found",
        )

    import hashlib
    import hmac

    token_pwh = payload.get("pwh")
    current_pwh = hashlib.sha256((user.hashed_password or "").encode("utf-8")).hexdigest()[:16]
    if not isinstance(token_pwh, str) or not hmac.compare_digest(token_pwh, current_pwh):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password reset token has already been used or is no longer valid",
        )

    # Update to new hashed password (rotates bcrypt salt, invalidating this token permanently)
    user.hashed_password = hash_password(request.new_password)
    await db.commit()
    await db.refresh(user)

    # Revoke all active sessions issued before the password reset
    try:
        try:
            from apps.backend.dependencies import get_session_store
        except ImportError:
            from dependencies import get_session_store
        sessions = get_session_store()
        if hasattr(sessions, "revoke_all_for_owner"):
            sessions.revoke_all_for_owner(f"user:{user.id}")
    except Exception:
        pass
    try:
        from session_lifecycle import session_lifecycle
        session_lifecycle.revoke_all_for_owner(f"user:{user.id}")
    except Exception:
        pass
    try:
        from audit_logger import record_security_audit_event
        record_security_audit_event(
            action="auth.password_reset",
            policy_decision="ALLOW",
            user_id=f"user:{user.id}",
            details={"email": str(user.email)},
        )
    except Exception:
        pass

    return PasswordResetResponse(
        message="Password has been successfully reset. You may now log in with your new password.",
    )


@router.post(
    "/logout",
    summary="Revoke the current user session and clear cookies",
)
async def logout(
    request: Request,
    response: Response,
    current_user: Annotated[User, Depends(get_current_user)],
) -> dict[str, str]:
    """Revoke all active sessions for the authenticated user and clear HttpOnly cookies."""
    try:
        from apps.backend.dependencies import get_session_store
        from apps.backend.session_auth import clear_session_cookies, extract_session_token
        from apps.backend.session_lifecycle import session_lifecycle
    except ImportError:
        from dependencies import get_session_store
        from session_auth import clear_session_cookies, extract_session_token
        from session_lifecycle import session_lifecycle

    sessions = get_session_store()
    token = extract_session_token(request)
    if token:
        sessions.revoke(token)
    if hasattr(sessions, "revoke_all_for_owner"):
        sessions.revoke_all_for_owner(f"user:{current_user.id}")
    session_lifecycle.revoke_all_for_owner(f"user:{current_user.id}")
    clear_session_cookies(response)
    return {"status": "logged_out"}



# ---------------------------------------------------------------------------
# Sign in with GitHub (separate login GitHub App: GITHUB_LOGIN_CLIENT_ID/SECRET, never the repo-access app)
# ---------------------------------------------------------------------------

GITHUB_LOGIN_STATE_COOKIE = (
    "__Host-agentcloud_gh_login_state" if settings.is_production else "agentcloud_gh_login_state"
)
GITHUB_LOGIN_NEXT_COOKIE = (
    "__Host-agentcloud_gh_login_next" if settings.is_production else "agentcloud_gh_login_next"
)
GITHUB_LOGIN_SCOPE = "read:user user:email"


def _frontend_origin() -> str:
    raw = (settings.FRONTEND_URL or "http://localhost:3000").strip()
    parts = urlsplit(raw)
    if parts.scheme and parts.netloc:
        return f"{parts.scheme}://{parts.netloc}"
    return raw.rstrip("/")


def _github_login_redirect_uri() -> str:
    configured = (settings.GITHUB_LOGIN_REDIRECT_URI or "").strip()
    return configured or f"{_frontend_origin()}/api/auth/github/callback"


def _safe_next_path(raw: str | None) -> str:
    """Only allow same-site relative paths (blocks open redirects such as //evil.com or /\\evil.com)."""
    value = (raw or "").strip()
    if not value.startswith("/") or value.startswith("//") or "\\" in value or any(c in value for c in "\r\n\t"):
        return "/projects"
    return value[:512]


def _clear_github_login_cookies(response: Response) -> None:
    for name in (GITHUB_LOGIN_STATE_COOKIE, GITHUB_LOGIN_NEXT_COOKIE):
        response.delete_cookie(name, path="/", secure=settings.is_production, httponly=True, samesite="lax")


def _github_login_error(reason: str) -> RedirectResponse:
    response = RedirectResponse(
        url=f"{_frontend_origin()}/login?{urlencode({'github_error': reason})}", status_code=302
    )
    _clear_github_login_cookies(response)
    return response


def _browser_host(request: Request) -> str | None:
    """Host the browser used, as forwarded by the Next.js proxy or edge (None if unknown)."""
    forwarded = (request.headers.get("x-forwarded-host") or "").split(",")[0].strip().lower()
    return forwarded or None


@router.get("/github/config", summary="Whether Sign in with GitHub is available")
async def github_login_config() -> dict[str, bool]:
    return {"enabled": settings.github_login_enabled}


@router.get(
    "/github/login",
    summary="Start Sign in with GitHub",
    dependencies=[Depends(rate_limited_ip("auth", lambda: settings.RATE_LIMIT_AUTH_PER_MINUTE, window_seconds=60))],
)
async def github_login_start(request: Request, next: str | None = None, hop: int = 0) -> RedirectResponse:
    """Redirect to GitHub's OAuth consent page with a signed, single-use state bound to a cookie."""
    if not settings.github_login_enabled:
        return _github_login_error("not_configured")

    # Cookies are per host name. If the browser started on another host than the one GitHub will send it
    # back to (e.g. 127.0.0.1 vs localhost), the state cookie would never come back: hop over first.
    # The target is always the configured callback origin, never a request header; ``hop`` stops loops.
    callback = urlsplit(_github_login_redirect_uri())
    browser_host = _browser_host(request)
    if not hop and browser_host and callback.netloc and browser_host != callback.netloc.lower():
        query = urlencode({"next": _safe_next_path(next), "hop": 1})
        return RedirectResponse(
            url=f"{callback.scheme}://{callback.netloc}/api/auth/github/login?{query}", status_code=302
        )

    try:
        from apps.backend.dependencies import get_database
        from apps.backend.github_linking import create_oauth_state
    except ImportError:
        from dependencies import get_database
        from github_linking import create_oauth_state

    state = create_oauth_state(get_database(), user_id=None)
    query = urlencode({
        "client_id": settings.GITHUB_LOGIN_CLIENT_ID,
        "redirect_uri": _github_login_redirect_uri(),
        "scope": GITHUB_LOGIN_SCOPE,
        "state": state,
        "allow_signup": "true",
    })
    response = RedirectResponse(url=f"{settings.GITHUB_WEB_URL}/login/oauth/authorize?{query}", status_code=302)
    cookie_opts = {"max_age": 600, "httponly": True, "samesite": "lax", "path": "/", "secure": settings.is_production}
    response.set_cookie(GITHUB_LOGIN_STATE_COOKIE, state, **cookie_opts)
    response.set_cookie(GITHUB_LOGIN_NEXT_COOKIE, _safe_next_path(next), **cookie_opts)
    return response


@router.get(
    "/github/callback",
    summary="Finish Sign in with GitHub",
    dependencies=[Depends(rate_limited_ip("auth", lambda: settings.RATE_LIMIT_AUTH_PER_MINUTE, window_seconds=60))],
)
async def github_login_callback(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
) -> RedirectResponse:
    """Verify state, exchange the code, find or create the local user, and start a session."""
    if not settings.github_login_enabled:
        return _github_login_error("not_configured")
    if error:
        # e.g. access_denied when the user clicks Cancel on GitHub
        return _github_login_error("access_denied" if error == "access_denied" else "github_error")

    try:
        from apps.backend.dependencies import get_database
        from apps.backend.github_auth import (
            GitHubError,
            exchange_oauth_code,
            get_authenticated_user,
            get_verified_primary_email,
        )
        from apps.backend.github_linking import consume_oauth_state, resolve_or_link_github_user
    except ImportError:
        from dependencies import get_database
        from github_auth import GitHubError, exchange_oauth_code, get_authenticated_user, get_verified_primary_email
        from github_linking import consume_oauth_state, resolve_or_link_github_user

    state_cookie = request.cookies.get(GITHUB_LOGIN_STATE_COOKIE)
    state_ok, _ = consume_oauth_state(get_database(), state, state_cookie)
    if not state_ok:
        if not state_cookie:
            why = "state cookie missing (sign-in started on a different host than the callback?)"
        elif state_cookie != state:
            why = "state cookie does not match the state GitHub returned"
        else:
            why = "state expired, already used, or badly signed"
        logger.warning("github login rejected: %s", why, extra={"browser_host": _browser_host(request)})
        return _github_login_error("state_mismatch")
    if not code:
        return _github_login_error("missing_code")

    try:
        user_token = await exchange_oauth_code(
            code,
            # Never None: None would mean the repository-access app's credentials (see exchange_oauth_code).
            client_id=settings.GITHUB_LOGIN_CLIENT_ID or "",
            client_secret=settings.GITHUB_LOGIN_CLIENT_SECRET or "",
            redirect_uri=_github_login_redirect_uri(),
        )
        gh_user = await get_authenticated_user(user_token)
        gh_user_id = int(gh_user["id"])
        gh_login = str(gh_user.get("login") or f"gh-{gh_user_id}")
        gh_verified_email = await get_verified_primary_email(user_token)
    except (GitHubError, KeyError, ValueError, TypeError):
        logger.exception("github login: GitHub exchange failed")
        return _github_login_error("github_error")

    try:
        linked_user, needs_password_link = resolve_or_link_github_user(
            get_database(),
            github_user_id=gh_user_id,
            github_login=gh_login,
            github_verified_email=gh_verified_email,
            bound_user_id=None,
        )
    except Exception:
        logger.exception("github login: account resolution failed")
        return _github_login_error("github_error")

    if needs_password_link:
        # A password account with this email exists but its email isn't verified: never auto-merge.
        return _github_login_error("link_required")
    if linked_user is None:
        return _github_login_error("account_inactive")

    result = await db.execute(select(User).where(User.id == linked_user.id))
    user = result.scalar_one_or_none()
    if user is None or not user.is_active:
        return _github_login_error("account_inactive")

    next_path = _safe_next_path(request.cookies.get(GITHUB_LOGIN_NEXT_COOKIE))
    response = RedirectResponse(url=f"{_frontend_origin()}{next_path}", status_code=302)
    _clear_github_login_cookies(response)
    await _issue_user_session(db, user, response)

    try:
        try:
            from apps.backend.audit_logger import record_security_audit_event
        except ImportError:
            from audit_logger import record_security_audit_event
        record_security_audit_event(
            action="auth.github_login",
            policy_decision="ALLOW",
            user_id=f"user:{user.id}",
            details={"github_user_id": gh_user_id, "github_login": gh_login},
        )
    except Exception:
        pass

    return response
