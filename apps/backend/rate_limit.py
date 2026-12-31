"""Fixed-window rate limits keyed by session owner, client IP, or email, stored in Redis (bounded in-memory fallback)."""

from __future__ import annotations

import hashlib
import ipaddress
import os
import threading
import time
from typing import Callable

from fastapi import Depends, HTTPException, Request

from config import settings
from session_auth import get_current_session
from stores import SessionRecord

MAX_MEMORY_BUCKETS = 10_000
# This machine and Docker's own networks. Not 10.x: that is the campus network, where anyone could
# send a made-up X-Forwarded-For.
_DEFAULT_TRUSTED_PROXY_NETS = (
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
)


def _trusted_proxy_networks() -> tuple[ipaddress._BaseNetwork, ...]:
    raw = (os.getenv("TRUSTED_PROXY_CIDRS") or "").strip()
    if not raw:
        return _DEFAULT_TRUSTED_PROXY_NETS
    nets = []
    for part in raw.split(","):
        part = part.strip()
        if not part:
            continue
        try:
            nets.append(ipaddress.ip_network(part, strict=False))
        except ValueError:
            continue
    return tuple(nets) or _DEFAULT_TRUSTED_PROXY_NETS


def _is_trusted_proxy(ip_str: str) -> bool:
    try:
        addr = ipaddress.ip_address(ip_str.strip())
    except ValueError:
        return False
    return any(addr in net for net in _trusted_proxy_networks())


def extract_client_ip(request: Request) -> str:
    """Return the real client IP without trusting spoofable leftmost X-Forwarded-For entries."""
    peer_ip = (request.client.host if request.client and request.client.host else "").strip()
    if not peer_ip:
        return "unknown"
    if not _is_trusted_proxy(peer_ip):
        return peer_ip

    xff = request.headers.get("X-Forwarded-For", "")
    if xff:
        hops = [h.strip() for h in xff.split(",") if h.strip()]
        # Walk from rightmost (proxy-appended) to leftmost; stop at first non-trusted-proxy IP
        for hop in reversed(hops):
            try:
                ipaddress.ip_address(hop)
            except ValueError:
                continue
            if not _is_trusted_proxy(hop):
                return hop
        if hops:
            return hops[-1]
    return peer_ip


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
            if len(self._memory) >= MAX_MEMORY_BUCKETS:
                expired = [k for k, (_, exp) in self._memory.items() if exp < now]
                for k in expired:
                    self._memory.pop(k, None)
                if len(self._memory) >= MAX_MEMORY_BUCKETS:
                    # Drop oldest quarter to bound memory deterministically
                    for k in list(self._memory.keys())[: MAX_MEMORY_BUCKETS // 4]:
                        self._memory.pop(k, None)
            count, expires = self._memory.get(bucket, (0, now + window_seconds))
            if expires < now:
                count = 0
                expires = now + window_seconds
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


def enforce_email_rate_limit(
    email: str,
    name: str = "auth_email",
    limit: Callable[[], int] | None = None,
    window_seconds: int = 300,
) -> None:
    """Throttle auth attempts per normalized email address (hashed key)."""
    norm = (email or "").strip().lower()
    if not norm:
        return
    email_hash = hashlib.sha256(norm.encode("utf-8")).hexdigest()[:24]
    _enforce_rate_limit(
        get_rate_limiter(),
        f"{name}:{email_hash}",
        limit or (lambda: settings.RATE_LIMIT_AUTH_PER_MINUTE),
        window_seconds,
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
        client_ip = extract_client_ip(request)
        _enforce_rate_limit(rl, f"{name}:ip:{client_ip}", limit, window_seconds)

    return dependency
