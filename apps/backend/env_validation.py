"""Startup environment validation and CSPRNG platform secret bootstrapper."""

from __future__ import annotations

import base64
import json
import logging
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


# Loopback ports owned by the production stack on a shared host. A dev stack
# (AGENTCLOUD_INSTANCE set) refuses to use them, so it can never migrate or write to
# production's database or queues by accident.
_PROD_LOOPBACK_PORTS = {"postgres": 5432, "redis": 6379}
_LOOPBACK_HOSTS = {"localhost", "127.0.0.1", "::1", "0.0.0.0", ""}


def _url_host_port(url: str, default_port: int) -> tuple[str, int] | None:
    from urllib.parse import urlsplit

    try:
        parts = urlsplit(url or "")
        if not parts.scheme or parts.scheme.startswith("sqlite"):
            return None
        return (parts.hostname or "").lower(), int(parts.port or default_port)
    except ValueError:
        return None


def assert_dev_isolation(
    database_url: str,
    redis_url: str = "",
    env: Any = None,
) -> None:
    """In a dev stack, refuse production's Postgres/Redis and ENVIRONMENT=production.

    No-op when AGENTCLOUD_INSTANCE is unset (production and CI)."""
    env = os.environ if env is None else env
    instance = (env.get("AGENTCLOUD_INSTANCE") or "").strip()
    if not instance:
        return
    problems: list[str] = []
    if (env.get("ENVIRONMENT") or "").strip().lower() in {"production", "prod"}:
        problems.append("ENVIRONMENT=production is not allowed in a dev stack")
    for label, url, port in (
        ("database", database_url, _PROD_LOOPBACK_PORTS["postgres"]),
        ("redis", redis_url, _PROD_LOOPBACK_PORTS["redis"]),
    ):
        hp = _url_host_port(url, port)
        if hp and hp[0] in _LOOPBACK_HOSTS and hp[1] == port:
            problems.append(f"{label} points at 127.0.0.1:{port}, which is production's (use the dev port)")
    if problems:
        raise RuntimeError(
            f"Refusing to start dev instance {instance!r}: " + "; ".join(problems)
            + ". See docs/guides/local-development.md."
        )


# ---------------------------------------------------------------------------
# GitHub configuration (three apps: production repo access, login, dev repo access)
#
# Messages below name variables and file paths only, never their values or file contents.
# ---------------------------------------------------------------------------

_logger = logging.getLogger("agentcloud.config")

