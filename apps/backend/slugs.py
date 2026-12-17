"""Slug validation, reserved names, 24-hour deletion cooldown, and live-URL env auto-setting."""

from __future__ import annotations

import re
import secrets
import time
from threading import RLock
from typing import Any
from urllib.parse import urlsplit

from config import settings

SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
_INTERNAL_SLUGS = frozenset({
    "internal",
    "localhost",
    "docker",
    "traefik",
    "postgres",
    "redis",
    "backend",
    "worker",
    "app-router",
    "docker-tester",
    "sandbox",
    "platform",
    "agentcloud-db",
})
_APP_ORIGIN_KEYS = frozenset({
    "AEGIS_APP_ORIGIN",
    "NEXTAUTH_URL",
    "PUBLIC_URL",
    "APP_URL",
    "NEXT_PUBLIC_APP_URL",
    "NEXT_PUBLIC_SITE_URL",
    "SITE_URL",
    "BASE_URL",
    "PUBLIC_BASE_URL",
    "APP_ORIGIN",
    "PUBLIC_ORIGIN",
})
_EXCLUDED_URL_PREFIXES = ("DATABASE_", "DB_", "POSTGRES_", "MYSQL_", "REDIS_", "MONGO_", "PAYPAL_", "STRIPE_", "GITHUB_", "OPENAI_", "GEMINI_", "SENTRY_", "WEBHOOK_")


def validate_custom_slug(slug: str) -> tuple[bool, str | None]:
    """Validate slug format, reserved list, punycode prefix, and internal names."""
    s = (slug or "").strip()
    if not s or len(s) > 63 or not SLUG_RE.match(s):
        return False, "Slug must be 1–63 chars of lowercase [a-z0-9-] and cannot start or end with '-'."
    if s.startswith("xn--"):
        return False, "Slug cannot start with 'xn--'."
    if s in settings.RESERVED_SLUGS:
        return False, f"Slug '{s}' is reserved."
    if s in _INTERNAL_SLUGS or s.endswith("-internal") or s.startswith("agentcloud-"):
        return False, f"Slug '{s}' conflicts with an internal platform name."
    return True, None


def generate_repo_slug(repository_name: str) -> str:
    """Generate a DNS-safe slug from repo name + random 6-char suffix (max 63 chars)."""
    base = re.sub(r"[^a-z0-9-]+", "-", (repository_name or "app").lower()).strip("-")[:56].strip("-") or "app"
    if base.startswith("xn--"):
        base = f"app-{base[4:]}"[:56].strip("-") or "app"
    suffix = secrets.token_hex(3)  # 6 lowercase hex chars
    candidate = f"{base}-{suffix}"[:63].strip("-")
    ok, _ = validate_custom_slug(candidate)
    if not ok:
        return f"app-{suffix}"
    return candidate


