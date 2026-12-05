"""Subpath-rewriting reverse proxy for deployed apps in ``pathprefix`` mode.

Serves arbitrary web apps (Next.js, React/Vite SPAs, FastAPI, Express, static sites)
under ``/apps/<slug>/...`` without requiring any changes to the deployed repository's
source code:

1. Injects a lightweight runtime shim into HTML ``<head>`` that keeps
   ``history.pushState``, ``history.replaceState``, ``fetch``, ``XMLHttpRequest``,
   ``EventSource``, and ``<a>`` clicks scoped inside ``/apps/<slug>/``.
2. Rewrites root-relative ``href="/..."``, ``src="/..."``, ``action="/..."`` in HTML
   and ``url(/...)`` in CSS to ``/apps/<slug>/...``.
3. Rewrites ``3xx`` ``Location`` redirects and ``Set-Cookie`` ``Path=/`` headers
   so multiple deployed apps never collide with each other or with AgentCloud.
"""

from __future__ import annotations

import asyncio
import logging
import re
from typing import Any
from urllib.parse import urlsplit, urlunsplit

import requests
from fastapi import HTTPException, Request, Response

from app_runtime import validate_slug

logger = logging.getLogger("agentcloud.docker_tester.proxy")

_HOP_BY_HOP_HEADERS = frozenset({
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
    "content-encoding",
    "content-length",
})

_HTML_ATTR_RE = re.compile(
    r"""(?P<attr>\b(?:href|src|action)\s*=\s*)(?P<quote>["'])(?P<url>/[^"']*)(?P=quote)""",
    re.IGNORECASE,
)
_CSS_URL_RE = re.compile(
    r"""url\(\s*(?P<quote>["']?)(?P<url>/[^)"'\s]+)(?P=quote)\s*\)""",
    re.IGNORECASE,
)
_HEAD_TAG_RE = re.compile(r"<head(?:\s[^>]*)?>", re.IGNORECASE)
_COOKIE_PATH_RE = re.compile(r"(;\s*Path\s*=\s*)/(?=\s*(?:;|$))", re.IGNORECASE)

_SESSION = requests.Session()


def build_subpath_shim(slug: str) -> str:
    """Return the inline ``<script>`` shim that keeps client-side routing inside ``/apps/<slug>``."""
    base = f"/apps/{slug}"
    return (
        f'<script data-agentcloud-subpath="{slug}">'
        "(function(){"
        f'var B="{base}";'
        "if(window.__AGC_SUBPATH_PATCHED__)return;"
        "window.__AGC_SUBPATH_PATCHED__=true;"
        "function rw(u){"
        'if(typeof u!=="string")return u;'
        'if(u.startsWith(B+"/")||u===B||u.startsWith("#")||u.startsWith("?"))return u;'
        'if(u.startsWith("/")&&!u.startsWith("//"))return B+u;'
        "try{"
        "var p=new URL(u,window.location.href);"
        'if(p.origin===window.location.origin&&!p.pathname.startsWith(B+"/")&&p.pathname!==B){'
        "return B+p.pathname+p.search+p.hash;"
        "}"
        "}catch(e){}"
        "return u;"
        "}"
        "var origPush=history.pushState.bind(history);"
        "history.pushState=function(s,t,u){return origPush(s,t,u!=null?rw(String(u)):u);};"
        "var origReplace=history.replaceState.bind(history);"
        "history.replaceState=function(s,t,u){return origReplace(s,t,u!=null?rw(String(u)):u);};"
        "var origFetch=window.fetch.bind(window);"
        "window.fetch=function(input,init){"
        'if(typeof input==="string"){input=rw(input);}'
        "else if(input instanceof Request){var nu=rw(input.url);if(nu!==input.url)input=new Request(nu,input);}"
        "return origFetch(input,init);"
        "};"
        "var origOpen=XMLHttpRequest.prototype.open;"
        "XMLHttpRequest.prototype.open=function(m,u){"
        "var args=Array.prototype.slice.call(arguments);"
        'if(typeof u==="string")args[1]=rw(u);'
        "return origOpen.apply(this,args);"
        "};"
        "if(window.EventSource){"
        "var OrigES=window.EventSource;"
        "window.EventSource=function(u,cfg){return new OrigES(rw(u),cfg);};"
        "window.EventSource.prototype=OrigES.prototype;"
        "}"
        'document.addEventListener("click",function(e){'
        'var a=e.target&&e.target.closest?e.target.closest("a[href]"):null;'
        'if(!a||e.defaultPrevented||a.target==="_blank"||a.hasAttribute("download"))return;'
        'var h=a.getAttribute("href");'
        'if(h&&h.startsWith("/")&&!h.startsWith("//")&&!h.startsWith(B+"/")&&h!==B){'
        'a.setAttribute("href",B+h);'
        "}"
        "},true);"
        "})();"
        "</script>"
    )


def _rewrite_root_path(url: str, slug: str) -> str:
    base = f"/apps/{slug}"
    if not url.startswith("/") or url.startswith("//"):
        return url
    if url == base or url.startswith(f"{base}/") or url.startswith(f"{base}?"):
        return url
    return f"{base}{url}"


def rewrite_html(html_text: str, slug: str) -> str:
    """Rewrite root-relative attributes and inject the subpath runtime shim into HTML."""
    def _sub_attr(match: re.Match[str]) -> str:
        url = match.group("url")
        rewritten = _rewrite_root_path(url, slug)
        return f"{match.group('attr')}{match.group('quote')}{rewritten}{match.group('quote')}"

    rewritten_html = _HTML_ATTR_RE.sub(_sub_attr, html_text)
    shim = build_subpath_shim(slug)

    head_match = _HEAD_TAG_RE.search(rewritten_html)
    if head_match:
        idx = head_match.end()
        return rewritten_html[:idx] + shim + rewritten_html[idx:]
    return shim + rewritten_html


