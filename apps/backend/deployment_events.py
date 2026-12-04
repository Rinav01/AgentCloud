"""deployment_events.py
-----------------------
Lightweight event broker supporting pub/sub for real-time frontend streaming (SSE / WebSocket).
Works in-memory with optional Redis pub/sub support.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import AsyncGenerator, Dict, Set

logger = logging.getLogger("agentcloud.backend.deployment_events")


class DeploymentEventBroker:
    """Manages subscribers and dispatches events for active deployments."""

    def __init__(self) -> None:
        # deployment_id -> set of asyncio.Queue
        self._subscribers: Dict[str, Set[asyncio.Queue]] = {}
        self._lock = asyncio.Lock()

    async def subscribe(self, deployment_id: str) -> AsyncGenerator[dict, None]:
        queue: asyncio.Queue = asyncio.Queue()
        async with self._lock:
            if deployment_id not in self._subscribers:
                self._subscribers[deployment_id] = set()
            self._subscribers[deployment_id].add(queue)

        try:
            while True:
                data = await queue.get()
                yield data
                if data.get("is_final", False):
                    break
        finally:
            async with self._lock:
                if deployment_id in self._subscribers:
                    self._subscribers[deployment_id].discard(queue)
                    if not self._subscribers[deployment_id]:
                        del self._subscribers[deployment_id]

    async def publish(self, deployment_id: str, event_type: str, payload: dict) -> None:
        is_final = bool(payload.get("is_final")) or payload.get("state") in {
            "RUNNING",
            "LIVE",
            "FAILED",
            "CANCELLED",
            "ERROR",
        }
        message = {
            "deployment_id": deployment_id,
            "event": event_type,
            "data": payload,
            "is_final": is_final,
        }
        async with self._lock:
            queues = list(self._subscribers.get(deployment_id, []))

        for q in queues:
            await q.put(message)

        # Also publish to Redis if available
        try:
            import redis
            from config import settings
            r = redis.Redis.from_url(settings.REDIS_URL)
            r.publish(f"deployment_updates:{deployment_id}", json.dumps(message))
        except Exception:
            pass

    async def close_deployment(self, deployment_id: str, reason: str = "Session closed") -> None:
        await self.publish(
            deployment_id,
            "SESSION_CLOSED",
            {"state": "CANCELLED", "reason": reason, "is_final": True},
        )


event_broker = DeploymentEventBroker()
