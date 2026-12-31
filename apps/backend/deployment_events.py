"""deployment_events.py
-----------------------
Event broker supporting real-time SSE streaming across both single-process (in-memory)
and multi-worker/Celery deployments (via Redis pub/sub).
"""

from __future__ import annotations

import asyncio
from collections import defaultdict, deque
from datetime import datetime, timezone
import json
import logging
import os
import sys
import threading
import time
from typing import Any, AsyncGenerator, Dict, Set
import uuid

logger = logging.getLogger("agentcloud.backend.deployment_events")

MAX_LOG_HISTORY_PER_DEPLOYMENT = 2500
MAX_LOG_LINE_CHARS = 4000
_SEEN_EVENT_IDS_MAX = 512


def _scrub_text(text: str) -> str:
    try:
        from guardrails.secret_redactor import scrub_secrets
        return scrub_secrets(text)
    except Exception:
        return text


def _scrub_payload(value: Any) -> Any:
    if isinstance(value, str):
        return _scrub_text(value)
    if isinstance(value, dict):
        return {k: _scrub_payload(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_scrub_payload(v) for v in value]
    return value


def _normalize_level(level: str | None) -> str:
    lvl = str(level or "INFO").strip().upper()
    if lvl in {"WARNING", "WARN"}:
        return "WARN"
    if lvl in {"ERROR", "CRITICAL", "FATAL", "ERR"}:
        return "ERROR"
    return "INFO"


class DeploymentEventBroker:
    """Manages subscribers, dispatches events, and retains recent per-deployment logs."""

    def __init__(self) -> None:
        self._subscribers: Dict[str, Set[asyncio.Queue]] = {}
        self._lock = asyncio.Lock()
        self._history_lock = threading.RLock()
        self._log_history: Dict[str, deque[dict[str, Any]]] = defaultdict(
            lambda: deque(maxlen=MAX_LOG_HISTORY_PER_DEPLOYMENT)
        )
        self._loop: asyncio.AbstractEventLoop | None = None
        self._redis_pub = None
        self._redis_retry_after: float = 0.0

    def _capture_loop(self) -> None:
        try:
            self._loop = asyncio.get_running_loop()
        except RuntimeError:
            pass

    @staticmethod
    def _in_pytest() -> bool:
        from env_validation import is_test_mode

        return is_test_mode()

    def _get_sync_redis(self):
        if self._in_pytest():
            return None
        now = time.monotonic()
        if self._redis_pub is not None:
            return self._redis_pub
        if now < self._redis_retry_after:
            return None
        try:
            import redis
            from config import settings
            if not settings.REDIS_URL:
                self._redis_retry_after = now + 30.0
                return None
            client = redis.Redis.from_url(
                settings.REDIS_URL,
                decode_responses=True,
                socket_connect_timeout=1,
                socket_timeout=1,
            )
            client.ping()
            self._redis_pub = client
            return self._redis_pub
        except Exception:
            self._redis_pub = None
            self._redis_retry_after = now + 30.0
            return None

    def _publish_redis_sync(self, deployment_id: str, event_obj: dict[str, Any]) -> None:
        client = self._get_sync_redis()
        if client is None:
            return
        try:
            client.publish(f"deployment_updates:{deployment_id}", json.dumps(event_obj))
        except Exception:
            self._redis_pub = None
            self._redis_retry_after = time.monotonic() + 30.0

    def _dispatch_to_queues_sync(self, deployment_id: str, event_obj: dict[str, Any]) -> None:
        with self._history_lock:
            queues = list(self._subscribers.get(deployment_id, []))
        for q in queues:
            try:
                q.put_nowait(event_obj)
            except Exception:
                pass

    def _append_log_entries(self, deployment_id: str, message: str, level: str = "INFO") -> list[dict[str, Any]]:
        if not deployment_id or message is None:
            return []
        text = _scrub_text(str(message).replace("\x00", ""))
        raw_lines = text.splitlines()
        if not raw_lines:
            return []

        norm_level = _normalize_level(level)
        now = datetime.now(timezone.utc)
        iso_ts = now.isoformat()
        display_ts = now.strftime("%H:%M:%S.") + f"{now.microsecond // 1000:03d}"

        events: list[dict[str, Any]] = []
        with self._history_lock:
            buf = self._log_history[deployment_id]
            for raw_line in raw_lines:
                line = raw_line.rstrip()
                if not line.strip():
                    continue
                if len(line) > MAX_LOG_LINE_CHARS:
                    line = line[:MAX_LOG_LINE_CHARS] + " ...[truncated]"
                entry = {
                    "timestamp": iso_ts,
                    "display_time": display_ts,
                    "level": norm_level,
                    "message": line,
                }
                buf.append(entry)
                events.append(
                    {
                        "event_id": uuid.uuid4().hex,
                        "deployment_id": deployment_id,
                        "event": "LOG",
                        "data": {
                            "level": norm_level,
                            "message": line,
                            "timestamp": display_ts,
                        },
                        "is_final": False,
                    }
                )
        return events

    def record_log(self, deployment_id: str, message: str, level: str = "INFO") -> None:
        """Thread-safe log recorder usable from both sync worker threads and async tasks."""
        events = self._append_log_entries(deployment_id, message, level=level)
        if not events:
            return

        loop = self._loop
        try:
            running = asyncio.get_running_loop()
            if loop is None:
                self._loop = running
                loop = running
        except RuntimeError:
            running = None

        if running is not None and running is loop:
            for ev in events:
                self._dispatch_to_queues_sync(deployment_id, ev)
        elif loop is not None and not loop.is_closed():
            for ev in events:
                try:
                    loop.call_soon_threadsafe(self._dispatch_to_queues_sync, deployment_id, ev)
                except RuntimeError:
                    pass

        for ev in events:
            self._publish_redis_sync(deployment_id, ev)

    def get_logs(self, deployment_id: str, tail: int = 500) -> list[dict[str, Any]]:
        """Return up to the most recent `tail` log entries for a deployment."""
        with self._history_lock:
            buf = self._log_history.get(deployment_id)
            if not buf:
                return []
            items = list(buf)
        if tail > 0:
            items = items[-tail:]
        return items

    def get_logs_text(self, deployment_id: str, tail: int = 500) -> str:
        """Return formatted plain-text logs suitable for terminal rendering or download."""
        entries = self.get_logs(deployment_id, tail=tail)
        return "\n".join(
            f"{entry.get('display_time', '')} {entry.get('message', '')}".strip()
            for entry in entries
            if entry.get("message")
        )

    def clear_logs(self, deployment_id: str) -> None:
        with self._history_lock:
            self._log_history.pop(deployment_id, None)

    async def subscribe(
        self,
        deployment_id: str,
        *,
        replay_logs: bool = False,
        tail: int = 500,
        redis_client: Any = None,
    ) -> AsyncGenerator[dict, None]:
        self._capture_loop()
        queue: asyncio.Queue = asyncio.Queue()
        async with self._lock:
            with self._history_lock:
                replay_entries = self.get_logs(deployment_id, tail=tail) if replay_logs else []
                if deployment_id not in self._subscribers:
                    self._subscribers[deployment_id] = set()
                self._subscribers[deployment_id].add(queue)

        for entry in replay_entries:
            yield {
                "event_id": uuid.uuid4().hex,
                "deployment_id": deployment_id,
                "event": "LOG",
                "data": {
                    "level": entry["level"],
                    "message": entry["message"],
                    "timestamp": entry["display_time"],
                },
                "is_final": False,
            }

        seen_ids: deque[str] = deque(maxlen=_SEEN_EVENT_IDS_MAX)
        seen_set: set[str] = set()
        redis_task: asyncio.Task | None = None
        async_redis_client = redis_client
        owns_async_redis = False

        if async_redis_client is None and not self._in_pytest():
            try:
                import redis.asyncio as aioredis
                from config import settings
                if settings.REDIS_URL:
                    async_redis_client = aioredis.from_url(
                        settings.REDIS_URL,
                        decode_responses=True,
                        socket_connect_timeout=1,
                    )
                    owns_async_redis = True
            except Exception:
                async_redis_client = None

        async def _pump_redis() -> None:
            pubsub = async_redis_client.pubsub()
            channel = f"deployment_updates:{deployment_id}"
            await pubsub.subscribe(channel)
            try:
                async for raw_msg in pubsub.listen():
                    if not isinstance(raw_msg, dict) or raw_msg.get("type") != "message":
                        continue
                    data_str = raw_msg.get("data")
                    if not isinstance(data_str, str):
                        continue
                    try:
                        parsed = json.loads(data_str)
                    except json.JSONDecodeError:
                        continue
                    if isinstance(parsed, dict):
                        await queue.put(parsed)
            finally:
                try:
                    await pubsub.unsubscribe(channel)
                    await pubsub.close()
                except Exception:
                    pass

        if async_redis_client is not None:
            redis_task = asyncio.create_task(_pump_redis())

        try:
            while True:
                data = await queue.get()
                ev_id = data.get("event_id") if isinstance(data, dict) else None
                if isinstance(ev_id, str) and ev_id:
                    if ev_id in seen_set:
                        continue
                    if len(seen_ids) == seen_ids.maxlen:
                        evicted = seen_ids.popleft()
                        seen_set.discard(evicted)
                    seen_ids.append(ev_id)
                    seen_set.add(ev_id)

                yield data
                if isinstance(data, dict) and data.get("is_final", False):
                    break
        finally:
            if redis_task is not None:
                redis_task.cancel()
                await asyncio.gather(redis_task, return_exceptions=True)
            if owns_async_redis and async_redis_client is not None:
                try:
                    await async_redis_client.aclose()
                except Exception:
                    pass
            async with self._lock:
                with self._history_lock:
                    if deployment_id in self._subscribers:
                        self._subscribers[deployment_id].discard(queue)
                        if not self._subscribers[deployment_id]:
                            del self._subscribers[deployment_id]

    async def publish(self, deployment_id: str, event_type: str, payload: dict) -> None:
        self._capture_loop()
        if event_type == "LOG":
            events = self._append_log_entries(
                deployment_id,
                str(payload.get("message") or ""),
                level=str(payload.get("level") or "INFO"),
            )
            async with self._lock:
                with self._history_lock:
                    queues = list(self._subscribers.get(deployment_id, []))
            for ev in events:
                for q in queues:
                    await q.put(ev)
                self._publish_redis_sync(deployment_id, ev)
            return

        payload = _scrub_payload(payload) if isinstance(payload, dict) else payload
        is_final = bool(payload.get("is_final")) or payload.get("state") in {
            "RUNNING",
            "LIVE",
            "FAILED",
            "CANCELLED",
            "ERROR",
        }
        message = {
            "event_id": uuid.uuid4().hex,
            "deployment_id": deployment_id,
            "event": event_type,
            "data": payload,
            "is_final": is_final,
        }
        async with self._lock:
            with self._history_lock:
                queues = list(self._subscribers.get(deployment_id, []))

        for q in queues:
            await q.put(message)

        self._publish_redis_sync(deployment_id, message)

    async def close_deployment(self, deployment_id: str, reason: str = "Session closed") -> None:
        self.record_log(deployment_id, f"[SESSION] {reason}", level="WARN")
        await self.publish(
            deployment_id,
            "SESSION_CLOSED",
            {"state": "CANCELLED", "reason": reason, "is_final": True},
        )


event_broker = DeploymentEventBroker()