def rewrite_css(css_text: str, slug: str) -> str:
    """Rewrite root-relative ``url(/...)`` references in CSS."""
    def _sub_css(match: re.Match[str]) -> str:
        url = match.group("url")
        rewritten = _rewrite_root_path(url, slug)
        q = match.group("quote")
        return f"url({q}{rewritten}{q})"

    return _CSS_URL_RE.sub(_sub_css, css_text)


def rewrite_location(location: str, slug: str, req_host: str) -> str:
    """Rewrite ``3xx`` ``Location`` headers to stay under ``/apps/<slug>``."""
    if location.startswith("/") and not location.startswith("//"):
        return _rewrite_root_path(location, slug)

    parsed = urlsplit(location)
    internal_host = f"{slug}.internal.agentcloud"
    if parsed.scheme in {"http", "https"} and parsed.netloc in {req_host, internal_host}:
        new_path = _rewrite_root_path(parsed.path or "/", slug)
        return urlunsplit((parsed.scheme, req_host, new_path, parsed.query, parsed.fragment))
    return location


def rewrite_set_cookie(cookie_header: str, slug: str) -> str:
    """Scope ``Path=/`` cookies to ``Path=/apps/<slug>`` to isolate apps."""
    return _COOKIE_PATH_RE.sub(rf"\1/apps/{slug}", cookie_header)


def _should_redirect_referer_navigation(request: Request, path: str) -> bool:
    if request.headers.get("x-agentcloud-from-referer") != "1":
        return False
    if request.method not in {"GET", "HEAD"}:
        return False
    accept = request.headers.get("accept", "").lower()
    if "text/html" not in accept:
        return False
    clean_path = path.lstrip("/")
    if clean_path.startswith(("_next/", "api/", "static/", "assets/", "favicon")):
        return False
    return True


async def proxy_app_request(
    slug: str,
    path: str,
    request: Request,
    *,
    traefik_base_url: str = "http://traefik:80",
) -> Response:
    """Forward an HTTP request for ``/apps/<slug>/<path>`` to the running app container."""
    validate_slug(slug)

    running = [
        a for a in request.app.state.deployer.list_apps()
        if a.get("slug") == slug and a.get("status") == "running" and a.get("port")
    ]
    if not running:
        raise HTTPException(status_code=404, detail=f"App '{slug}' is not running")

    if _should_redirect_referer_navigation(request, path):
        suffix = f"/{path.lstrip('/')}" if path else "/"
        qs = f"?{request.url.query}" if request.url.query else ""
        return Response(status_code=307, headers={"Location": f"/apps/{slug}{suffix}{qs}"})

    upstream_path = f"/{path.lstrip('/')}" if path else "/"
    qs = f"?{request.url.query}" if request.url.query else ""
    upstream_url = f"{traefik_base_url}{upstream_path}{qs}"

    orig_host = request.headers.get("host", "localhost")
    fwd_headers: dict[str, str] = {}
    for k, v in request.headers.items():
        kl = k.lower()
        if kl in _HOP_BY_HOP_HEADERS or kl in {"host", "accept-encoding", "x-agentcloud-from-referer"}:
            continue
        fwd_headers[k] = v

    fwd_headers["Host"] = f"{slug}.internal.agentcloud"
    fwd_headers["Accept-Encoding"] = "identity"
    fwd_headers["X-Forwarded-Host"] = orig_host
    fwd_headers["X-Forwarded-Prefix"] = f"/apps/{slug}"

    body = await request.body()

    def _do_request() -> requests.Response:
        return _SESSION.request(
            method=request.method,
            url=upstream_url,
            headers=fwd_headers,
            data=body if body else None,
            allow_redirects=False,
            timeout=60,
        )

    try:
        upstream_resp = await asyncio.to_thread(_do_request)
    except requests.RequestException as exc:
        logger.warning("Proxy request to %s failed: %s", slug, exc)
        raise HTTPException(status_code=502, detail=f"Upstream app '{slug}' unreachable") from exc

    resp_headers: list[tuple[str, str]] = []
    content_type = upstream_resp.headers.get("content-type", "")
    ct_lower = content_type.lower()

    # Preserve multi-value Set-Cookie headers when available
    raw_headers = getattr(upstream_resp.raw, "headers", None)
    if raw_headers is not None and hasattr(raw_headers, "getlist"):
        items = list(raw_headers.items())
    else:
        items = list(upstream_resp.headers.items())

    for k, v in items:
        kl = k.lower()
        if kl in _HOP_BY_HOP_HEADERS:
            continue
        if kl == "location":
            v = rewrite_location(v, slug, orig_host)
        elif kl == "set-cookie":
            v = rewrite_set_cookie(v, slug)
        resp_headers.append((k, v))

    content = upstream_resp.content
    if "text/html" in ct_lower:
        encoding = upstream_resp.encoding or "utf-8"
        text = content.decode(encoding, errors="replace")
        content = rewrite_html(text, slug).encode("utf-8")
    elif "text/css" in ct_lower:
        encoding = upstream_resp.encoding or "utf-8"
        text = content.decode(encoding, errors="replace")
        content = rewrite_css(text, slug).encode("utf-8")

    response = Response(
        content=content,
        status_code=upstream_resp.status_code,
        media_type=content_type or None,
    )
    for k, v in resp_headers:
        if k.lower() == "content-type":
            continue
        response.headers.append(k, v)
    return response
