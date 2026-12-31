"""Startup & periodic (every 5m) wildcard routing self-check and edge-modification detector."""

from __future__ import annotations

import asyncio
import logging
import os
import secrets
import socket
import ssl
from datetime import datetime, timezone
from typing import Any

import httpx

from config import settings

logger = logging.getLogger("agentcloud.backend.routing_diagnostics")

_LATEST_SNAPSHOT: dict[str, Any] | None = None

CLOUDFLARE_ZONE_CHECKLIST = [
    {"setting": "Rocket Loader", "required": "OFF", "reason": "Injects inline scripts and breaks Next.js/React hydration."},
    {"setting": "Auto Minify (HTML/JS/CSS)", "required": "OFF", "reason": "Modifies response bodies and can break asset hashes/hydration."},
    {"setting": "Email Address Obfuscation", "required": "OFF", "reason": "Rewrites HTML DOM and causes React hydration mismatches."},
    {"setting": "Cloudflare Web Analytics auto-injection", "required": "OFF", "reason": "Injects /cdn-cgi/rum beacon into user HTML."},
]


def _classify_wildcard_probe(
    *,
    exc: Exception | None = None,
    status_code: int | None = None,
    headers: dict[str, str] | None = None,
    body: str = "",
) -> dict[str, Any]:
    hdrs = {k.lower(): v for k, v in (headers or {}).items()}
    low = (body or "").lower()

    if exc is not None:
        if isinstance(exc, ssl.SSLError) or "ssl" in str(exc).lower() or "certificate" in str(exc).lower():
            return {"ok": False, "layer": "certificate_error", "detail": str(exc)}
        if isinstance(exc, socket.gaierror) or "name or service not known" in str(exc).lower():
            return {"ok": False, "layer": "dns_missing", "detail": str(exc)}
        return {"ok": False, "layer": "tunnel_down", "detail": str(exc)}

    if status_code == 404 and ("x-agentcloud-request-id" in hdrs or "this app doesn't exist" in low):
        return {"ok": True, "layer": "ok", "detail": "Wildcard DNS, TLS, tunnel, and app-router 404 verified."}
    if status_code in {530, 524, 522, 521} or "1033" in low:
        return {"ok": False, "layer": "tunnel_down", "detail": f"Cloudflare tunnel error HTTP {status_code}"}
    if status_code == 502:
        return {"ok": False, "layer": "router_down", "detail": "HTTP 502 Bad Gateway (app-router on 127.0.0.1:8081 may be down)"}
    return {"ok": False, "layer": "wrong_service_port", "detail": f"Unexpected HTTP {status_code} for unknown wildcard slug"}


async def _check_edge_html_modification(router_bind: str, app_domain: str) -> dict[str, Any]:
    router_ctrl = os.getenv("APP_ROUTER_CONTROL_URL", "http://127.0.0.1:8082").rstrip("/")
    token = os.getenv("APP_ROUTER_TOKEN") or settings.DOCKER_TESTER_TOKEN
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    try:
        async with httpx.AsyncClient(timeout=4.0) as http:
            r = await http.get(f"{router_ctrl}/_router/routes", headers=headers)
            if r.status_code != 200:
                return {"checked": False, "modified": False, "detail": "Could not list routes"}
            routes = (r.json().get("routes") or [])
            active = next((rt for rt in routes if not rt.get("suspended")), None)
            if not active:
                return {"checked": False, "modified": False, "detail": "No active app routes to compare"}
            slug = active["slug"]
            host = f"{slug}.{app_domain}"
            local_resp = await http.get(f"http://{router_bind}/", headers={"Host": host})
            pub_resp = await http.get(f"https://{host}/")
            if local_resp.status_code == 200 and pub_resp.status_code == 200:
                local_bytes = local_resp.content
                pub_bytes = pub_resp.content
                if local_bytes != pub_bytes:
                    warnings = []
                    pub_text = pub_resp.text.lower()
                    if "rocket-loader" in pub_text or "rocketloader" in pub_text:
                        warnings.append("Cloudflare Rocket Loader detected")
                    if "cdn-cgi/rum" in pub_text or "cloudflareinsights" in pub_text:
                        warnings.append("Cloudflare Web Analytics beacon injected")
                    if "email-decode" in pub_text:
                        warnings.append("Cloudflare Email Obfuscation detected")
                    return {
                        "checked": True,
                        "modified": True,
                        "slug": slug,
                        "warnings": warnings or ["Public HTML body differs from origin container response"],
                    }
                return {"checked": True, "modified": False, "slug": slug, "detail": "Byte-for-byte identical"}
    except Exception as exc:
        return {"checked": False, "modified": False, "detail": str(exc)}
    return {"checked": False, "modified": False, "detail": "Non-200 response"}


async def run_routing_self_check() -> dict[str, Any]:
    """Run wildcard DNS/TLS/tunnel/router check, control-plane isolation check, and edge HTML check."""
    global _LATEST_SNAPSHOT
    domain = settings.APPS_DOMAIN
    cp_host = settings.CONTROL_PLANE_HOST
    rand_slug = f"selfcheck-{secrets.token_hex(4)}"

    if domain == "localhost":
        wildcard = {"ok": True, "layer": "ok", "detail": "Local dev mode (APPS_DOMAIN=localhost)", "url": settings.get_app_url(rand_slug) + "/"}
        control_plane = {"ok": True, "detail": "Local dev mode"}
        edge_html = {"checked": False, "modified": False, "detail": "Skipped in localhost mode"}
    else:
        probe_url = settings.get_app_url(rand_slug) + "/"
        try:
            async with httpx.AsyncClient(timeout=5.0, follow_redirects=False) as http:
                r = await http.get(probe_url)
                wildcard = _classify_wildcard_probe(status_code=r.status_code, headers=dict(r.headers), body=r.text[:600])
        except Exception as exc:
            wildcard = _classify_wildcard_probe(exc=exc)
        wildcard["url"] = probe_url

        try:
            async with httpx.AsyncClient(timeout=5.0, follow_redirects=False) as http:
                rcp = await http.get(f"https://{cp_host}/")
                captured_by_router = "x-agentcloud-request-id" in {k.lower() for k in rcp.headers}
                control_plane = {
                    "ok": (200 <= rcp.status_code < 400) and not captured_by_router,
                    "status_code": rcp.status_code,
                    "captured_by_wildcard": captured_by_router,
                }
        except Exception as exc:
            control_plane = {"ok": False, "detail": str(exc), "captured_by_wildcard": False}

        edge_html = await _check_edge_html_modification(settings.APPS_ROUTER_BIND, domain)

    snapshot = {
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "apps_domain": domain,
        "control_plane_host": cp_host,
        "wildcard": wildcard,
        "control_plane": control_plane,
        "edge_html": edge_html,
        "cloudflare_checklist": CLOUDFLARE_ZONE_CHECKLIST,
    }
    _LATEST_SNAPSHOT = snapshot
    return snapshot


def get_latest_self_check() -> dict[str, Any] | None:
    return _LATEST_SNAPSHOT


async def periodic_self_check_loop(interval_seconds: int = 300) -> None:
    await asyncio.sleep(5)
    while True:
        try:
            res = await run_routing_self_check()
            if not res.get("wildcard", {}).get("ok"):
                logger.warning("Routing self-check issue: %s", res.get("wildcard"))
        except Exception as exc:
            logger.debug("Routing self-check error: %s", exc)
        await asyncio.sleep(interval_seconds)
