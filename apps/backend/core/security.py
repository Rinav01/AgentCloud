from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
import jwt

try:
    from config import settings
except ImportError:
    from apps.backend.config import settings

JWT_ISSUER = "agentcloud-control-plane"
JWT_AUDIENCE = "agentcloud-api"


def hash_password(password: str) -> str:
    """
    Hash a plain text password using bcrypt with automatic salt generation.

    Parameters
    ----------
    password : str
        The raw plain text password to hash.

    Returns
    -------
    str
        The secure bcrypt password hash formatted as a UTF-8 string.
    """
    pwd_bytes = password.encode("utf-8")
    salt = bcrypt.gensalt()
    return bcrypt.hashpw(pwd_bytes, salt).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """
    Verify a plain text password against an existing bcrypt hash.

    Parameters
    ----------
    plain_password : str
        The raw plain text password provided during login.
    hashed_password : str
        The stored bcrypt hash from the database.

    Returns
    -------
    bool
        True if the password matches the hash, False otherwise.
    """
    if not plain_password or not hashed_password:
        return False
    try:
        return bcrypt.checkpw(
            plain_password.encode("utf-8"),
            hashed_password.encode("utf-8"),
        )
    except (ValueError, TypeError):
        return False


def create_access_token(
    subject: str | Any,
    expires_delta: timedelta | None = None,
    extra_claims: dict[str, Any] | None = None,
) -> str:
    """
    Generate an HMAC-signed JWT access token containing the subject ('sub') claim.

    Parameters
    ----------
    subject : str | Any
        The unique user identifier (e.g. User UUID) placed in the 'sub' claim.
    expires_delta : timedelta | None, optional
        Custom duration before token expiration. If None, defaults to
        settings.ACCESS_TOKEN_EXPIRE_MINUTES.
    extra_claims : dict[str, Any] | None, optional
        Additional non-sensitive claims to encode into the payload.

    Returns
    -------
    str
        Encoded JWT access token string.

    Raises
    ------
    ValueError
        If settings.JWT_SECRET_KEY is not configured in the environment.
    """
    if not settings.JWT_SECRET_KEY:
        raise ValueError(
            "JWT_SECRET_KEY is not configured. Please set JWT_SECRET_KEY in your environment."
        )

    now = datetime.now(timezone.utc)
    if expires_delta is not None:
        expire = now + expires_delta
    else:
        expire = now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)

    payload: dict[str, Any] = {
        "sub": str(subject),
        "iat": now,
        "exp": expire,
        "iss": JWT_ISSUER,
        "aud": JWT_AUDIENCE,
    }

    if extra_claims:
        payload.update(extra_claims)

    return jwt.encode(
        payload,
        settings.JWT_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )


def decode_access_token(token: str) -> dict[str, Any] | None:
    """
    Decode, verify, and validate an incoming JWT access token.

    Parameters
    ----------
    token : str
        The raw encoded JWT access token string.

    Returns
    -------
    dict[str, Any] | None
        The decoded claims payload if the token is valid and unexpired;
        None if the token is invalid, malformed, or expired.

    Raises
    ------
    ValueError
        If settings.JWT_SECRET_KEY is not configured in the environment.
    """
    if not settings.JWT_SECRET_KEY:
        raise ValueError(
            "JWT_SECRET_KEY is not configured. Please set JWT_SECRET_KEY in your environment."
        )

    try:
        payload = jwt.decode(
            token,
            settings.JWT_SECRET_KEY,
            algorithms=[settings.JWT_ALGORITHM],
            issuer=JWT_ISSUER,
            audience=JWT_AUDIENCE,
        )
        return payload
    except (jwt.ExpiredSignatureError, jwt.InvalidTokenError):
        return None
