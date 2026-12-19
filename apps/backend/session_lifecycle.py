"""Single-active-session enforcement and previous-session cancellation/cleanup."""

from __future__ import annotations

import asyncio
import logging
import time
import uuid
from datetime import datetime, timezone
from threading import RLock
from typing import Any

logger = logging.getLogger("agentcloud.backend.session_lifecycle")


class SessionLifecycleManager:
    """Tracks the single active session per owner and cancels/cleans prior sessions on switch."""

    def __init__(self) -> None:
        self._lock = RLock()
        # owner_key -> active sid
        self._active_sid_by_owner: dict[str, str] = {}
        # sid -> set[deployment_id] started within that session
        self._session_deployments: dict[str, set[str]] = {}
        # owner_key -> asyncio.Task set for in-flight background pipeline runs
        self._active_tasks_by_owner: dict[str, set[asyncio.Task[Any]]] = {}
        # revoked/closed sid set (covers JWT sessions issued before a new session started)
        self._closed_sids: set[str] = set()
        # owner_key -> unix timestamp before which all issued JWTs are revoked
        self._revoked_before_by_owner: dict[str, float] = {}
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
            except Exception:
                pass

    def _is_sid_closed_in_redis(self, sid: str) -> bool:
        r = self._get_redis()
        if r is not None:
            try:
                return bool(r.exists(f"agentcloud:revoked_sid:{sid}"))
            except Exception:
                pass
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
            except Exception:
                pass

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
                except Exception:
                    cutoff = None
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
        deployment_store: Any = None,
        sql_store: Any = None,
        event_broker: Any = None,
    ) -> dict[str, Any]:
        """Mark prior active sessions for *owner_key* CLOSED, cancel active jobs/streams, and purge transient history."""
        new_sid = sid or str(uuid.uuid4())
        cancelled_tasks = 0
        closed_deployments: list[str] = []

        with self._lock:
            prev_sid = self._active_sid_by_owner.get(owner_key)
            if prev_sid and prev_sid != new_sid:
                self._closed_sids.add(prev_sid)
                self._persist_closed_sid(prev_sid)
                closed_deployments = sorted(self._session_deployments.pop(prev_sid, set()))

            tasks = list(self._active_tasks_by_owner.pop(owner_key, set()))
            self._active_sid_by_owner[owner_key] = new_sid
            self._session_deployments.setdefault(new_sid, set())

        r = self._get_redis()
        if r is not None:
            try:
                r.setex(f"agentcloud:active_sid:{owner_key}", self._ttl_seconds(), new_sid)
            except Exception:
                pass

        # Cancel active asyncio background tasks belonging to previous session
        for task in tasks:
            if not task.done():
                task.cancel()
                cancelled_tasks += 1

        # Close persistent session rows in SqlSessionStore / InMemorySessionStore
        if session_store is not None and hasattr(session_store, "close_for_owner"):
            try:
                session_store.close_for_owner(owner_key, keep_sid=new_sid)
            except Exception as exc:
                logger.warning("Failed to close prior sessions for %s: %s", owner_key, exc)

        # Cancel in-flight deployments and clear transient event/job history for prior session
        in_flight = {"QUEUED", "REPOSITORIES_UPLOADED", "CLONING", "INSTALLING", "SCANNING", "CONFIGURATION_READY", "REMEDIATING", "BUILDING", "TESTING", "DEPLOYING", "HEALTH_CHECKING"}
        if sql_store is not None:
            try:
                for dep in sql_store.list_for_owner(owner_key):
                    dep_state = str(getattr(dep.state, "value", dep.state))
                    if dep.id in closed_deployments or dep_state in in_flight:
                        if dep_state in in_flight and hasattr(sql_store, "transition"):
                            try:
                                from deployment import DeploymentState
                                sql_store.transition(dep.id, DeploymentState.ERROR, error="Previous session closed")
                            except Exception:
                                pass
                        closed_deployments.append(dep.id)
            except Exception:
                pass

        if deployment_store is not None:
            try:
                records = deployment_store.list_for_owner(owner_key)
                for rec in records:
                    cur = str(getattr(rec.state, "value", rec.state))
                    if cur in in_flight or rec.id in closed_deployments:
                        # Delete transient logs/events for the previous session while preserving deployment record
                        if hasattr(rec, "events") and isinstance(rec.events, list):
                            rec.events.clear()
                        if hasattr(deployment_store, "clear_transient_history"):
                            deployment_store.clear_transient_history(rec.id)
                        if cur in in_flight and hasattr(deployment_store, "update_fields"):
                            deployment_store.update_fields(
                                rec.id,
                                state="CANCELLED",
                                error="Cancelled when new session started",
                            )
            except Exception as exc:
                logger.warning("Failed clearing durable transient history for %s: %s", owner_key, exc)

        # Notify/close open SSE subscribers for affected deployments
        if event_broker is not None:
            for dep_id in set(closed_deployments):
                try:
                    loop = asyncio.get_running_loop()
                    loop.create_task(
                        event_broker.publish(
                            dep_id,
                            "SESSION_CLOSED",
                            {"state": "CANCELLED", "reason": "Session replaced by a newer active session", "is_final": True},
                        )
                    )
                except RuntimeError:
                    pass

        # Best-effort cleanup of per-deployment provisioned Postgres containers for closed sessions
        if closed_deployments:
            try:
                from config import settings
                if settings.DOCKER_TESTER_URL:
                    from docker_tester_client import DockerTesterClient
                    dt_client = DockerTesterClient(settings.DOCKER_TESTER_URL, settings.DOCKER_TESTER_TOKEN)
                    for closed_id in set(closed_deployments):
                        try:
                            dt_client.cleanup_database(closed_id)
                        except Exception:
                            pass
            except Exception:
                pass

        return {
            "session_id": new_sid,
            "owner_key": owner_key,
            "closed_previous_sid": prev_sid if prev_sid != new_sid else None,
            "cancelled_tasks": cancelled_tasks,
            "closed_deployments": sorted(set(closed_deployments)),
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
            except Exception:
                pass
        return True

    def track_deployment(self, owner_key: str, deployment_id: str) -> None:
        with self._lock:
            sid = self._active_sid_by_owner.get(owner_key)
            if sid:
                self._session_deployments.setdefault(sid, set()).add(deployment_id)

    def track_task(self, owner_key: str, task: asyncio.Task[Any]) -> None:
        with self._lock:
            bucket = self._active_tasks_by_owner.setdefault(owner_key, set())
            bucket.add(task)

        def _cleanup(done_task: asyncio.Task[Any]) -> None:
            with self._lock:
                self._active_tasks_by_owner.get(owner_key, set()).discard(done_task)

        task.add_done_callback(_cleanup)

    def close_sid(self, sid: str, owner_key: str | None = None) -> None:
        closed_deployments: list[str] = []
        with self._lock:
            self._closed_sids.add(sid)
            self._persist_closed_sid(sid)
            closed_deployments = sorted(self._session_deployments.pop(sid, set()))
            if owner_key and self._active_sid_by_owner.get(owner_key) == sid:
                self._active_sid_by_owner.pop(owner_key, None)
        if closed_deployments:
            try:
                from config import settings
                if settings.DOCKER_TESTER_URL:
                    from docker_tester_client import DockerTesterClient
                    dt_client = DockerTesterClient(settings.DOCKER_TESTER_URL, settings.DOCKER_TESTER_TOKEN)
                    for closed_id in closed_deployments:
                        try:
                            dt_client.cleanup_database(closed_id)
                        except Exception:
                            pass
            except Exception:
                pass


# The module can be imported as both ``session_lifecycle`` and ``apps.backend.session_lifecycle``
# (PYTHONPATH exposes both). Share one manager so every importer sees the same session state;
# otherwise login registers a session in one copy and ``/api/auth/me`` rejects it from the other.
import sys as _sys

_peer_name = "apps.backend.session_lifecycle" if __name__ == "session_lifecycle" else "session_lifecycle"
_peer = _sys.modules.get(_peer_name)
session_lifecycle = getattr(_peer, "session_lifecycle", None) or SessionLifecycleManager()

