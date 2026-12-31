"""Redis pub/sub for deployment state changes (channel ``deployment_updates:{id}``)."""

from __future__ import annotations

import json
import logging
import threading
import time
from typing import Any

logger = logging.getLogger("agentcloud.backend.events")

_lock = threading.Lock()
_client = None
_disabled_until = 0.0
_BACKOFF_SECONDS = 30.0


def channel_for(deployment_id: str) -> str:
    return f"deployment_updates:{deployment_id}"


def _redis_client():
    global _client
    if _client is None:
        import redis
        from config import settings

        _client = redis.Redis.from_url(settings.REDIS_URL, socket_connect_timeout=0.5, socket_timeout=1.0)
    return _client


def publish_deployment_event(deployment_id: str, message: dict[str, Any]) -> None:
    """Best effort: a Redis outage must never fail a deployment transition."""
    global _disabled_until
    with _lock:
        if time.monotonic() < _disabled_until:
            return
    try:
        _redis_client().publish(channel_for(deployment_id), json.dumps(message, default=str))
    except Exception as exc:
        with _lock:
            _disabled_until = time.monotonic() + _BACKOFF_SECONDS
        logger.warning("Failed to publish state transition to Redis: %s", type(exc).__name__)
