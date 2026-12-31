"""Public reachability, A/B router-vs-public check, and browser smoke verification."""

from __future__ import annotations

import logging
import socket
import ssl
from typing import Any
from urllib.parse import urlsplit

import httpx

logger = logging.getLogger("agentcloud.backend.live_verifier")

_LOADING_PLACEHOLDERS = ("connecting...", "initializing...", "restoring session handshake")


def classify_reachability_failure(
    *,
    exc: Exception | None = None,
    status_code: int | None = None,
    headers: dict[str, str] | None = None,
    body_snippet: str = "",
) -> dict[str, str]:
    """Return ``{cause, detail, next_action}`` for a failed public reachability check."""
    hdrs = {k.lower(): v for k, v in (headers or {}).items()}
    low_body = (body_snippet or "").lower()

    if exc is not None:
        if isinstance(exc, (httpx.TimeoutException, TimeoutError)):
            return {
                "cause": "timeout",
                "detail": f"Timed out waiting for public endpoint ({exc}).",
                "next_action": "Check app startup time, container logs, and Cloudflare tunnel health.",
            }
        if isinstance(exc, ssl.SSLError) or "certificate" in str(exc).lower() or "ssl" in str(exc).lower():
            return {
                "cause": "certificate",
                "detail": f"TLS/certificate error: {exc}",
                "next_action": "Ensure Universal SSL is active and the slug is a single-level subdomain.",
            }
        if isinstance(exc, socket.gaierror) or "name or service not known" in str(exc).lower() or "nodename" in str(exc).lower():
            return {
                "cause": "dns",
                "detail": f"DNS resolution failed: {exc}",
                "next_action": "Verify wildcard CNAME *.<APPS_DOMAIN> points to the Cloudflare tunnel.",
            }
        return {
            "cause": "tunnel",
            "detail": f"Public connection error: {exc}",
            "next_action": "Verify cloudflared is running and routing *.<APPS_DOMAIN> to 127.0.0.1:8081.",
        }

    if status_code in {530, 524, 522, 521} or "error 1033" in low_body or "argo tunnel error" in low_body:
        return {
            "cause": "tunnel",
            "detail": f"Cloudflare tunnel error (HTTP {status_code}).",
            "next_action": "Verify cloudflared is connected and forwarding wildcard hostnames to http://localhost:8081.",
        }

    if "x-agentcloud-request-id" in hdrs and status_code in {404, 502, 504}:
        return {
            "cause": "router",
            "detail": f"App router returned HTTP {status_code} (request_id={hdrs.get('x-agentcloud-request-id')}).",
            "next_action": "Check app-router route table and container health on the tenant network.",
        }

    if status_code is not None and status_code >= 500:
        return {
            "cause": "app_5xx",
            "detail": f"Application returned HTTP {status_code}.",
            "next_action": "Inspect container runtime logs and database connectivity.",
        }

    return {
        "cause": "router",
        "detail": f"Unexpected HTTP {status_code} from public endpoint.",
        "next_action": "Inspect app-router and Cloudflare tunnel configuration.",
    }


