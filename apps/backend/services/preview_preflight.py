"""SSRF-safe HTTP header preflight check for deployment iframe embedding."""

from __future__ import annotations

import asyncio
from dataclasses import asdict, dataclass, replace
from datetime import datetime, timezone
import ipaddress
import socket
import time
from typing import Any, Literal
from urllib.parse import urljoin, urlparse

import httpx

MAX_REDIRECTS = 5
CONNECT_TIMEOUT_SECONDS = 3.0
READ_TIMEOUT_SECONDS = 4.0
CACHE_TTL_SECONDS = 300.0
UNKNOWN_CACHE_TTL_SECONDS = 30.0
MAX_CACHE_ENTRIES = 512

_LIVE_STATES = {"LIVE", "RUNNING"}
_REDIRECT_CODES = {301, 302, 303, 307, 308}
_HEAD_FALLBACK_CODES = {403, 405, 501}
_FORBIDDEN_EXACT_HOSTS = {"localhost", "metadata", "metadata.google.internal"}
_FORBIDDEN_HOST_SUFFIXES = (".local", ".internal", ".localhost")
_REQUEST_HEADERS = {"User-Agent": "AgentCloud-PreviewPreflight/1.0"}


class SSRFBlockedError(ValueError):
    """Raised when a preview URL targets a disallowed scheme, host, or internal IP."""


class UnresolvableHostError(ValueError):
    """Raised when DNS resolution fails for a preview target host."""


@dataclass(frozen=True)
class PreviewPreflightResult:
    deployment_id: str
    url: str
    final_url: str | None
    status: Literal["allowed", "blocked", "unknown"]
    embeddable: bool
    reason: str
    detail: str
    http_status: int | None
    x_frame_options: str | None
    frame_ancestors: str | None
    checked_at: str
    cached: bool = False

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class _CacheEntry:
    result: PreviewPreflightResult
    expires_at: float


_preflight_cache: dict[tuple[str, str, str, str], _CacheEntry] = {}


def clear_preflight_cache() -> None:
    """Clear the in-memory header preflight cache (primarily for tests)."""
    _preflight_cache.clear()


def _normalize_origin(raw: str | None) -> str | None:
    if not raw:
        return None
    try:
        parsed = urlparse(raw.strip())
    except ValueError:
        return None
    scheme = (parsed.scheme or "").lower()
    host = (parsed.hostname or "").lower()
    if scheme not in ("http", "https") or not host:
        return None
    port = parsed.port
    default_port = 443 if scheme == "https" else 80
    if port and port != default_port:
        return f"{scheme}://{host}:{port}"
    return f"{scheme}://{host}"


