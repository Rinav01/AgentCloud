"""Plain-language explanations for app secrets and classification of internal auto-generated secrets."""

from __future__ import annotations

import re
import secrets
from typing import Any

# Secrets that belong to internal session/token signing or framework internals:
# users should NEVER be prompted to invent or paste these.
_AUTO_GENERATED_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"^SESSION_SECRET$", re.IGNORECASE),
    re.compile(r"^NEXTAUTH_SECRET$", re.IGNORECASE),
    re.compile(r"^AUTH_SECRET$", re.IGNORECASE),
    re.compile(r"^JWT_SECRET(_KEY)?$", re.IGNORECASE),
    re.compile(r"^(FLASK|DJANGO)_SECRET_KEY$", re.IGNORECASE),
    re.compile(r"^SECRET_KEY$", re.IGNORECASE),
    re.compile(r"^APP_SECRET(_KEY)?$", re.IGNORECASE),
    re.compile(r"^(COOKIE|CSRF)_SECRET$", re.IGNORECASE),
    re.compile(r"^ENCRYPTION_KEY$", re.IGNORECASE),
    re.compile(r"^SECRETS_ENCRYPTION_KEY$", re.IGNORECASE),
    re.compile(r"^WEBHOOK_SECRET$", re.IGNORECASE),
)

_SECRET_GUIDES: dict[str, dict[str, str]] = {
    "DATABASE_URL": {
        "description": "Connection string used by your app to connect to its primary database (PostgreSQL, MySQL, etc.).",
        "where_to_get": "Copy the connection URI from your database provider dashboard (e.g. Supabase, Neon, RDS) in the form postgresql://user:pass@host:5432/db.",
    },
    "REDIS_URL": {
        "description": "Connection URI for Redis caching, queues, or rate limiting.",
        "where_to_get": "Copy from your Redis provider (e.g. Upstash, Redis Cloud) or use redis://host:6379/0.",
    },
    "GEMINI_API_KEY": {
        "description": "Google Gemini API key used by your application's AI features.",
        "where_to_get": "Create one at Google AI Studio (aistudio.google.com/apikey).",
    },
    "OPENAI_API_KEY": {
        "description": "OpenAI API key used for GPT/embedding requests in your app.",
        "where_to_get": "Create a secret key at platform.openai.com/api-keys.",
    },
    "ANTHROPIC_API_KEY": {
        "description": "Anthropic API key used for Claude requests in your app.",
        "where_to_get": "Generate one in the Anthropic Console (console.anthropic.com).",
    },
    "STRIPE_SECRET_KEY": {
        "description": "Stripe API secret key for processing payments or subscriptions.",
        "where_to_get": "Copy from Stripe Dashboard -> Developers -> API keys (starts with sk_test_ or sk_live_).",
    },
    "PAYPAL_CLIENT_ID": {
        "description": "PayPal OAuth Client ID identifying your merchant integration.",
        "where_to_get": "Create a REST API app at developer.paypal.com -> Apps & Credentials.",
    },
    "PAYPAL_CLIENT_SECRET": {
        "description": "PayPal OAuth Client Secret paired with PAYPAL_CLIENT_ID.",
        "where_to_get": "Copy from the same REST API app at developer.paypal.com -> Apps & Credentials.",
    },
    "CHANNEL3_API_KEY": {
        "description": "Channel3 API key required by your product integration.",
        "where_to_get": "Generate in your Channel3 developer account dashboard.",
    },
}


def is_internal_auto_secret(key: str) -> bool:
    """Return True if *key* is an internal signing/session/encryption key that AgentCloud should auto-generate."""
    normalized = (key or "").strip()
    return any(p.match(normalized) for p in _AUTO_GENERATED_PATTERNS)


def filter_user_required_secrets(keys: list[str] | tuple[str, ...]) -> tuple[list[str], list[str]]:
    """Split *keys* into (user_required_keys, auto_generated_keys)."""
    user_keys: list[str] = []
    auto_keys: list[str] = []
    for k in keys:
        if is_internal_auto_secret(k):
            if k not in auto_keys:
                auto_keys.append(k)
        else:
            if k not in user_keys:
                user_keys.append(k)
    return user_keys, auto_keys


def generate_internal_secret_values(keys: list[str]) -> dict[str, str]:
    """Create cryptographically random values for internal auto-generated keys."""
    return {k: secrets.token_urlsafe(32) for k in keys if is_internal_auto_secret(k)}


def describe_secret(key: str) -> dict[str, Any]:
    """Return a plain-language explanation and setup hint for a user-owned app secret."""
    upper = (key or "").strip().upper()
    if upper in _SECRET_GUIDES:
        return {"key": key, **_SECRET_GUIDES[upper]}

    if upper.endswith("_URL") or upper.endswith("_URI") or "DATABASE" in upper or "MONGO" in upper:
        return {
            "key": key,
            "description": f"Service or database connection string expected by your app via `{upper}`.",
            "where_to_get": "Copy the connection URL from your hosted database or external service dashboard.",
        }
    if "CLIENT_SECRET" in upper or "OAUTH" in upper:
        return {
            "key": key,
            "description": f"Third-party OAuth application secret for `{upper}`.",
            "where_to_get": "Find this inside the OAuth App / Credentials settings of the external provider.",
        }
    if "API_KEY" in upper or upper.endswith("_TOKEN") or upper.endswith("_KEY"):
        return {
            "key": key,
            "description": f"API credential required by your application (`{upper}`).",
            "where_to_get": "Generate an API key or access token from the corresponding external provider's developer console.",
        }
    return {
        "key": key,
        "description": f"Environment secret referenced by your repository (`{upper}`).",
        "where_to_get": "Check your project's `.env.example` or service provider dashboard for this credential.",
    }


_LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "0.0.0.0", "::1"})


def mask_connection_url(raw: str) -> str:
    """Replace password in any URL with '***' so plaintext secrets never leak."""
    import urllib.parse

    if not raw or "://" not in raw:
        return raw
    try:
        parts = urllib.parse.urlsplit(raw)
        if parts.password is None:
            return raw
        user = urllib.parse.quote(parts.username or "", safe="")
        host_part = parts.hostname or ""
        if ":" in host_part:
            host_part = f"[{host_part}]"
        port_part = f":{parts.port}" if parts.port else ""
        netloc = f"{user}:***@{host_part}{port_part}" if user else f"***@{host_part}{port_part}"
        return urllib.parse.urlunsplit((parts.scheme, netloc, parts.path, parts.query, parts.fragment))
    except Exception:
        return "[REDACTED_URL]"


def detect_localhost_url_issues(env_values: dict[str, str] | None) -> list[dict[str, Any]]:
    """Detect loopback hosts in DATABASE_URL / *_URL / *_HOST values (with masked passwords)."""
    import urllib.parse

    issues: list[dict[str, Any]] = []
    for key, raw_val in sorted((env_values or {}).items()):
        if not isinstance(raw_val, str) or not raw_val.strip():
            continue
        is_target_key = key == "DATABASE_URL" or key.endswith(("_URL", "_HOST"))
        if not is_target_key:
            continue
        val = raw_val.strip()
        host = ""
        port: int | None = None
        if "://" in val:
            try:
                parsed = urllib.parse.urlsplit(val)
                host = (parsed.hostname or "").lower()
                port = parsed.port
            except Exception:
                continue
        elif key.endswith("_HOST"):
            host = val.lower()

        if host not in _LOOPBACK_HOSTS:
            continue

        masked = mask_connection_url(val) if "://" in val else host
        host_disp = f"{host}:{port}" if port else host
        issues.append({
            "id": f"LOCALHOST_URL_{key}",
            "severity": "warning",
            "deployment_blocking": False,
            "component": "database" if "DATABASE" in key else "environment",
            "key": key,
            "original_host": host,
            "port": port,
            "masked_url": masked,
            "message": (
                f"{key} points to loopback address '{host_disp}' ({masked}), which cannot be reached "
                "from inside a Docker container. Enable automatic rewrite to 'host.docker.internal' "
                "(or attach the Postgres container on the Docker network)."
            ),
            "resolution": {
                "type": "auto_fix",
                "agent_allowed": False,
                "action": "rewrite_to_host_docker_internal",
                "actions": ["Auto-rewrite host to host.docker.internal in container runtime"],
                "description": (
                    "Rewrites host to host.docker.internal (with --add-host=host.docker.internal:host-gateway) "
                    "only inside the container environment while keeping your stored secret unchanged."
                ),
            },
        })
    return issues



_PUBLIC_ENV_PREFIXES = ("VITE_", "NEXT_PUBLIC_", "REACT_APP_", "EXPO_PUBLIC_", "PUBLIC_", "NUXT_PUBLIC_")
_SECRET_VALUE_PATTERNS = (
    re.compile(r"^sk-[A-Za-z0-9_\-]{20,}$"),
    re.compile(r"^sk_(live|test)_[A-Za-z0-9]{16,}$"),
    re.compile(r"^(ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}$"),
    re.compile(r"^AKIA[0-9A-Z]{16}$"),
    re.compile(r"^xox[abprs]-[A-Za-z0-9-]{10,}$"),
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
)
_SECRET_KEY_HINTS = ("OPENAI", "ANTHROPIC", "SECRET", "PRIVATE_KEY", "SERVICE_ROLE", "STRIPE_SECRET", "GROQ", "GEMINI")


def detect_public_secret_vars(env_values: dict[str, str] | None) -> list[dict[str, Any]]:
    """Warn when a browser-exposed variable (VITE_*, NEXT_PUBLIC_*, ...) looks like a server-side secret.

    Firebase web keys are designed to be public and are not flagged.
    """
    issues: list[dict[str, Any]] = []
    for key, raw in sorted((env_values or {}).items()):
        if not key.startswith(_PUBLIC_ENV_PREFIXES):
            continue
        val = raw.strip() if isinstance(raw, str) else ""
        by_value = any(p.search(val) for p in _SECRET_VALUE_PATTERNS) if val else False
        by_name = any(h in key.upper() for h in _SECRET_KEY_HINTS)
        if not (by_value or by_name):
            continue
        issues.append({
            "id": f"PUBLIC_SECRET_{key}",
            "severity": "warning",
            "deployment_blocking": False,
            "component": "environment",
            "key": key,
            "message": (
                f"{key} is exposed to every visitor's browser because of its public prefix, but it looks like a "
                "server-side secret. Anyone can read it from the page source and spend your quota. Move the call "
                "behind a small backend/serverless proxy that holds the key at runtime, and rotate this key."
            ),
        })
    return issues