# The repository-access GitHub App (App 1 in production, the dev app in development).
_GITHUB_APP_VARS = ("GITHUB_APP_ID", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET")
# Compared between .env.dev and .env.prod: a dev stack must use its own app, never production's.
_GITHUB_DEV_MUST_DIFFER = ("GITHUB_APP_ID", "GITHUB_CLIENT_ID", "GITHUB_PRIVATE_KEY_PATH")


def resolve_private_key_path(raw: str) -> Path:
    """Resolve GITHUB_PRIVATE_KEY_PATH: absolute, else the cwd, the backend folder, or the repo root."""
    path = Path(raw)
    if path.is_absolute():
        return path
    backend_dir = Path(__file__).resolve().parent
    candidates = [Path.cwd() / path, backend_dir / path, backend_dir.parents[1] / path]
    return next((c for c in candidates if c.exists()), candidates[0])


def _private_key_problem(settings_obj: Any) -> str | None:
    """Why the configured private key is unusable (None if it looks fine). Never includes key material."""
    inline = (getattr(settings_obj, "GITHUB_PRIVATE_KEY", "") or "").strip()
    if inline:
        return None if "PRIVATE KEY" in inline else "GITHUB_PRIVATE_KEY does not look like a PEM private key"
    raw = (getattr(settings_obj, "GITHUB_PRIVATE_KEY_PATH", "") or "").strip()
    if not raw:
        return "set GITHUB_PRIVATE_KEY_PATH (path to the app's .pem file) or GITHUB_PRIVATE_KEY"
    path = resolve_private_key_path(raw)
    if not path.is_file():
        return f"GITHUB_PRIVATE_KEY_PATH points to a missing file ({path})"
    try:
        with path.open("rb") as fh:
            head = fh.read(256)
    except OSError as exc:
        return f"GITHUB_PRIVATE_KEY_PATH file is not readable ({path}: {type(exc).__name__})"
    if b"PRIVATE KEY" not in head:
        return f"GITHUB_PRIVATE_KEY_PATH file does not look like a PEM private key ({path})"
    return None


def github_config_problems(settings_obj: Any) -> list[str]:
    """Problems with the GitHub login and repository-access settings. Pure: logs nothing, raises nothing."""
    get = lambda name: (getattr(settings_obj, name, "") or "").strip()  # noqa: E731
    problems: list[str] = []

    login_id, login_secret = get("GITHUB_LOGIN_CLIENT_ID"), get("GITHUB_LOGIN_CLIENT_SECRET")
    if bool(login_id) != bool(login_secret):
        missing = "GITHUB_LOGIN_CLIENT_SECRET" if login_id else "GITHUB_LOGIN_CLIENT_ID"
        problems.append(f"Sign in with GitHub is half configured: {missing} is empty (set both or neither)")

    app_set = {name: bool(get(name)) for name in _GITHUB_APP_VARS}
    has_install_target = bool(get("GITHUB_APP_INSTALL_URL") or get("GITHUB_APP_NAME"))
    has_key = bool(get("GITHUB_PRIVATE_KEY") or get("GITHUB_PRIVATE_KEY_PATH"))
    anything_set = any(app_set.values()) or has_install_target or has_key
    if anything_set:
        missing = [name for name, ok in app_set.items() if not ok]
        if not has_install_target:
            missing.append("GITHUB_APP_INSTALL_URL (or GITHUB_APP_NAME)")
        if missing:
            problems.append("GitHub App repository access is half configured; empty: " + ", ".join(missing))
        key_problem = _private_key_problem(settings_obj)
        if key_problem:
            problems.append(key_problem)
    elif (getattr(settings_obj, "ENVIRONMENT", "") or "").strip().lower() in {"production", "prod"}:
        problems.append("GitHub App repository access is not configured (GITHUB_APP_ID, GITHUB_CLIENT_ID, ...)")

    if login_id and login_id == get("GITHUB_CLIENT_ID"):
        problems.append(
            "GITHUB_LOGIN_CLIENT_ID equals GITHUB_CLIENT_ID: sign-in and repository access must be separate GitHub Apps"
        )
    return problems


def warn_github_config(settings_obj: Any) -> list[str]:
    """Log GitHub configuration problems as warnings. Never fails startup (production config is not yet verified)."""
    problems = github_config_problems(settings_obj)
    for problem in problems:
        _logger.warning("GitHub configuration: %s", problem)
    if not any((getattr(settings_obj, n, "") or "").strip() for n in _GITHUB_APP_VARS):
        _logger.info("GitHub App repository access is not configured; /github/install reports github_app_not_configured")
    return problems


def _production_overlay_values(env: Any) -> dict[str, str]:
    """Values from this checkout's .env.prod (the overlay only), for comparison. Empty if there is none."""
    try:
        from shared.env_files import BASE_FILE_VAR, REPO_ROOT, env_files, merged_values
    except ImportError:
        return {}
    files = [p for p in env_files(REPO_ROOT, "prod", env.get(BASE_FILE_VAR) or None) if p.name.endswith(".prod")]
    return merged_values(files) if files else {}


def assert_dev_github_separation(env: Any = None, prod_values: dict[str, str] | None = None) -> None:
    """In a dev stack, refuse production's GitHub App (same app ID, client ID or key file as .env.prod).

    No-op when AGENTCLOUD_INSTANCE is unset (production and CI). Sign-in credentials are shared on purpose."""
    env = os.environ if env is None else env
    instance = (env.get("AGENTCLOUD_INSTANCE") or "").strip()
    if not instance:
        return
    prod = _production_overlay_values(env) if prod_values is None else prod_values
    clashes = []
    for name in _GITHUB_DEV_MUST_DIFFER:
        dev_value, prod_value = (env.get(name) or "").strip(), (prod.get(name) or "").strip()
        if not dev_value or not prod_value:
            continue
        same = dev_value == prod_value
        if name == "GITHUB_PRIVATE_KEY_PATH" and not same:
            same = resolve_private_key_path(dev_value).resolve() == resolve_private_key_path(prod_value).resolve()
        if same:
            clashes.append(name)
    if clashes:
        raise RuntimeError(
            f"Refusing to start dev instance {instance!r}: {', '.join(clashes)} match .env.prod. "
            "Development must use its own GitHub App (see docs/guides/local-development.md#dev-github-app)."
        )


def validate_runtime_env(settings_obj: Any) -> RuntimeEnvSchema:
    """Validate critical backend configuration on startup with human-readable fix hints."""
    assert_dev_isolation(
        getattr(settings_obj, "DATABASE_URL", "") or "",
        getattr(settings_obj, "REDIS_URL", "") or "",
    )
    assert_dev_github_separation()
    warn_github_config(settings_obj)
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