def _is_forbidden_ip(ip_str: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return True
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


async def validate_preview_target_url(url: str) -> str:
    """Validate URL syntax, reject internal hostnames, and verify all resolved IPs are public."""
    cleaned = (url or "").strip()
    if not cleaned:
        raise SSRFBlockedError("Preview URL is empty")

    try:
        parsed = urlparse(cleaned)
    except ValueError as exc:
        raise SSRFBlockedError("Preview URL is malformed") from exc

    scheme = (parsed.scheme or "").lower()
    if scheme not in ("https", "http") or not parsed.hostname:
        raise SSRFBlockedError("Preview URL must use http or https with a valid hostname")

    if parsed.username or parsed.password:
        raise SSRFBlockedError("Preview URL must not contain embedded credentials")

    host = parsed.hostname.lower().rstrip(".")
    if not host or host in _FORBIDDEN_EXACT_HOSTS or host.endswith(_FORBIDDEN_HOST_SUFFIXES):
        raise SSRFBlockedError(f"Preview target host '{host}' is not permitted")

    port = parsed.port or (443 if scheme == "https" else 80)

    # Reject direct literal private/loopback IPs immediately before DNS lookup.
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        if _is_forbidden_ip(host):
            raise SSRFBlockedError(f"Preview target IP '{host}' is non-public")
        return cleaned

    try:
        addr_infos = await asyncio.to_thread(
            socket.getaddrinfo,
            host,
            port,
            type=socket.SOCK_STREAM,
        )
    except socket.gaierror as exc:
        raise UnresolvableHostError(f"Could not resolve preview host '{host}': {exc}") from exc

    if not addr_infos:
        raise UnresolvableHostError(f"No network addresses resolved for '{host}'")

    for info in addr_infos:
        sockaddr = info[4]
        ip_str = sockaddr[0] if sockaddr else ""
        if _is_forbidden_ip(ip_str):
            raise SSRFBlockedError(f"Preview host '{host}' resolved to non-public IP '{ip_str}'")

    return cleaned


def _host_matches_pattern(host: str, pattern: str) -> bool:
    if pattern == "*":
        return True
    if pattern.startswith("*."):
        suffix = pattern[1:]  # leading dot retained so sub.example.com matches *.example.com
        return host.endswith(suffix) and len(host) > len(suffix)
    return host == pattern


def _csp_source_matches_origin(source: str, app_origin: str, dashboard_origin: str | None) -> bool:
    token = source.strip()
    if not token:
        return False
    lower = token.lower()

    if lower == "'none'":
        return False
    if lower == "*":
        return bool(dashboard_origin and (dashboard_origin.startswith("https://") or dashboard_origin.startswith("http://")))
    if lower == "'self'":
        return bool(dashboard_origin and dashboard_origin == app_origin)

    if not dashboard_origin:
        return False
    dash = urlparse(dashboard_origin)
    dash_scheme = (dash.scheme or "").lower()
    dash_host = (dash.hostname or "").lower()
    dash_port = dash.port or (443 if dash_scheme == "https" else 80)

    if lower in ("http:", "https:"):
        return dash_scheme == lower[:-1]

    # Host-source: optional scheme://, host (possibly *.domain), optional :port (or :*), optional /path
    expr = lower
    expected_scheme: str | None = None
    if "://" in expr:
        expected_scheme, expr = expr.split("://", 1)
    elif expr.endswith(":"):
        return False

    expr = expr.split("/", 1)[0]
    if not expr:
        return False

    expected_port: str | None = None
    if ":" in expr and not expr.startswith("["):
        expr_host, expected_port = expr.rsplit(":", 1)
    else:
        expr_host = expr

    if expected_scheme and dash_scheme != expected_scheme:
        return False
    if not _host_matches_pattern(dash_host, expr_host):
        return False

    if expected_port and expected_port != "*":
        try:
            if int(expected_port) != dash_port:
                return False
        except ValueError:
            return False

    return True


def _extract_frame_ancestors_clauses(csp_values: list[str]) -> list[list[str]]:
    clauses: list[list[str]] = []
    for raw_policy in csp_values:
        for directive in raw_policy.split(";"):
            parts = directive.strip().split()
            if parts and parts[0].lower() == "frame-ancestors":
                clauses.append(parts[1:])
    return clauses


def evaluate_embedding_headers(
    headers: httpx.Headers,
    app_origin: str,
    dashboard_origin: str | None,
) -> tuple[Literal["allowed", "blocked"], str, str, str | None, str | None]:
    """Inspect CSP frame-ancestors and X-Frame-Options headers against the dashboard origin."""
    csp_values = headers.get_list("content-security-policy")
    fa_clauses = _extract_frame_ancestors_clauses(csp_values)
    fa_raw = "; ".join(" ".join(c) for c in fa_clauses) if fa_clauses else None

    xfo_values = [
        part.strip()
        for raw in headers.get_list("x-frame-options")
        for part in raw.split(",")
        if part.strip()
    ]
    xfo_raw = ", ".join(xfo_values) if xfo_values else None

    csp_explicitly_allows = False
    if fa_clauses:
        for sources in fa_clauses:
            if not sources:
                return (
                    "blocked",
                    "csp_frame_ancestors_blocked",
                    "The deployed application blocks iframe embedding via Content-Security-Policy (frame-ancestors).",
                    xfo_raw,
                    fa_raw or "'none'",
                )
            if not any(_csp_source_matches_origin(src, app_origin, dashboard_origin) for src in sources):
                return (
                    "blocked",
                    "csp_frame_ancestors_blocked",
                    "The deployed application restricts iframe embedding via Content-Security-Policy (frame-ancestors).",
                    xfo_raw,
                    fa_raw,
                )
        csp_explicitly_allows = True

    if xfo_values and not csp_explicitly_allows:
        for token in xfo_values:
            upper = token.upper()
            if upper == "DENY":
                return (
                    "blocked",
                    "x_frame_options_deny",
                    "The deployed application sets X-Frame-Options: DENY and forbids embedded previews.",
                    xfo_raw,
                    fa_raw,
                )
            if upper == "SAMEORIGIN":
                if not dashboard_origin or dashboard_origin != app_origin:
                    return (
                        "blocked",
                        "x_frame_options_sameorigin",
                        "The deployed application sets X-Frame-Options: SAMEORIGIN and cannot be embedded cross-origin.",
                        xfo_raw,
                        fa_raw,
                    )
            elif upper.startswith("ALLOW-FROM"):
                allowed_target = token[len("ALLOW-FROM"):].strip()
                allowed_origin = _normalize_origin(allowed_target)
                if not dashboard_origin or not allowed_origin or allowed_origin != dashboard_origin:
                    return (
                        "blocked",
                        "x_frame_options_allow_from",
                        "The deployed application restricts framing via X-Frame-Options: ALLOW-FROM.",
                        xfo_raw,
                        fa_raw,
                    )

    return (
        "allowed",
        "embed_allowed",
        "The deployment permits embedded iframe previews.",
        xfo_raw,
        fa_raw,
    )


async def _probe_single_url(http_client: httpx.AsyncClient, url: str) -> httpx.Response:
    """Issue a lightweight HEAD probe, falling back to header-only streaming GET when unsupported."""
    resp = await http_client.head(url, headers=_REQUEST_HEADERS)
    if resp.status_code in _HEAD_FALLBACK_CODES:
        async with http_client.stream("GET", url, headers=_REQUEST_HEADERS) as stream_resp:
            # Capture status and headers without reading body payload.
            return httpx.Response(
                status_code=stream_resp.status_code,
                headers=stream_resp.headers,
                request=stream_resp.request,
            )
    return resp


def _cache_store(key: tuple[str, str, str, str], result: PreviewPreflightResult) -> None:
    if len(_preflight_cache) >= MAX_CACHE_ENTRIES:
        oldest_key = next(iter(_preflight_cache), None)
        if oldest_key is not None:
            _preflight_cache.pop(oldest_key, None)
    ttl = CACHE_TTL_SECONDS if result.status in ("allowed", "blocked") else UNKNOWN_CACHE_TTL_SECONDS
    _preflight_cache[key] = _CacheEntry(result=result, expires_at=time.monotonic() + ttl)


async def check_deployment_preview_preflight(
    *,
    deployment_id: str,
    url: str | None,
    deployment_state: str | None,
    updated_at: str | None = None,
    dashboard_origin: str | None = None,
    refresh: bool = False,
    client: httpx.AsyncClient | None = None,
) -> PreviewPreflightResult:
    """Safely probe a verified live deployment's headers to check iframe embeddability."""
    now_iso = datetime.now(timezone.utc).isoformat()
    raw_url = (url or "").strip()
    state_upper = (deployment_state or "").strip().upper()
    norm_dashboard_origin = _normalize_origin(dashboard_origin)

    if state_upper not in _LIVE_STATES or not raw_url:
        return PreviewPreflightResult(
            deployment_id=deployment_id,
            url=raw_url,
            final_url=None,
            status="unknown",
            embeddable=False,
            reason="deployment_not_live",
            detail="Live preview preflight only runs when the deployment is live.",
            http_status=None,
            x_frame_options=None,
            frame_ancestors=None,
            checked_at=now_iso,
            cached=False,
        )

    cache_key = (deployment_id, raw_url, str(updated_at or ""), str(norm_dashboard_origin or ""))
    if not refresh:
        entry = _preflight_cache.get(cache_key)
        if entry is not None:
            if entry.expires_at > time.monotonic():
                return replace(entry.result, cached=True)
            _preflight_cache.pop(cache_key, None)

    def _finish(
        *,
        status: Literal["allowed", "blocked", "unknown"],
        reason: str,
        detail: str,
        final_url: str | None = None,
        http_status: int | None = None,
        x_frame_options: str | None = None,
        frame_ancestors: str | None = None,
    ) -> PreviewPreflightResult:
        res = PreviewPreflightResult(
            deployment_id=deployment_id,
            url=raw_url,
            final_url=final_url,
            status=status,
            embeddable=(status == "allowed"),
            reason=reason,
            detail=detail,
            http_status=http_status,
            x_frame_options=x_frame_options,
            frame_ancestors=frame_ancestors,
            checked_at=now_iso,
            cached=False,
        )
        _cache_store(cache_key, res)
        return res

    timeout = httpx.Timeout(
        connect=CONNECT_TIMEOUT_SECONDS,
        read=READ_TIMEOUT_SECONDS,
        write=CONNECT_TIMEOUT_SECONDS,
        pool=CONNECT_TIMEOUT_SECONDS,
    )

    owns_client = client is None
    http_client = client or httpx.AsyncClient(follow_redirects=False, timeout=timeout)

    try:
        current_url = raw_url
        for hop in range(MAX_REDIRECTS + 1):
            validated_url = await validate_preview_target_url(current_url)
            resp = await _probe_single_url(http_client, validated_url)

            if resp.status_code in _REDIRECT_CODES and resp.headers.get("location"):
                if hop == MAX_REDIRECTS:
                    return _finish(
                        status="unknown",
                        reason="too_many_redirects",
                        detail="Preview preflight stopped after exceeding the redirect limit.",
                        final_url=validated_url,
                        http_status=resp.status_code,
                    )
                current_url = urljoin(validated_url, resp.headers["location"])
                continue

            if resp.status_code >= 400:
                return _finish(
                    status="unknown",
                    reason="http_error",
                    detail=f"Deployment returned HTTP {resp.status_code} during preflight.",
                    final_url=validated_url,
                    http_status=resp.status_code,
                )

            if 200 <= resp.status_code < 300:
                app_origin = _normalize_origin(validated_url) or ""
                verdict, reason, detail, xfo_raw, fa_raw = evaluate_embedding_headers(
                    resp.headers, app_origin, norm_dashboard_origin
                )
                return _finish(
                    status=verdict,
                    reason=reason,
                    detail=detail,
                    final_url=validated_url,
                    http_status=resp.status_code,
                    x_frame_options=xfo_raw,
                    frame_ancestors=fa_raw,
                )

            return _finish(
                status="unknown",
                reason="unexpected_status",
                detail=f"Deployment returned unhandled HTTP {resp.status_code}.",
                final_url=validated_url,
                http_status=resp.status_code,
            )

        return _finish(
            status="unknown",
            reason="too_many_redirects",
            detail="Preview preflight stopped after exceeding the redirect limit.",
        )
    except SSRFBlockedError as exc:
        return _finish(
            status="unknown",
            reason="ssrf_blocked",
            detail=str(exc),
        )
    except httpx.TimeoutException:
        return _finish(
            status="unknown",
            reason="timeout",
            detail="Timed out checking deployment response headers.",
        )
    except (httpx.HTTPError, UnresolvableHostError, OSError) as exc:
        return _finish(
            status="unknown",
            reason="network_error",
            detail=f"Could not reach deployment to verify embedding policy ({type(exc).__name__}).",
        )
    finally:
        if owns_client:
            await http_client.aclose()
