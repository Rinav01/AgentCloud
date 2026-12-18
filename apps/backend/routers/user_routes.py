import json as _json
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.exc import IntegrityError

try:
    from apps.backend.core.dependencies import get_current_user
    from apps.backend.core.security import hash_password, verify_password
    from apps.backend.db.session import get_db
    from apps.backend.models.user import User
    from apps.backend.schemas.auth import UserResponse
    from apps.backend.schemas.user import UserUpdateRequest
except ModuleNotFoundError as err:
    if err.name and (err.name.startswith("apps") or err.name in ("core", "db", "models", "schemas")):
        from core.dependencies import get_current_user
        from core.security import hash_password, verify_password
        from db.session import get_db
        from models.user import User
        from schemas.auth import UserResponse
        from schemas.user import UserUpdateRequest
    else:
        raise

router = APIRouter(prefix="/api/users", tags=["Users"])


@router.get(
    "/me",
    response_model=UserResponse,
    summary="Get current user profile",
)
async def get_my_profile(
    current_user: Annotated[User, Depends(get_current_user)],
) -> User:
    """Retrieve profile for the currently authenticated user."""
    return current_user


@router.patch(
    "/me",
    response_model=UserResponse,
    summary="Update current user profile",
)
async def update_my_profile(
    user_update: UserUpdateRequest,
    response: Response,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> User:
    """Update profile information (username, email, or password) for current user."""
    changing_email = user_update.email is not None and user_update.email != current_user.email
    changing_password = user_update.password is not None
    if (changing_email or changing_password) and current_user.hashed_password:
        if not user_update.current_password or not verify_password(
            user_update.current_password, current_user.hashed_password
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Current password is required and must be valid to change email or password",
            )

    if changing_email:
        existing_email = await db.execute(
            select(User).where(User.email == user_update.email, User.id != current_user.id)
        )
        if existing_email.scalar_one_or_none() is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A user with this email already exists",
            )
        current_user.email = user_update.email

    if user_update.username is not None and user_update.username != current_user.username:
        existing_username = await db.execute(
            select(User).where(User.username == user_update.username, User.id != current_user.id)
        )
        if existing_username.scalar_one_or_none() is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A user with this username already exists",
            )
        current_user.username = user_update.username

    if user_update.password is not None:
        current_user.hashed_password = hash_password(user_update.password)

    db.add(current_user)

    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A user with this email or username already exists",
        )

    await db.refresh(current_user)
    if changing_password:
        owner_key = f"user:{current_user.id}"
        try:
            try:
                from apps.backend.dependencies import get_deployment_store, get_session_store
                from apps.backend.session_auth import set_session_cookies
                from apps.backend.session_lifecycle import session_lifecycle
                from apps.backend.deployment_events import event_broker
                from apps.backend.deployment_routes import deployment_store
            except ImportError:
                from dependencies import get_deployment_store, get_session_store
                from session_auth import set_session_cookies
                from session_lifecycle import session_lifecycle
                from deployment_events import event_broker
                from deployment_routes import deployment_store

            sessions = get_session_store()
            if hasattr(sessions, "revoke_all_for_owner"):
                sessions.revoke_all_for_owner(owner_key)
            session_lifecycle.revoke_all_for_owner(owner_key)
            new_token, rec = sessions.create_direct(
                owner_key=owner_key,
                role="admin" if current_user.is_superuser else "user",
                github_login=current_user.username,
            )
            session_lifecycle.register_new_session(
                owner_key,
                sid=rec.id,
                session_store=sessions,
                deployment_store=deployment_store,
                sql_store=get_deployment_store(),
                event_broker=event_broker,
            )
            set_session_cookies(response, new_token)
        except Exception:
            pass
    return current_user


DEFAULT_PREFERENCES: dict[str, Any] = {
    "onboarding_dismissed": False,
    "projects_sort": "updated",
    "projects_filter": "All",
    "dismissed_tips": [],
}


def _merged_preferences(user: User) -> dict[str, Any]:
    raw = getattr(user, "preferences", None)
    merged = dict(DEFAULT_PREFERENCES)
    if isinstance(raw, dict):
        merged.update(raw)
    return merged


@router.get(
    "/me/preferences",
    summary="Get persisted UI preferences for current user",
)
async def get_my_preferences(
    current_user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    """Retrieve persisted UI and onboarding preferences for the authenticated user."""
    return _merged_preferences(current_user)


@router.patch(
    "/me/preferences",
    summary="Update UI preferences for current user",
)
async def update_my_preferences(
    patch: dict[str, Any],
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, Any]:
    """Shallow-merge bounded UI preferences into the user's JSON preferences column."""
    if not isinstance(patch, dict) or len(patch) > 32:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Preferences patch must be a JSON object with at most 32 keys",
        )
    merged = _merged_preferences(current_user)
    merged.update(patch)
    if len(merged) > 32 or len(_json.dumps(merged, default=str)) > 16384:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Preferences payload exceeds size limits (max 32 keys, 16KB)",
        )
    current_user.preferences = merged
    db.add(current_user)
    await db.commit()
    await db.refresh(current_user)
    return _merged_preferences(current_user)


def _get_notifications_db():
    try:
        from dependencies import get_database
    except ImportError:
        from apps.backend.dependencies import get_database
    return get_database()


@router.get(
    "/me/notifications",
    summary="List in-app notifications for current user",
)
async def get_my_notifications(
    current_user: Annotated[User, Depends(get_current_user)],
    limit: int = Query(default=50, ge=1, le=100),
) -> dict[str, Any]:
    """Return recent in-app notifications and unread count for the current user."""
    try:
        from notifications import list_notifications
    except ImportError:
        from apps.backend.notifications import list_notifications
    return list_notifications(_get_notifications_db(), str(current_user.id), limit=limit)


@router.post(
    "/me/notifications/read-all",
    summary="Mark all in-app notifications read",
)
async def mark_all_my_notifications_read(
    current_user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    """Mark all unread notifications read for the current user."""
    try:
        from notifications import mark_notification_read
    except ImportError:
        from apps.backend.notifications import mark_notification_read
    updated = mark_notification_read(_get_notifications_db(), str(current_user.id), None)
    return {"marked_read": updated}


@router.post(
    "/me/notifications/{notification_id}/read",
    summary="Mark a single in-app notification read",
)
async def mark_single_notification_read(
    notification_id: str,
    current_user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    """Mark a single notification read if owned by the current user."""
    try:
        from notifications import mark_notification_read
    except ImportError:
        from apps.backend.notifications import mark_notification_read
    updated = mark_notification_read(_get_notifications_db(), str(current_user.id), notification_id)
    return {"marked_read": updated}