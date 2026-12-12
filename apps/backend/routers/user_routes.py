from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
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
        try:
            from session_lifecycle import session_lifecycle
            session_lifecycle.revoke_all_for_owner(f"user:{current_user.id}")
        except Exception:
            pass
    return current_user