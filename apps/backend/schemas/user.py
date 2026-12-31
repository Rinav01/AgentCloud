import uuid
from datetime import datetime
from pydantic import BaseModel, EmailStr, Field

try:
    from apps.backend.schemas.auth import NewPassword, UserResponse
except ImportError:
    from schemas.auth import NewPassword, UserResponse


class UserUpdateRequest(BaseModel):
    """Schema for updating user profile."""

    email: EmailStr | None = Field(None, description="Updated email address")
    username: str | None = Field(None, min_length=3, max_length=100, description="Updated username")
    password: NewPassword | None = Field(None, description="Updated password")
    current_password: str | None = Field(None, description="Current password required when changing email or password")


UserUpdate = UserUpdateRequest

__all__ = ["UserUpdateRequest", "UserUpdate", "UserResponse"]
