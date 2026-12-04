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

