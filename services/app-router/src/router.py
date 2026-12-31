"""Dedicated HTTP/WebSocket/SSE reverse proxy for AgentCloud deployed apps.

Listens on ``127.0.0.1:8081`` (or ``APPS_ROUTER_BIND``) for public wildcard traffic
forwarded by ``cloudflared``, and exposes an internal-only control API on port ``8082``.
Never modifies user app response bodies and never injects scripts.
"""

from __future__ import annotations

import asyncio
import hmac
import html
import ipaddress
import json
import logging
import re
import sys
import time
import uuid
from collections import defaultdict, deque
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import aiohttp
from aiohttp import web

from settings import RouterSettings

logger = logging.getLogger("agentcloud.app_router")

_SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
_UPSTREAM_HOST_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$")
_COOKIE_DOMAIN_RE = re.compile(r";\s*Domain=[^;]*", re.IGNORECASE)
_HOP_BY_HOP_REQ = frozenset({
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
    "content-length",
})
_HOP_BY_HOP_RESP = frozenset({
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
    "content-length",
})


def _utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


_ROUTE_TABLE = Path("/proc/net/route")
_GATEWAY_CACHE_SECONDS = 10.0
_gateway_cache: tuple[float, str | None] = (0.0, None)


def _docker_gateway() -> str | None:
    """This container's default gateway. Requests through the published port, so from cloudflared
    on the host, arrive from this address; other containers connect with their own."""
    global _gateway_cache
    expires, gateway = _gateway_cache
    if time.monotonic() < expires:
        return gateway
    gateway = None
    try:
        for line in _ROUTE_TABLE.read_text(encoding="ascii").splitlines()[1:]:
            fields = line.split()
            if len(fields) > 7 and fields[1] == "00000000" and fields[7] == "00000000":
                raw = bytes.fromhex(fields[2])
                gateway = str(ipaddress.IPv4Address(raw[::-1] if sys.byteorder == "little" else raw))
                break
    except (OSError, ValueError):
        gateway = None
    _gateway_cache = (time.monotonic() + _GATEWAY_CACHE_SECONDS, gateway)
    return gateway


def _is_loopback_or_tunnel(peer_ip: str | None) -> bool:
    """True when the request came through the local Cloudflare tunnel, so CF-Connecting-IP is real."""
    if not peer_ip:
        return False
    try:
        addr = ipaddress.ip_address(peer_ip.split("%")[0])
    except ValueError:
        return False
    return addr.is_loopback or str(addr) == _docker_gateway()


def validate_upstream_host(upstream_host: str) -> str:
    """Validate upstream_host to allow only container DNS names or loopback/RFC1918 private IPs."""
    host = (upstream_host or "").strip()
    if not host or any(ch in host for ch in ":/\\@? #\r\n\t"):
        raise ValueError("Invalid upstream_host")
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_link_local or ip.is_multicast or ip.is_unspecified:
            raise ValueError("Disallowed upstream_host IP range")
        if not (ip.is_loopback or ip.is_private):
            raise ValueError("Public upstream_host IP is not allowed")
        return host
    except ValueError as exc:
        if "not allowed" in str(exc) or "Disallowed" in str(exc):
            raise
    if not _UPSTREAM_HOST_RE.match(host) or ".." in host:
        raise ValueError("Invalid upstream_host")
    return host


def strip_set_cookie_domain(cookie_val: str) -> str:
    """Remove Domain= attribute from Set-Cookie so cookies are strictly host-only."""
    return _COOKIE_DOMAIN_RE.sub("", cookie_val)


def extract_slug_from_host(host_header: str, apps_domain: str, control_plane_host: str) -> str | None:
    """Extract single-level subdomain slug from Host header; return None if invalid or control-plane."""
    host = (host_header or "").split(":")[0].strip().lower().rstrip(".")
    if not host or host == control_plane_host:
        return None
    suffix = f".{apps_domain}"
    if not host.endswith(suffix):
        return None
    sub = host[: -len(suffix)]
    # Single-level subdomain only (no dots)
    if not sub or "." in sub or not _SLUG_RE.match(sub):
        return None
    return sub


