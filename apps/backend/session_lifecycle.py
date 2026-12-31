"""Single-active-session enforcement.

Sessions only decide who is signed in. Deployments, their pipelines and their databases belong to
the account, so nothing here may stop, clear or delete them.
"""

from __future__ import annotations

import logging
import time
import uuid
from datetime import datetime, timezone
from threading import RLock
from typing import Any

logger = logging.getLogger("agentcloud.backend.session_lifecycle")


class SessionLifecycleManager:
    """Tracks the single active session per owner and closes the prior one on switch."""

    def __init__(self) -> None:
        self._lock = RLock()
        # owner_key -> active sid
        self._active_sid_by_owner: dict[str, str] = {}
        # revoked/closed sid set (covers JWT sessions issued before a new session started)
        self._closed_sids: set[str] = set()
        # owner_key -> unix timestamp before which all issued JWTs are revoked
        self._revoked_before_by_owner: dict[str, float] = {}
        self._redis = None
        self._redis_retry_after: float = 0.0
        self._redis_warn_after: float = 0.0

    def _redis_failed(self, exc: Exception) -> None:
        """People stay signed in when only Redis is down, but sign-outs from before a restart are not
        seen until it is back. Say so in the log, at most every 30 seconds."""
        now = time.monotonic()
        if now >= self._redis_warn_after:
            self._redis_warn_after = now + 30.0
            logger.error("Redis is unavailable, sign-outs can't be fully checked: %s", type(exc).__name__)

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
        except Exception as exc:
            self._redis = None
            self._redis_retry_after = now + 30.0
            self._redis_failed(exc)
        return self._redis

    def _ttl_seconds(self) -> int:
        try:
            from config import settings
            return max(3600, int(settings.SESSION_TTL_HOURS) * 3600)
        except Exception:
            return 86400

    def _persist_closed_sid(self, sid: str) -> None:
        r = self._get_redis()
        if r is not None:
            try:
                r.setex(f"agentcloud:revoked_sid:{sid}", self._ttl_seconds(), "1")
            except Exception as exc:
                self._redis_failed(exc)

    def _is_sid_closed_in_redis(self, sid: str) -> bool:
        r = self._get_redis()
        if r is not None:
            try:
                return bool(r.exists(f"agentcloud:revoked_sid:{sid}"))
            except Exception as exc:
                self._redis_failed(exc)
        return False

    def revoke_all_for_owner(self, owner_key: str) -> None:
        """Invalidate all JWTs issued for owner_key at or before now."""
        now_ts = datetime.now(timezone.utc).timestamp()
        with self._lock:
            self._revoked_before_by_owner[owner_key] = now_ts
            prev_sid = self._active_sid_by_owner.pop(owner_key, None)
            if prev_sid:
                self._closed_sids.add(prev_sid)
                self._persist_closed_sid(prev_sid)
        r = self._get_redis()
        if r is not None:
            try:
                r.setex(f"agentcloud:revoked_before:{owner_key}", self._ttl_seconds(), str(now_ts))
                r.delete(f"agentcloud:active_sid:{owner_key}")
            except Exception as exc:
                self._redis_failed(exc)

    def is_token_valid_for_owner(self, owner_key: str, iat: Any) -> bool:
        """Return False if owner_key had all tokens revoked after this token's iat."""
        with self._lock:
            cutoff = self._revoked_before_by_owner.get(owner_key)
        if cutoff is None:
            r = self._get_redis()
            if r is not None:
                try:
                    raw = r.get(f"agentcloud:revoked_before:{owner_key}")
                    if raw is not None:
                        cutoff = float(raw)
                except Exception as exc:
                    self._redis_failed(exc)
        if cutoff is None:
            return True
        if iat is None:
            return False
        try:
            iat_ts = iat.timestamp() if isinstance(iat, datetime) else float(iat)
        except (TypeError, ValueError):
            return False
        return iat_ts > cutoff

    def register_new_session(
        self,
        owner_key: str,
        *,
        sid: str | None = None,
        session_store: Any = None,
    ) -> dict[str, Any]:
        """Make *sid* the owner's active session and close the one before it."""
        new_sid = sid or str(uuid.uuid4())

        with self._lock:
            prev_sid = self._active_sid_by_owner.get(owner_key)
            if prev_sid and prev_sid != new_sid:
                self._closed_sids.add(prev_sid)
                self._persist_closed_sid(prev_sid)
            self._active_sid_by_owner[owner_key] = new_sid

        r = self._get_redis()
        if r is not None:
            try:
                r.setex(f"agentcloud:active_sid:{owner_key}", self._ttl_seconds(), new_sid)
            except Exception as exc:
                self._redis_failed(exc)

        # Close persistent session rows in SqlSessionStore / InMemorySessionStore
        if session_store is not None and hasattr(session_store, "close_for_owner"):
            try:
                session_store.close_for_owner(owner_key, keep_sid=new_sid)
            except Exception as exc:
                logger.warning("Failed to close prior sessions for %s: %s", owner_key, exc)

        return {
            "session_id": new_sid,
            "owner_key": owner_key,
            "closed_previous_sid": prev_sid if prev_sid != new_sid else None,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }

    def is_sid_active(self, owner_key: str, sid: str | None) -> bool:
        if not sid:
            return True
        with self._lock:
            if sid in self._closed_sids:
                return False
            active = self._active_sid_by_owner.get(owner_key)
            if active is not None and active != sid:
                return False
        if self._is_sid_closed_in_redis(sid):
            with self._lock:
                self._closed_sids.add(sid)
            return False
        r = self._get_redis()
        if r is not None:
            try:
                redis_active = r.get(f"agentcloud:active_sid:{owner_key}")
                if redis_active and redis_active != sid:
                    return False
            except Exception as exc:
                self._redis_failed(exc)
        return True

    def close_sid(self, sid: str, owner_key: str | None = None) -> None:
        with self._lock:
            self._closed_sids.add(sid)
            self._persist_closed_sid(sid)
            if owner_key and self._active_sid_by_owner.get(owner_key) == sid:
                self._active_sid_by_owner.pop(owner_key, None)


# The module can be imported as both ``session_lifecycle`` and ``apps.backend.session_lifecycle``
# (PYTHONPATH exposes both). Share one manager so every importer sees the same session state;
# otherwise login registers a session in one copy and ``/api/auth/me`` rejects it from the other.
import sys as _sys

_peer_name = "apps.backend.session_lifecycle" if __name__ == "session_lifecycle" else "session_lifecycle"
_peer = _sys.modules.get(_peer_name)
session_lifecycle = getattr(_peer, "session_lifecycle", None) or SessionLifecycleManager()



def token_is_active(owner_key: str, sid: str | None, iat: object = None, *, check_iat: bool = True) -> bool:
    """False when this session was signed out or replaced. Answers 503 if that can't be determined."""
    from fastapi import HTTPException

    try:
        return session_lifecycle.is_sid_active(owner_key, sid) and (
            not check_iat or session_lifecycle.is_token_valid_for_owner(owner_key, iat)
        )
    except Exception as exc:
        logger.exception("session check failed")
        raise HTTPException(status_code=503, detail="Couldn't check your session. Please try again.") from exc
