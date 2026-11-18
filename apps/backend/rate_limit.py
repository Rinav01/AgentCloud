"""Fixed-window rate limits keyed by session owner, stored in Redis (in-memory fallback)."""

from __future__ import annotations

import threading
import time
from typing import Callable

from fastapi import Depends, HTTPException, Request

from config import settings
from session_auth import get_current_session
from stores import SessionRecord


class RateLimiter:
    def __init__(self, redis_url: str | None = None) -> None:
        self._redis = None
        self._redis_url = redis_url
        self._lock = threading.Lock()
        self._memory: dict[str, tuple[int, float]] = {}

    def _client(self):
        if self._redis is None and self._redis_url:
            import redis

            self._redis = redis.Redis.from_url(self._redis_url, socket_connect_timeout=0.5, socket_timeout=1.0)
        return self._redis

    def hit(self, key: str, limit: int, window_seconds: int) -> bool:
        """Count one request; False when the caller is over the limit."""
        bucket = f"ratelimit:{key}:{int(time.time() // window_seconds)}"
        try:
            client = self._client()
            if client is not None:
                pipe = client.pipeline()
                pipe.incr(bucket)
                pipe.expire(bucket, window_seconds)
                count, _ = pipe.execute()
                return int(count) <= limit
        except Exception:
            pass  # Redis down: degrade to per-process counting rather than failing open entirely
        with self._lock:
            now = time.time()
            count, expires = self._memory.get(bucket, (0, now + window_seconds))
            if expires < now:
                count = 0
            self._memory[bucket] = (count + 1, expires)
            return count + 1 <= limit

    def reset(self) -> None:
        with self._lock:
            self._memory.clear()


limiter = RateLimiter(settings.REDIS_URL)


def get_rate_limiter() -> RateLimiter:
    return limiter


def _enforce_rate_limit(rl: RateLimiter, bucket_key: str, limit: Callable[[], int], window_seconds: int) -> None:
    if not settings.rate_limiting_active:
        return
    limit_val = limit()
    if not rl.hit(bucket_key, limit_val, window_seconds):
        raise HTTPException(
            status_code=429,
            detail="Rate limit exceeded; try again later",
            headers={
                "Retry-After": str(window_seconds),
                "X-RateLimit-Limit": str(limit_val),
            },
        )


def rate_limited(name: str, limit: Callable[[], int], window_seconds: int = 3600):
    def dependency(
        session: SessionRecord = Depends(get_current_session),
        rl: RateLimiter = Depends(get_rate_limiter),
    ) -> None:
        _enforce_rate_limit(rl, f"{name}:{session.owner_key}", limit, window_seconds)

    return dependency


def rate_limited_ip(name: str, limit: Callable[[], int], window_seconds: int = 60):
    def dependency(
        request: Request,
        rl: RateLimiter = Depends(get_rate_limiter),
    ) -> None:
        forwarded = request.headers.get("X-Forwarded-For", "").split(",")[0].strip()
        client_ip = forwarded or (request.client.host if request.client else "unknown")
        _enforce_rate_limit(rl, f"{name}:ip:{client_ip}", limit, window_seconds)

    return dependency
