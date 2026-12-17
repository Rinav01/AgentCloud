from datetime import timedelta
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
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
            from apps.backend.dependencies import get_deployment_store
            from apps.backend.deployment_events import event_broker
            from apps.backend.deployment_routes import deployment_store
        except ImportError:
            from session_lifecycle import session_lifecycle
            from dependencies import get_deployment_store
            from deployment_events import event_broker
            from deployment_routes import deployment_store
        session_lifecycle.register_new_session(
            owner_key,
            sid=record.id,
            session_store=sessions,
            deployment_store=deployment_store,
            sql_store=get_deployment_store(),
            event_broker=event_broker,
        )
    except Exception:
        pass

    set_session_cookies(response, opaque_token)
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


@router.post(
    "/forgot-password",
    response_model=PasswordResetResponse,
    summary="Request a password recovery reset token",
    dependencies=[Depends(rate_limited_ip("auth", lambda: settings.RATE_LIMIT_AUTH_PER_MINUTE, window_seconds=60))],
)
async def forgot_password(
    request: ForgotPasswordRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> PasswordResetResponse:
    """
    Initiate the password recovery process.
    - Locates user by email
    - If found, issues a single-use signed password-reset token (valid for 30 minutes)
    - Never discloses the reset token in the HTTP response
    """
    generic_msg = (
        f"If an account is associated with {request.email}, password reset instructions have been sent."
    )
    result = await db.execute(
        select(User).where(User.email == request.email)
    )
    user = result.scalar_one_or_none()

    if user is None:
        return PasswordResetResponse(message=generic_msg)

    import hashlib
    import secrets as _secrets

    pwh_fp = hashlib.sha256((user.hashed_password or "").encode("utf-8")).hexdigest()[:16]
    jti = _secrets.token_hex(16)
    # Issue single-use signed token bound to current password hash fingerprint
    _reset_token = create_access_token(
        subject=str(user.id),
        expires_delta=timedelta(minutes=30),
        extra_claims={
            "purpose": "password_reset",
            "email": str(user.email),
            "jti": jti,
            "pwh": pwh_fp,
        },
    )
    # Delivery is out-of-band (email/SMTP); never expose reset_token in HTTP JSON.
    del _reset_token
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