class SlugRegistry:
    """Tracks deleted slugs for 24-hour cooldown before re-use."""

    COOLDOWN_SECONDS = 24 * 3600

    def __init__(self) -> None:
        self._lock = RLock()
        self._cooldowns: dict[str, float] = {}
        self._redis = None
        self._redis_retry_after: float = 0.0

    def _get_redis(self):
        if self._redis is not None:
            return self._redis
        now = time.monotonic()
        if now < self._redis_retry_after:
            return None
        try:
            from env_validation import is_test_mode

            if is_test_mode():
                self._redis_retry_after = now + 30.0
                return None
            import redis
            from config import settings
            if not settings.REDIS_URL:
                self._redis_retry_after = now + 30.0
                return None
            client = redis.Redis.from_url(settings.REDIS_URL, decode_responses=True, socket_connect_timeout=1)
            client.ping()
            self._redis = client
        except Exception:
            self._redis = None
            self._redis_retry_after = now + 30.0
        return self._redis

    def mark_deleted(self, slug: str, cooldown_seconds: float | None = None) -> None:
        if not slug:
            return
        clean = slug.lower()
        ttl = self.COOLDOWN_SECONDS if cooldown_seconds is None else float(cooldown_seconds)
        with self._lock:
            self._cooldowns[clean] = time.time() + ttl
        r = self._get_redis()
        if r is not None and ttl > 0:
            try:
                r.setex(f"agentcloud:slug_cooldown:{clean}", max(1, int(ttl)), "1")
            except Exception:
                pass

    def cooldown_remaining(self, slug: str) -> int:
        s = (slug or "").strip().lower()
        with self._lock:
            until = self._cooldowns.get(s)
            if until is not None:
                rem = int(until - time.time())
                if rem > 0:
                    return rem
                self._cooldowns.pop(s, None)
        r = self._get_redis()
        if r is not None:
            try:
                ttl = int(r.ttl(f"agentcloud:slug_cooldown:{s}"))
                if ttl > 0:
                    return ttl
            except Exception:
                pass
        return 0

    def check_availability(self, slug: str, store: Any = None, *, exclude_deployment_id: str | None = None) -> tuple[bool, str | None]:
        s = (slug or "").strip().lower()
        ok, err = validate_custom_slug(s)
        if not ok:
            return False, err

        rem = self.cooldown_remaining(s)
        if rem > 0:
            hours = max(1, (rem + 3599) // 3600)
            return False, f"Slug '{s}' was recently deleted and is in a 24-hour cool-down (~{hours}h remaining)."

        if store is not None and hasattr(store, "db"):
            try:
                from db_models import DeploymentRow
                with store.db.session() as db_sess:
                    q = db_sess.query(DeploymentRow.id).filter(DeploymentRow.slug == s)
                    if exclude_deployment_id:
                        q = q.filter(DeploymentRow.id != exclude_deployment_id)
                    if q.first() is not None:
                        return False, f"Slug '{s}' is already in use by another deployment."
                return True, None
            except Exception:
                pass

        if store is not None and hasattr(store, "list_all"):
            for dep in store.list_all():
                if exclude_deployment_id and getattr(dep, "id", None) == exclude_deployment_id:
                    continue
                if (getattr(dep, "slug", "") or "").lower() == s:
                    return False, f"Slug '{s}' is already in use by another deployment."

        return True, None


slug_registry = SlugRegistry()


def _is_loopback_origin(val: str) -> bool:
    if not val:
        return True
    try:
        host = (urlsplit(val.strip()).hostname or "").lower()
        return host in {"localhost", "127.0.0.1", "0.0.0.0", "::1"}
    except Exception:
        return False


def _is_app_origin_key(key: str) -> bool:
    if key in _APP_ORIGIN_KEYS:
        return True
    if any(key.startswith(p) for p in _EXCLUDED_URL_PREFIXES):
        return False
    return key.endswith(("_APP_ORIGIN", "_APP_URL", "_PUBLIC_URL", "_SITE_URL"))


def apply_live_url_env_vars(
    env: dict[str, str],
    live_url: str,
    *,
    user_explicit_keys: set[str] | None = None,
    discovered_keys: list[str] | None = None,
) -> tuple[dict[str, str], list[str], list[str]]:
    """Auto-set app origin/URL env vars to ``live_url`` without overwriting explicit user values.

    Returns ``(updated_env, auto_set_keys, warnings)``.
    """
    out = dict(env or {})
    explicit = user_explicit_keys or set()
    auto_set: list[str] = []
    warnings: list[str] = []

    candidates = set(out.keys())
    for k in discovered_keys or []:
        candidates.add(k)

    for key in sorted(candidates):
        if not _is_app_origin_key(key):
            continue
        cur = (out.get(key) or "").strip()
        if key in explicit and cur and not _is_loopback_origin(cur):
            if cur.rstrip("/") != live_url.rstrip("/"):
                warnings.append(f"{key} is set to '{cur}', which differs from live URL '{live_url}'.")
            continue
        if not cur or _is_loopback_origin(cur):
            out[key] = live_url
            auto_set.append(key)
        elif cur.rstrip("/") != live_url.rstrip("/"):
            warnings.append(f"{key} is set to '{cur}', which differs from live URL '{live_url}'.")

    return out, auto_set, warnings
