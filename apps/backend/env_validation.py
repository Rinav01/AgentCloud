"""Startup environment validation and CSPRNG platform secret bootstrapper."""

from __future__ import annotations

import base64
import json
import os
import secrets
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field, ValidationError, field_validator

_RUNTIME_SECRETS_FILE = Path(__file__).resolve().parents[2] / ".agentcloud.runtime.secrets.json"
_GENERATED_KEYS = ("JWT_SECRET_KEY", "SESSION_SECRET", "SECRETS_ENCRYPTION_KEY")


def is_test_mode() -> bool:
    return os.getenv("AGENTCLOUD_TEST_MODE", "").strip().lower() in {"1", "true", "yes"}


def _in_pytest() -> bool:
    return is_test_mode()


def _load_persisted_runtime_secrets(path: Path = _RUNTIME_SECRETS_FILE) -> dict[str, str]:
    try:
        if path.is_file():
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return {str(k): str(v) for k, v in data.items() if isinstance(k, str) and isinstance(v, str)}
    except Exception:
        pass
    return {}


def _save_persisted_runtime_secrets(values: dict[str, str], path: Path = _RUNTIME_SECRETS_FILE) -> None:
    try:
        payload = (json.dumps(values, indent=2) + "\n").encode("utf-8")
        fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        try:
            os.write(fd, payload)
        finally:
            os.close(fd)
        os.chmod(path, 0o600)
    except Exception:
        # Non-fatal if running on a read-only filesystem
        pass


def ensure_runtime_platform_secrets(
    env_name: str,
    secrets_file: Path | None = None,
) -> dict[str, str]:
    """Resolve platform cryptographic secrets without hardcoded fallback literals.

    - In production, missing secrets remain empty so ``validate_runtime_env`` fails fast.
    - Outside production, missing secrets are generated once with ``secrets`` (CSPRNG)
      and persisted to ``.agentcloud.runtime.secrets.json`` (mode 0600, gitignored).
    """
    resolved: dict[str, str] = {}
    is_prod = env_name.strip().lower() == "production"
    target_file = secrets_file or _RUNTIME_SECRETS_FILE
    persisted = {} if (is_prod or _in_pytest()) else _load_persisted_runtime_secrets(target_file)
    dirty = False

    for key in _GENERATED_KEYS:
        env_val = (os.getenv(key) or "").strip()
        if env_val:
            resolved[key] = env_val
            continue
        if is_prod:
            resolved[key] = ""
            continue
        if persisted.get(key):
            resolved[key] = persisted[key]
            continue
        if key == "SECRETS_ENCRYPTION_KEY":
            # 32-byte key encoded as URL-safe base64 (compatible with both AES-256-GCM and Fernet)
            resolved[key] = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")
        else:
            resolved[key] = secrets.token_urlsafe(48)
        persisted[key] = resolved[key]
        dirty = True

    if dirty and not is_prod and not _in_pytest():
        _save_persisted_runtime_secrets(persisted, target_file)

    return resolved


class RuntimeEnvSchema(BaseModel):
    ENVIRONMENT: str = Field(default="development")
    DATABASE_URL: str = Field(min_length=1)
    BACKEND_URL: str = Field(min_length=1)
    FRONTEND_URL: str = Field(min_length=1)
    DOCKER_TESTER_URL: str = Field(min_length=1)
    JWT_SECRET_KEY: str = Field(default="")
    SESSION_SECRET: str = Field(default="")
    SECRETS_ENCRYPTION_KEY: str = Field(default="")
    SESSION_TTL_HOURS: int = Field(default=24, ge=1, le=720)

    @field_validator("ENVIRONMENT")
    @classmethod
    def _valid_env(cls, v: str) -> str:
        allowed = {"development", "production", "test", "staging"}
        if v.strip().lower() not in allowed:
            raise ValueError(f"ENVIRONMENT must be one of {sorted(allowed)}, got {v!r}")
        return v.strip().lower()

    @field_validator("BACKEND_URL", "FRONTEND_URL", "DOCKER_TESTER_URL")
    @classmethod
    def _valid_http_url(cls, v: str) -> str:
        if not (v.startswith("http://") or v.startswith("https://")):
            raise ValueError(f"Expected an http:// or https:// URL, got {v!r}")
        return v

    @field_validator("SECRETS_ENCRYPTION_KEY")
    @classmethod
    def _valid_encryption_key(cls, v: str) -> str:
        if not v:
            return v
        try:
            raw = base64.urlsafe_b64decode(v.encode("ascii"))
            if len(raw) == 32:
                return v
        except Exception:
            pass
        if len(v.encode("utf-8")) < 16:
            raise ValueError(
                "SECRETS_ENCRYPTION_KEY must be a 32-byte urlsafe-base64 key or at least 16 characters."
            )
        return v


def validate_runtime_env(settings_obj: Any) -> RuntimeEnvSchema:
    """Validate critical backend configuration on startup with human-readable fix hints."""
    payload = {
        "ENVIRONMENT": getattr(settings_obj, "ENVIRONMENT", "development"),
        "DATABASE_URL": getattr(settings_obj, "DATABASE_URL", ""),
        "BACKEND_URL": getattr(settings_obj, "BACKEND_URL", ""),
        "FRONTEND_URL": getattr(settings_obj, "FRONTEND_URL", ""),
        "DOCKER_TESTER_URL": getattr(settings_obj, "DOCKER_TESTER_URL", ""),
        "JWT_SECRET_KEY": getattr(settings_obj, "JWT_SECRET_KEY", ""),
        "SESSION_SECRET": getattr(settings_obj, "SESSION_SECRET", ""),
        "SECRETS_ENCRYPTION_KEY": getattr(settings_obj, "SECRETS_ENCRYPTION_KEY", ""),
        "SESSION_TTL_HOURS": getattr(settings_obj, "SESSION_TTL_HOURS", 24),
    }
    try:
        model = RuntimeEnvSchema(**payload)
    except ValidationError as exc:
        hints = []
        for err in exc.errors():
            loc = ".".join(str(x) for x in err.get("loc", []))
            hints.append(f"- {loc}: {err.get('msg')}. Set {loc} in .env or environment.")
        raise RuntimeError(
            "AgentCloud environment validation failed:\n" + "\n".join(hints)
        ) from exc

    if model.ENVIRONMENT == "production":
        missing = []
        if not model.JWT_SECRET_KEY or len(model.JWT_SECRET_KEY) < 32:
            missing.append(
                "JWT_SECRET_KEY (missing or <32 chars — generate with `python -c \"import secrets; print(secrets.token_urlsafe(48))\"`)"
            )
        if not model.SECRETS_ENCRYPTION_KEY:
            missing.append(
                "SECRETS_ENCRYPTION_KEY (missing — generate with `python -c \"import base64,secrets; print(base64.urlsafe_b64encode(secrets.token_bytes(32)).decode())\"`)"
            )
        if not model.SESSION_SECRET or len(model.SESSION_SECRET) < 16:
            missing.append(
                "SESSION_SECRET (missing — generate with `python -c \"import secrets; print(secrets.token_urlsafe(48))\"`)"
            )
        if not (getattr(settings_obj, "DOCKER_TESTER_TOKEN", "") or "").strip():
            missing.append(
                "DOCKER_TESTER_TOKEN (missing — set a strong shared bearer token between backend and docker-tester)"
            )
        if missing:
            raise RuntimeError(
                "Missing required production secrets:\n- " + "\n- ".join(missing)
            )
    return model