def render_error_page(
    *,
    status: int,
    title: str,
    message: str,
    request_id: str,
    control_plane_host: str,
) -> str:
    cp_url = f"https://{html.escape(control_plane_host)}"
    abuse_url = f"{cp_url}/report-abuse?request_id={html.escape(request_id)}"
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>{status} — {html.escape(title)} | AgentCloud</title>
  <style>
    body {{ margin:0; font-family: system-ui, -apple-system, sans-serif; background:#090b10; color:#e5e7eb; display:flex; align-items:center; justify-content:center; min-height:100vh; }}
    .card {{ max-width:520px; padding:32px; border:1px solid #1f2937; border-radius:12px; background:#11141d; box-shadow:0 12px 40px rgba(0,0,0,.4); }}
    .code {{ font-family: ui-monospace, monospace; font-size:13px; color:#60a5fa; letter-spacing:.08em; text-transform:uppercase; }}
    h1 {{ margin:8px 0 12px; font-size:22px; color:#f9fafb; }}
    p {{ margin:0 0 20px; line-height:1.5; color:#9ca3af; font-size:14px; }}
    .actions {{ display:flex; gap:12px; flex-wrap:wrap; align-items:center; }}
    a.btn {{ display:inline-block; padding:9px 16px; border-radius:8px; background:#2563eb; color:#fff; text-decoration:none; font-size:13px; font-weight:600; }}
    a.link {{ color:#9ca3af; font-size:12px; text-decoration:underline; }}
    .rid {{ margin-top:20px; padding-top:14px; border-top:1px solid #1f2937; font-family:ui-monospace, monospace; font-size:12px; color:#6b7280; }}
  </style>
</head>
<body>
  <main class="card">
    <div class="code">HTTP {status} · AgentCloud Router</div>
    <h1>{html.escape(title, quote=False)}</h1>
    <p>{html.escape(message, quote=False)}</p>
    <div class="actions">
      <a class="btn" href="{cp_url}">Go to AgentCloud Control Panel</a>
      <a class="link" href="{abuse_url}">Report abuse</a>
    </div>
    <div class="rid">Request ID: {html.escape(request_id)}</div>
  </main>
</body>
</html>"""


@dataclass
class RouteEntry:
    slug: str
    upstream_host: str
    port: int
    network: str = ""
    suspended: bool = False
    last_health_status: str = "unknown"
    last_health_at: str | None = None
    last_request_at: str | None = None
    group: str = ""  # deployment id: a frontend and its backend sleep and wake together
    sleep_when_idle: bool = False
    sleeping: bool = False
    updated_at: str = field(default_factory=_utc_iso)


class RouteTable:
    """In-memory route table with audit log, rate-limit tracking, and concurrency counters."""

    def __init__(self, state_path: str = "") -> None:
        self._last_active: dict[str, float] = {}
        self._wake_locks: dict[str, asyncio.Lock] = {}
        self._routes: dict[str, RouteEntry] = {}
        self._audit: deque[dict[str, Any]] = deque(maxlen=500)
        self._ip_hits: dict[str, deque[float]] = defaultdict(deque)
        self._app_hits: dict[str, deque[float]] = defaultdict(deque)
        self._active_conns: dict[str, int] = defaultdict(int)
        self._state_path: Path | None = Path(state_path) if state_path else None
        self._suspended_slugs: set[str] = set()
        self._load_state()

    def _load_state(self) -> None:
        if not self._state_path or not self._state_path.exists():
            return
        try:
            data = json.loads(self._state_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                self._suspended_slugs = {
                    str(s).strip().lower()
                    for s in (data.get("suspended_slugs") or [])
                    if isinstance(s, str) and s.strip()
                }
        except Exception as exc:
            logger.warning("Failed to load app-router state from %s: %s", self._state_path, exc)

    def _save_state(self) -> None:
        if not self._state_path:
            return
        try:
            self._state_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self._state_path.with_suffix(".tmp")
            tmp.write_text(
                json.dumps({"suspended_slugs": sorted(self._suspended_slugs)}, indent=2),
                encoding="utf-8",
            )
            tmp.replace(self._state_path)
        except Exception as exc:
            logger.warning("Failed to persist app-router state to %s: %s", self._state_path, exc)

    def upsert(
        self,
        slug: str,
        upstream_host: str,
        port: int,
        *,
        network: str = "",
        suspended: bool = False,
        group: str = "",
        sleep_when_idle: bool = False,
        sleeping: bool = False,
        actor: str = "pipeline",
    ) -> RouteEntry:
        entry = RouteEntry(
            slug=slug,
            upstream_host=upstream_host,
            port=int(port),
            network=network,
            suspended=suspended or (slug in self._suspended_slugs),
            group=group,
            sleep_when_idle=sleep_when_idle,
            sleeping=sleeping,
        )
        # A new route (or a restarted router) starts its idle clock now.
        self._last_active.setdefault(slug, time.monotonic())
        if suspended:
            self._suspended_slugs.add(slug)
            self._save_state()
        existed = slug in self._routes
        if existed:
            prev = self._routes[slug]
            entry.last_health_status = prev.last_health_status
            entry.last_health_at = prev.last_health_at
            entry.last_request_at = prev.last_request_at
        self._routes[slug] = entry
        self._record_audit("update" if existed else "create", slug, actor, {"upstream": f"{upstream_host}:{port}", "network": network})
        return entry

    def remove(self, slug: str, *, actor: str = "pipeline") -> bool:
        # A suspension outlives the route: owners remove it by stopping the app and could
        # otherwise lift an operator's suspension by starting it again.
        removed = self._routes.pop(slug, None)
        if removed is not None:
            self._record_audit("delete", slug, actor, {})
            return True
        return False

    def suspend(self, slug: str, suspended: bool, *, actor: str = "operator") -> RouteEntry | None:
        entry = self._routes.get(slug)
        if entry is None:
            if not suspended and slug in self._suspended_slugs:
                self._suspended_slugs.discard(slug)
                self._save_state()
                self._record_audit("unsuspend", slug, actor, {})
            return None
        entry.suspended = suspended
        entry.updated_at = _utc_iso()
        if suspended:
            self._suspended_slugs.add(slug)
        else:
            self._suspended_slugs.discard(slug)
        self._save_state()
        self._record_audit("suspend" if suspended else "unsuspend", slug, actor, {})
        return entry

    def is_suspended(self, slug: str) -> bool:
        return slug in self._suspended_slugs

    def get(self, slug: str) -> RouteEntry | None:
        return self._routes.get(slug)

    def list_all(self) -> list[dict[str, Any]]:
        return [
            {**asdict(r), "active_connections": self._active_conns.get(r.slug, 0)}
            for r in sorted(self._routes.values(), key=lambda x: x.slug)
        ]

    def audit_log(self, limit: int = 100) -> list[dict[str, Any]]:
        items = list(self._audit)
        return items[-limit:]

    def check_rate_limit(self, slug: str, client_ip: str, per_ip_limit: int, per_app_limit: int) -> bool:
        now = time.monotonic()
        cutoff = now - 60.0

        ip_q = self._ip_hits[client_ip]
        while ip_q and ip_q[0] < cutoff:
            ip_q.popleft()
        if len(ip_q) >= per_ip_limit:
            return False

        app_q = self._app_hits[slug]
        while app_q and app_q[0] < cutoff:
            app_q.popleft()
        if len(app_q) >= per_app_limit:
            return False

        ip_q.append(now)
        app_q.append(now)
        return True

    def try_acquire_conn(self, slug: str, max_concurrent: int) -> bool:
        if self._active_conns[slug] >= max_concurrent:
            return False
        self._active_conns[slug] += 1
        return True

    def release_conn(self, slug: str) -> None:
        if self._active_conns[slug] > 0:
            self._active_conns[slug] -= 1

    def _record_audit(self, action: str, slug: str, actor: str, detail: dict[str, Any]) -> None:
        self._audit.append({
            "timestamp": _utc_iso(),
            "action": action,
            "slug": slug,
            "actor": actor,
            "detail": detail,
        })

    # -- idle sleep -------------------------------------------------------------

    def touch(self, slug: str) -> None:
        self._last_active[slug] = time.monotonic()

    def wake_lock(self, slug: str) -> asyncio.Lock:
        return self._wake_locks.setdefault(slug, asyncio.Lock())

    def group_of(self, route: RouteEntry) -> list[RouteEntry]:
        if not route.group:
            return [route]
        return [r for r in self._routes.values() if r.group == route.group] or [route]

    def needs_wake(self, route: RouteEntry) -> bool:
        return any(r.sleeping or self.wake_lock(r.slug).locked() for r in self.group_of(route))

    async def sleep_idle(self, settings: RouterSettings, client: aiohttp.ClientSession | None = None) -> list[str]:
        """Stop opted-in apps with no open connection and no traffic for the idle period."""
        if not settings.idle_sleep_seconds or not settings.docker_tester_token:
            return []
        now = time.monotonic()

        def idle(r: RouteEntry) -> bool:
            return (
                r.sleep_when_idle
                and not r.sleeping
                and not r.suspended
                and not self._active_conns.get(r.slug)
                and not self.wake_lock(r.slug).locked()
                and now - self._last_active.get(r.slug, now) >= settings.idle_sleep_seconds
            )

        slept: list[str] = []
        own = client is None
        client = client or aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=30))
        try:
            for route in list(self._routes.values()):
                group = self.group_of(route)
                if route.slug in slept or not all(idle(r) for r in group):
                    continue
                for member in group:
                    async with self.wake_lock(member.slug):
                        # Marked before the call, so a request arriving now waits and then wakes it.
                        member.sleeping = True
                        if await self._tester_post(client, settings, f"/apps/{member.slug}/sleep", "slept"):
                            slept.append(member.slug)
                            self._record_audit("sleep", member.slug, "idle", {})
                        else:
                            member.sleeping = False
        finally:
            if own:
                await client.close()
        return slept

    async def wake(self, route: RouteEntry, settings: RouterSettings, client: aiohttp.ClientSession) -> bool:
        """Start the app (and its pair) and wait until each accepts connections."""
        results = await asyncio.gather(*(self._wake_one(r.slug, settings, client) for r in self.group_of(route)))
        return all(results)

    async def _wake_one(self, slug: str, settings: RouterSettings, client: aiohttp.ClientSession) -> bool:
        async with self.wake_lock(slug):
            route = self._routes.get(slug)
            if route is None or not route.sleeping:
                return route is not None
            if not await self._tester_post(client, settings, f"/apps/{slug}/start"):
                return False
            deadline = time.monotonic() + settings.wake_timeout_seconds
            while True:
                try:
                    _, writer = await asyncio.wait_for(asyncio.open_connection(route.upstream_host, route.port), 2.0)
                    writer.close()
                    break
                except (OSError, asyncio.TimeoutError):
                    if time.monotonic() >= deadline:
                        # Marked asleep again, so the next request retries.
                        self._routes[slug].sleeping = True
                        return False
                    await asyncio.sleep(0.25)
            self._routes[slug].sleeping = False
            self.touch(slug)
            self._record_audit("wake", slug, "request", {})
            return True

    async def _tester_post(
        self, client: aiohttp.ClientSession, settings: RouterSettings, path: str, expect: str = ""
    ) -> bool:
        try:
            async with client.post(
                f"{settings.docker_tester_url}{path}",
                headers={"Authorization": f"Bearer {settings.docker_tester_token}"},
                timeout=aiohttp.ClientTimeout(total=30),
            ) as resp:
                if resp.status != 200:
                    logger.warning("docker-tester %s returned HTTP %s", path, resp.status)
                    return False
                return bool((await resp.json()).get(expect)) if expect else True
        except Exception as exc:
            logger.warning("docker-tester %s failed: %s", path, exc)
            return False

    async def rebuild_from_docker_tester(self, docker_tester_url: str, token: str) -> int:
        if not docker_tester_url or not token:
            return 0
        headers = {"Authorization": f"Bearer {token}"}
        try:
            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=10)) as sess:
                async with sess.get(f"{docker_tester_url}/apps", headers=headers) as resp:
                    if resp.status != 200:
                        logger.warning("Failed to rebuild routes from docker-tester: HTTP %s", resp.status)
                        return 0
                    data = await resp.json()
        except Exception as exc:
            logger.warning("Could not reach docker-tester to rebuild routes: %s", exc)
            return 0

        count = 0
        for item in data.get("apps") or []:
            status = item.get("status")
            if status not in {"running", "sleeping"}:
                continue
            slug = item.get("slug")
            port = item.get("port")
            name = item.get("name") or (f"app-{slug}" if slug else "")
            # An app being put to sleep or woken right now is left alone.
            if slug and port and name and not self.wake_lock(slug).locked():
                self.upsert(
                    slug,
                    name,
                    int(port),
                    network=item.get("network", ""),
                    group=str(item.get("deployment_id") or ""),
                    sleep_when_idle=bool(item.get("sleep_when_idle")),
                    sleeping=status == "sleeping",
                    actor="startup-rebuild",
                )
                count += 1
        logger.info("Rebuilt %d route(s) from docker-tester", count)
        return count


def create_public_app(settings: RouterSettings, table: RouteTable, client_session: aiohttp.ClientSession | None = None) -> web.Application:
    """Create the public-facing aiohttp reverse proxy app bound to 127.0.0.1:8081."""
    app = web.Application(client_max_size=settings.max_request_body_bytes)
    app["settings"] = settings
    app["table"] = table
    app["own_session"] = client_session is None
    app["client"] = client_session

    async def _on_startup(a: web.Application) -> None:
        if a["client"] is None:
            connector = aiohttp.TCPConnector(limit=0, keepalive_timeout=60)
            a["client"] = aiohttp.ClientSession(connector=connector, auto_decompress=False)

    async def _on_cleanup(a: web.Application) -> None:
        if a["own_session"] and a["client"] is not None:
            await a["client"].close()

    app.on_startup.append(_on_startup)
    app.on_cleanup.append(_on_cleanup)

    def _error_response(status: int, title: str, message: str, request_id: str) -> web.Response:
        body = render_error_page(
            status=status,
            title=title,
            message=message,
            request_id=request_id,
            control_plane_host=settings.control_plane_host,
        )
        return web.Response(
            status=status,
            text=body,
            content_type="text/html",
            headers={
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "Referrer-Policy": "strict-origin-when-cross-origin",
                "X-AgentCloud-Request-Id": request_id,
            },
        )

    async def _handle_websocket(request: web.Request, route: RouteEntry, orig_host: str, fwd_headers: dict[str, str], request_id: str) -> web.StreamResponse:
        client: aiohttp.ClientSession = app["client"]
        upstream_url = f"http://{route.upstream_host}:{route.port}{request.rel_url}"
        ws_client = web.WebSocketResponse(heartbeat=settings.keepalive_interval_seconds)

        try:
            ws_upstream = await asyncio.wait_for(
                client.ws_connect(
                    upstream_url,
                    headers=fwd_headers,
                    heartbeat=settings.keepalive_interval_seconds,
                    autoping=True,
                ),
                timeout=settings.upstream_timeout_seconds,
            )
        except asyncio.TimeoutError:
            return _error_response(504, "App timed out", "The application took too long to accept the WebSocket connection.", request_id)
        except Exception:
            return _error_response(502, "App unavailable", "The application is currently unreachable.", request_id)

        await ws_client.prepare(request)

        async def _c2u() -> None:
            async for msg in ws_client:
                if msg.type == aiohttp.WSMsgType.TEXT:
                    await ws_upstream.send_str(msg.data)
                elif msg.type == aiohttp.WSMsgType.BINARY:
                    await ws_upstream.send_bytes(msg.data)
                elif msg.type == aiohttp.WSMsgType.CLOSE:
                    await ws_upstream.close()
                    break

        async def _u2c() -> None:
            async for msg in ws_upstream:
                if msg.type == aiohttp.WSMsgType.TEXT:
                    await ws_client.send_str(msg.data)
                elif msg.type == aiohttp.WSMsgType.BINARY:
                    await ws_client.send_bytes(msg.data)
                elif msg.type == aiohttp.WSMsgType.CLOSE:
                    await ws_client.close()
                    break

        try:
            await asyncio.gather(_c2u(), _u2c(), return_exceptions=True)
        finally:
            await ws_upstream.close()
            await ws_client.close()
        return ws_client

    async def _proxy_handler(request: web.Request) -> web.StreamResponse:
        request_id = uuid.uuid4().hex[:12]
        orig_host = request.headers.get("Host", "")
        slug = extract_slug_from_host(orig_host, settings.apps_domain, settings.control_plane_host)
        if not slug:
            return _error_response(
                404,
                "This app doesn't exist or is not running",
                "No deployed application matches this hostname.",
                request_id,
            )

        route = table.get(slug)
        if route is None:
            return _error_response(
                404,
                "This app doesn't exist or is not running",
                f"No running deployment was found for '{slug}'.",
                request_id,
            )

        if route.suspended:
            return _error_response(
                403,
                "App suspended",
                "This application has been temporarily suspended by a platform operator.",
                request_id,
            )

        peer_ip = request.remote or "127.0.0.1"
        cf_ip = request.headers.get("CF-Connecting-IP", "").strip()
        client_ip = cf_ip if (_is_loopback_or_tunnel(peer_ip) and cf_ip) else peer_ip

        if not table.check_rate_limit(slug, client_ip, settings.rate_limit_per_ip_per_min, settings.rate_limit_per_app_per_min):
            return _error_response(429, "Too many requests", "Rate limit exceeded. Please slow down and try again.", request_id)

        if not table.try_acquire_conn(slug, settings.max_concurrent_per_app):
            return _error_response(503, "App busy", "Too many concurrent connections to this application.", request_id)

        route.last_request_at = _utc_iso()
        table.touch(slug)

        try:
            if table.needs_wake(route):
                if not await table.wake(route, settings, app["client"]):
                    return _error_response(
                        503,
                        "App is waking up",
                        "This app was asleep and is taking a while to start. Reload in a few seconds.",
                        request_id,
                    )
                route = table.get(slug) or route

            fwd_headers: dict[str, str] = {}
            for k, v in request.headers.items():
                if k.lower() in _HOP_BY_HOP_REQ:
                    continue
                fwd_headers[k] = v

            fwd_headers["Host"] = orig_host
            fwd_headers["X-Forwarded-Host"] = orig_host
            fwd_headers["X-Forwarded-Proto"] = "https"
            prior_xff = request.headers.get("X-Forwarded-For", "").strip()
            fwd_headers["X-Forwarded-For"] = f"{prior_xff}, {client_ip}" if prior_xff else client_ip

            if request.headers.get("Upgrade", "").lower() == "websocket":
                return await _handle_websocket(request, route, orig_host, fwd_headers, request_id)

            client: aiohttp.ClientSession = app["client"]
            upstream_url = f"http://{route.upstream_host}:{route.port}{request.rel_url}"
            timeout = aiohttp.ClientTimeout(
                total=None,
                sock_connect=10.0,
                sock_read=settings.upstream_timeout_seconds,
            )

            async def _body_iter():
                async for chunk in request.content.iter_chunked(65536):
                    yield chunk

            req_data = _body_iter() if request.can_read_body else None

            try:
                upstream_resp = await client.request(
                    method=request.method,
                    url=upstream_url,
                    headers=fwd_headers,
                    data=req_data,
                    allow_redirects=False,
                    timeout=timeout,
                )
            except asyncio.TimeoutError:
                return _error_response(
                    504,
                    "App timed out",
                    "The application did not respond within 90 seconds.",
                    request_id,
                )
            except aiohttp.ClientError:
                return _error_response(
                    502,
                    "App unavailable",
                    "The application container is unreachable or failed to respond.",
                    request_id,
                )

            try:
                resp = web.StreamResponse(status=upstream_resp.status)
                has_xcto = False
                has_rp = False

                for k, v in upstream_resp.raw_headers:
                    name = k.decode("latin-1")
                    val = v.decode("latin-1")
                    nl = name.lower()
                    if nl in _HOP_BY_HOP_RESP:
                        continue
                    if nl == "set-cookie":
                        val = strip_set_cookie_domain(val)
                    elif nl == "x-content-type-options":
                        has_xcto = True
                    elif nl == "referrer-policy":
                        has_rp = True
                    resp.headers.add(name, val)

                if not has_xcto:
                    resp.headers.add("X-Content-Type-Options", "nosniff")
                if not has_rp:
                    resp.headers.add("Referrer-Policy", "strict-origin-when-cross-origin")

                content_type = upstream_resp.headers.get("Content-Type", "").lower()
                is_sse = "text/event-stream" in content_type

                await resp.prepare(request)

                if is_sse:
                    while True:
                        try:
                            chunk = await asyncio.wait_for(
                                upstream_resp.content.readany(),
                                timeout=settings.keepalive_interval_seconds,
                            )
                            if not chunk:
                                break
                            await resp.write(chunk)
                        except asyncio.TimeoutError:
                            # Idle SSE keepalive comment to prevent Cloudflare 100s 524 timeout
                            await resp.write(b": keepalive\n\n")
                else:
                    async for chunk in upstream_resp.content.iter_chunked(65536):
                        await resp.write(chunk)

                await resp.write_eof()
                return resp
            finally:
                upstream_resp.release()
        finally:
            table.release_conn(slug)
            table.touch(slug)

    app.router.add_route("*", "/{tail:.*}", _proxy_handler)
    return app


def create_control_app(settings: RouterSettings, table: RouteTable) -> web.Application:
    """Create the internal-only route management API bound to 0.0.0.0:8082."""
    app = web.Application()
    app["settings"] = settings
    app["table"] = table

    @web.middleware
    async def _auth_middleware(request: web.Request, handler):
        if request.path == "/healthz":
            return await handler(request)
        expected = settings.control_token
        if not expected:
            return web.json_response({"detail": "Control API token not configured"}, status=503)
        auth = request.headers.get("Authorization", "")
        token = auth[7:].strip() if auth.startswith("Bearer ") else ""
        if not hmac.compare_digest(token, expected):
            return web.json_response({"detail": "Unauthorized"}, status=401)
        return await handler(request)

    app.middlewares.append(_auth_middleware)

    async def healthz(_: web.Request) -> web.Response:
        return web.json_response({"status": "ok", "routes": len(table.list_all())})

    async def list_routes(_: web.Request) -> web.Response:
        return web.json_response({"routes": table.list_all()})

    async def upsert_route(request: web.Request) -> web.Response:
        slug = request.match_info["slug"].strip().lower()
        if not _SLUG_RE.match(slug):
            return web.json_response({"detail": "Invalid slug"}, status=400)
        body = await request.json()
        raw_host = str(body.get("upstream_host") or f"app-{slug}")
        try:
            upstream_host = validate_upstream_host(raw_host)
        except ValueError as exc:
            return web.json_response({"detail": str(exc)}, status=400)
        port = int(body["port"])
        network = str(body.get("network") or "")
        suspended = bool(body.get("suspended", False))
        entry = table.upsert(
            slug,
            upstream_host,
            port,
            network=network,
            suspended=suspended,
            group=str(body.get("group") or ""),
            sleep_when_idle=bool(body.get("sleep_when_idle", False)),
            sleeping=bool(body.get("sleeping", False)),
            actor="api",
        )
        return web.json_response({"route": asdict(entry)})

    async def delete_route(request: web.Request) -> web.Response:
        slug = request.match_info["slug"].strip().lower()
        removed = table.remove(slug, actor="api")
        return web.json_response({"deleted": removed, "slug": slug})

    async def suspend_route(request: web.Request) -> web.Response:
        slug = request.match_info["slug"].strip().lower()
        body = await request.json()
        suspended = bool(body.get("suspended", True))
        was_suspended = table.is_suspended(slug)
        entry = table.suspend(slug, suspended, actor="operator")
        if entry is None and was_suspended and not suspended:
            return web.json_response({"route": None, "slug": slug, "suspended": False})
        if entry is None:
            return web.json_response({"detail": "Route not found"}, status=404)
        return web.json_response({"route": asdict(entry)})

    async def rebuild_routes(_: web.Request) -> web.Response:
        count = await table.rebuild_from_docker_tester(settings.docker_tester_url, settings.docker_tester_token)
        return web.json_response({"rebuilt": count})

    async def audit_log(request: web.Request) -> web.Response:
        limit = int(request.query.get("limit", "100"))
        return web.json_response({"audit": table.audit_log(limit=limit)})

    app.router.add_get("/healthz", healthz)
    app.router.add_get("/_router/routes", list_routes)
    app.router.add_put("/_router/routes/{slug}", upsert_route)
    app.router.add_delete("/_router/routes/{slug}", delete_route)
    app.router.add_post("/_router/routes/{slug}/suspend", suspend_route)
    app.router.add_post("/_router/rebuild", rebuild_routes)
    app.router.add_get("/_router/audit", audit_log)
    return app
