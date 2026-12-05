"""Unit tests for subpath-rewriting app proxy and pathprefix Traefik routing."""

from __future__ import annotations

from unittest.mock import MagicMock

from app_proxy import (
    build_subpath_shim,
    rewrite_css,
    rewrite_html,
    rewrite_location,
    rewrite_set_cookie,
)
from app_runtime import AppDeployer, LABEL_KIND, LABEL_PORT, LABEL_SLUG, validate_env
from settings import TesterSettings


def test_validate_env_strips_surrounding_quotes():
    cleaned = validate_env({
        "DATABASE_URL": '"postgresql://user:pass@host/db?sslmode=require"',
        "GEMINI_API_KEY": "'AIzaSyTestKey'",
        "PLAIN": "hello",
    })
    assert cleaned["DATABASE_URL"] == "postgresql://user:pass@host/db?sslmode=require"
    assert cleaned["GEMINI_API_KEY"] == "AIzaSyTestKey"
    assert cleaned["PLAIN"] == "hello"


def test_rewrite_html_injects_shim_and_prefixes_root_links():
    html = (
        '<html><head><link rel="stylesheet" href="/_next/static/a.css"></head>'
        '<body><a href="/command-center">Cmd</a><a href="/">Home</a>'
        '<a href="https://example.com">Ext</a><a href="//cdn.example.com/x.js">CDN</a>'
        '<img src="/vanta/logo.webp"></body></html>'
    )
    out = rewrite_html(html, "paypal-9e4dfa")
    assert 'data-agentcloud-subpath="paypal-9e4dfa"' in out
    assert 'href="/apps/paypal-9e4dfa/_next/static/a.css"' in out
    assert 'href="/apps/paypal-9e4dfa/command-center"' in out
    assert 'href="/apps/paypal-9e4dfa/"' in out
    assert 'src="/apps/paypal-9e4dfa/vanta/logo.webp"' in out
    # External and protocol-relative URLs untouched
    assert 'href="https://example.com"' in out
    assert 'href="//cdn.example.com/x.js"' in out
    # Shim appears inside <head>
    assert out.index("<head>") < out.index("data-agentcloud-subpath") < out.index("</head>")


def test_rewrite_css_prefixes_root_urls():
    css = "body{background:url(/vanta/bg.png)}@font-face{src:url('/_next/static/f.woff2')}a{background:url(https://x.com/a.png)}"
    out = rewrite_css(css, "paypal-9e4dfa")
    assert "url(/apps/paypal-9e4dfa/vanta/bg.png)" in out
    assert "url('/apps/paypal-9e4dfa/_next/static/f.woff2')" in out
    assert "url(https://x.com/a.png)" in out


def test_rewrite_location_and_set_cookie():
    assert rewrite_location("/login", "paypal-9e4dfa", "agentcloud.kiitroboticsociety.in") == "/apps/paypal-9e4dfa/login"
    assert rewrite_location("/apps/paypal-9e4dfa/ok", "paypal-9e4dfa", "agentcloud.kiitroboticsociety.in") == "/apps/paypal-9e4dfa/ok"
    assert (
        rewrite_location("https://agentcloud.kiitroboticsociety.in/dashboard?x=1", "paypal-9e4dfa", "agentcloud.kiitroboticsociety.in")
        == "https://agentcloud.kiitroboticsociety.in/apps/paypal-9e4dfa/dashboard?x=1"
    )
    assert rewrite_set_cookie("sid=abc; Path=/; HttpOnly", "paypal-9e4dfa") == "sid=abc; Path=/apps/paypal-9e4dfa; HttpOnly"


def test_build_subpath_shim_contains_history_and_fetch_patches():
    shim = build_subpath_shim("paypal-9e4dfa")
    assert 'var B="/apps/paypal-9e4dfa"' in shim
    assert "history.pushState" in shim
    assert "history.replaceState" in shim
    assert "window.fetch" in shim


def test_traefik_dynamic_config_pathprefix_routes_through_proxy_and_never_hijacks_root():
    c1 = MagicMock()
    c1.status = "running"
    c1.name = "app-paypal-9e4dfa"
    c1.labels = {LABEL_KIND: "app", LABEL_SLUG: "paypal-9e4dfa", LABEL_PORT: "3000"}

    c2 = MagicMock()
    c2.status = "running"
    c2.name = "app-archnet-frontend"
    c2.labels = {LABEL_KIND: "app", LABEL_SLUG: "archnet-frontend", LABEL_PORT: "3000"}

    client = MagicMock()
    client.containers.list.side_effect = lambda **kw: [c1, c2] if kw.get("filters", {}).get("label") else []

    settings = TesterSettings(apps_domain="agentcloud.kiitroboticsociety.in", apps_routing_mode="pathprefix")
    deployer = AppDeployer(lambda: client, settings)
    cfg = deployer.traefik_dynamic_config()

    routers = cfg["http"]["routers"]
    assert "apps-next-static-assets" not in routers
    assert routers["app-paypal-9e4dfa-path"]["service"] == "docker-tester-proxy"
    assert routers["app-archnet-frontend-path"]["service"] == "docker-tester-proxy"
    assert "!Path(`/`)" in routers["app-paypal-9e4dfa-referer"]["rule"]
    assert "!PathPrefix(`/apps/`)" in routers["app-paypal-9e4dfa-referer"]["rule"]
    assert routers["root-fallback"]["service"] == "platform-frontend"
