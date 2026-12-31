import uuid
from datetime import datetime
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, EmailStr, Field

MIN_PASSWORD_LENGTH = 8
MAX_PASSWORD_BYTES = 72  # bcrypt can't use more


def _fits_bcrypt(password: str) -> str:
    if len(password.encode("utf-8")) > MAX_PASSWORD_BYTES:
        raise ValueError(f"Password must be at most {MAX_PASSWORD_BYTES} characters (fewer with accents or emoji)")
    return password


# For choosing a password. Signing in accepts any, so older, shorter passwords keep working.
NewPassword = Annotated[str, Field(min_length=MIN_PASSWORD_LENGTH), AfterValidator(_fits_bcrypt)]


class UserRegisterRequest(BaseModel):
    """Schema for user registration request."""

    email: EmailStr = Field(..., max_length=255, description="User email address")
    username: str = Field(..., min_length=3, max_length=100, description="Unique username")
    password: NewPassword = Field(..., description="Plain text password")


class UserLoginRequest(BaseModel):
    """Schema for user login request."""

    email: EmailStr = Field(..., max_length=255, description="User email address")
    password: str = Field(..., description="Plain text password")


class UserResponse(BaseModel):
    """Schema for safe user profile response (excluding sensitive credentials)."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    username: str
    is_active: bool
    role: str = "user"
    created_at: datetime


class TokenResponse(BaseModel):
    """Schema for JWT authentication token response."""

    access_token: str
    token_type: str = "bearer"


class ForgotPasswordRequest(BaseModel):
    """Schema for forgot password recovery request."""

    email: EmailStr = Field(..., max_length=255, description="Registered email address")


class ResetPasswordRequest(BaseModel):
    """Schema for resetting password with verification token."""

    token: str = Field(..., description="Password reset verification token")
    new_password: NewPassword = Field(..., description="New plain text password")


class PasswordResetResponse(BaseModel):
    """Schema for password reset response."""

    message: str
    reset_token: str | None = None
    reset_url: str | None = None


# Aliases for convenience and backward compatibility
UserRegister = UserRegisterRequest
UserCreate = UserRegisterRequest
UserLogin = UserLoginRequest
LoginRequest = UserLoginRequest
Token = TokenResponse