async def verify_public_reachability(
    app_url: str,
    health_paths: list[str],
    *,
    router_bind: str = "127.0.0.1:8081",
) -> dict[str, Any]:
    """Verify ``https://<slug>.<APPS_DOMAIN>/<health>`` returns 2xx within 5s and matches local router."""
    parsed = urlsplit(app_url)
    host = parsed.netloc
    base = app_url.rstrip("/")

    public_status = None
    public_target = None
    public_body = ""
    public_headers: dict[str, str] = {}

    try:
        async with httpx.AsyncClient(timeout=5.0, follow_redirects=False) as http:
            for path in health_paths:
                resp = await http.get(f"{base}{path}")
                public_status = resp.status_code
                public_headers = dict(resp.headers)
                public_body = resp.text[:500]
                if 200 <= resp.status_code < 300:
                    public_target = path
                    break
    except Exception as exc:
        err = classify_reachability_failure(exc=exc)
        return {"ok": False, **err}

    if public_target is None:
        err = classify_reachability_failure(
            status_code=public_status,
            headers=public_headers,
            body_snippet=public_body,
        )
        return {"ok": False, **err}

    # A/B check: local app-router vs public URL for '/'
    try:
        async with httpx.AsyncClient(timeout=5.0, follow_redirects=False) as http:
            r_local = await http.get(f"http://{router_bind}/", headers={"Host": host})
            r_pub = await http.get(f"{base}/")
            if r_local.status_code != r_pub.status_code:
                return {
                    "ok": False,
                    "cause": "router",
                    "detail": f"A/B mismatch on '/': router returned HTTP {r_local.status_code} vs public HTTP {r_pub.status_code}.",
                    "next_action": "Check Cloudflare zone rules / edge caching or tunnel hostname mapping.",
                }
    except Exception as exc:
        logger.debug("A/B local router check skipped/failed: %s", exc)

    return {
        "ok": True,
        "status_code": public_status,
        "target": public_target,
        "url": app_url,
    }


async def run_browser_smoke_check(app_url: str, *, deep_link_path: str = "/") -> dict[str, Any]:
    """Best-effort headless browser smoke test (disabled in-process in production for platform-network isolation)."""
    import os as _os
    from config import settings as _settings

    if _settings.is_production and _os.getenv("ENABLE_INPROCESS_BROWSER_SMOKE", "").strip().lower() not in {"1", "true"}:
        return {"ok": True, "skipped": True, "reason": "in-process browser smoke check disabled in production"}

    try:
        from playwright.async_api import async_playwright
    except Exception:
        return {"ok": True, "skipped": True, "reason": "playwright not installed in backend venv"}

    errors: list[str] = []
    failed_requests: list[str] = []
    parsed = urlsplit(app_url)
    origin = f"{parsed.scheme}://{parsed.netloc}"

    try:
        async with async_playwright() as pw:
            try:
                browser = await pw.chromium.launch()
            except Exception as exc:
                return {"ok": True, "skipped": True, "reason": f"browser binary unavailable: {exc}"}

            try:
                page = await browser.new_page()
                page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
                page.on(
                    "console",
                    lambda m: errors.append(f"console.error: {m.text}")
                    if m.type == "error" and "cdn-cgi" not in m.text
                    else None,
                )
                page.on(
                    "response",
                    lambda r: failed_requests.append(f"{r.status} {r.url}")
                    if r.status >= 400 and r.url.startswith(origin) and "/cdn-cgi/" not in r.url
                    else None,
                )

                await page.goto(app_url, wait_until="networkidle", timeout=10000)
                text = (await page.inner_text("body")).lower()
                for placeholder in _LOADING_PLACEHOLDERS:
                    if placeholder in text:
                        await page.wait_for_timeout(4000)
                        text = (await page.inner_text("body")).lower()
                        if placeholder in text:
                            return {
                                "ok": False,
                                "cause": "hydration",
                                "detail": f"Loading placeholder '{placeholder}' remained visible.",
                                "next_action": "Check client JS hydration and API responses.",
                            }

                if deep_link_path and deep_link_path != "/":
                    await page.goto(f"{app_url.rstrip('/')}{deep_link_path}", wait_until="networkidle", timeout=10000)
                    await page.reload(wait_until="networkidle", timeout=10000)
            finally:
                await browser.close()
    except Exception as exc:
        return {
            "ok": False,
            "cause": "hydration",
            "detail": f"Browser smoke check failed: {exc}",
            "next_action": "Inspect frontend rendering and console errors.",
        }

    if errors or failed_requests:
        return {
            "ok": False,
            "cause": "hydration",
            "detail": f"errors={errors[:3]} failed_requests={failed_requests[:3]}",
            "next_action": "Inspect failed same-origin requests or console errors.",
        }

    return {"ok": True, "skipped": False}
