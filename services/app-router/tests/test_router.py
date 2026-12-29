"""Unit tests for the dedicated AgentCloud app-router."""

from __future__ import annotations

import asyncio
import gzip
import json
import sys
from pathlib import Path

import aiohttp
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import router  # noqa: E402
from router import (  # noqa: E402
    RouteTable,
    create_control_app,
    create_public_app,
    extract_slug_from_host,
    strip_set_cookie_domain,
)
from settings import RouterSettings  # noqa: E402

SETTINGS = RouterSettings(
    apps_domain="kiitroboticsociety.in",
    control_plane_host="agentcloud.kiitroboticsociety.in",
    control_token="secret-token",
    upstream_timeout_seconds=1.0,
    keepalive_interval_seconds=0.1,
)


def test_extract_slug_from_host():
    assert extract_slug_from_host("paypal-9e4dfa.kiitroboticsociety.in", "kiitroboticsociety.in", "agentcloud.kiitroboticsociety.in") == "paypal-9e4dfa"
    assert extract_slug_from_host("paypal-9e4dfa.kiitroboticsociety.in:8081", "kiitroboticsociety.in", "agentcloud.kiitroboticsociety.in") == "paypal-9e4dfa"
    assert extract_slug_from_host("agentcloud.kiitroboticsociety.in", "kiitroboticsociety.in", "agentcloud.kiitroboticsociety.in") is None
    assert extract_slug_from_host("a.b.kiitroboticsociety.in", "kiitroboticsociety.in", "agentcloud.kiitroboticsociety.in") is None
    assert extract_slug_from_host("kiitroboticsociety.in", "kiitroboticsociety.in", "agentcloud.kiitroboticsociety.in") is None
    assert extract_slug_from_host("evil.com", "kiitroboticsociety.in", "agentcloud.kiitroboticsociety.in") is None


def test_strip_set_cookie_domain():
    assert strip_set_cookie_domain("sid=abc; Path=/; Domain=.kiitroboticsociety.in; HttpOnly") == "sid=abc; Path=/; HttpOnly"
    assert strip_set_cookie_domain("sid=abc; Domain=kiitroboticsociety.in") == "sid=abc"


@pytest.mark.asyncio
async def test_unknown_slug_and_control_plane_return_friendly_404():
    table = RouteTable()
    app = create_public_app(SETTINGS, table)
    async with TestClient(TestServer(app)) as client:
        r1 = await client.get("/", headers={"Host": "unknown-123.kiitroboticsociety.in"})
        assert r1.status == 404
        body1 = await r1.text()
        assert "This app doesn't exist or is not running" in body1
        assert "Request ID:" in body1
        assert "Report abuse" in body1

        r2 = await client.get("/", headers={"Host": "agentcloud.kiitroboticsociety.in"})
        assert r2.status == 404


@pytest.mark.asyncio
async def test_proxy_forwards_headers_strips_cookie_domain_and_preserves_body():
    async def upstream_handler(request: web.Request) -> web.Response:
        if request.path == "/echo-headers":
            return web.json_response({
                "host": request.headers.get("Host"),
                "xfh": request.headers.get("X-Forwarded-Host"),
                "xfp": request.headers.get("X-Forwarded-Proto"),
                "xff": request.headers.get("X-Forwarded-For"),
            })
        if request.path == "/gzip":
            payload = gzip.compress(b"hello-unmodified-gzip")
            return web.Response(body=payload, headers={"Content-Encoding": "gzip", "Content-Type": "text/plain"})
        resp = web.Response(text="<html><body>ok</body></html>", content_type="text/html")
        resp.headers.add("Set-Cookie", "a=1; Path=/; Domain=kiitroboticsociety.in; HttpOnly")
        return resp

    upstream = web.Application()
    upstream.router.add_route("*", "/{tail:.*}", upstream_handler)
    async with TestServer(upstream) as up_srv:
        table = RouteTable()
        table.upsert("demo-1", up_srv.host, up_srv.port)
        app = create_public_app(SETTINGS, table)
        async with TestClient(TestServer(app)) as client:
            r_hdr = await client.get(
                "/echo-headers",
                headers={"Host": "demo-1.kiitroboticsociety.in", "CF-Connecting-IP": "203.0.113.5"},
            )
            assert r_hdr.status == 200
            data = await r_hdr.json()
            assert data["host"] == "demo-1.kiitroboticsociety.in"
            assert data["xfh"] == "demo-1.kiitroboticsociety.in"
            assert data["xfp"] == "https"
            assert data["xff"] == "203.0.113.5"

            r_html = await client.get("/", headers={"Host": "demo-1.kiitroboticsociety.in"})
            assert r_html.status == 200
            assert await r_html.text() == "<html><body>ok</body></html>"
            assert "Domain=" not in r_html.headers.get("Set-Cookie", "")
            assert r_html.headers.get("X-Content-Type-Options") == "nosniff"
            assert r_html.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"

            r_gz = await client.get("/gzip", headers={"Host": "demo-1.kiitroboticsociety.in"}, auto_decompress=False)
            assert r_gz.status == 200
            assert r_gz.headers.get("Content-Encoding") == "gzip"
            raw = await r_gz.read()
            assert gzip.decompress(raw) == b"hello-unmodified-gzip"


@pytest.mark.asyncio
async def test_upstream_down_502_and_timeout_504():
    async def slow_handler(_: web.Request) -> web.Response:
        await asyncio.sleep(2.0)
        return web.Response(text="too late")

    upstream = web.Application()
    upstream.router.add_get("/slow", slow_handler)
    async with TestServer(upstream) as up_srv:
        table = RouteTable()
        table.upsert("slow-app", up_srv.host, up_srv.port)
        table.upsert("dead-app", "127.0.0.1", 1)
        app = create_public_app(SETTINGS, table)
        async with TestClient(TestServer(app)) as client:
            r504 = await client.get("/slow", headers={"Host": "slow-app.kiitroboticsociety.in"})
            assert r504.status == 504
            assert "App timed out" in await r504.text()

            r502 = await client.get("/", headers={"Host": "dead-app.kiitroboticsociety.in"})
            assert r502.status == 502
            assert "App unavailable" in await r502.text()


@pytest.mark.asyncio
async def test_sse_keepalive_and_websocket_passthrough():
    async def sse_handler(request: web.Request) -> web.StreamResponse:
        resp = web.StreamResponse(status=200, headers={"Content-Type": "text/event-stream"})
        await resp.prepare(request)
        await resp.write(b"data: first\n\n")
        await asyncio.sleep(0.25)
        await resp.write(b"data: second\n\n")
        await resp.write_eof()
        return resp

    async def ws_handler(request: web.Request) -> web.WebSocketResponse:
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        async for msg in ws:
            if msg.type == aiohttp.WSMsgType.TEXT:
                await ws.send_str(f"echo:{msg.data}")
        return ws

    upstream = web.Application()
    upstream.router.add_get("/events", sse_handler)
    upstream.router.add_get("/ws", ws_handler)
    async with TestServer(upstream) as up_srv:
        table = RouteTable()
        table.upsert("stream-app", up_srv.host, up_srv.port)
        app = create_public_app(SETTINGS, table)
        async with TestClient(TestServer(app)) as client:
            r_sse = await client.get("/events", headers={"Host": "stream-app.kiitroboticsociety.in"})
            assert r_sse.status == 200
            body = await r_sse.text()
            assert "data: first" in body
            assert ": keepalive" in body
            assert "data: second" in body

            async with client.ws_connect("/ws", headers={"Host": "stream-app.kiitroboticsociety.in"}) as ws:
                await ws.send_str("ping-me")
                reply = await ws.receive_str()
                assert reply == "echo:ping-me"


@pytest.mark.asyncio
async def test_control_api_crud_and_suspend():
    table = RouteTable()
    ctrl = create_control_app(SETTINGS, table)
    async with TestClient(TestServer(ctrl)) as client:
        unauth = await client.get("/_router/routes")
        assert unauth.status == 401

        hdrs = {"Authorization": "Bearer secret-token"}
        put = await client.put("/_router/routes/demo-1", json={"upstream_host": "app-demo-1", "port": 3000}, headers=hdrs)
        assert put.status == 200
        assert table.get("demo-1").port == 3000

        susp = await client.post("/_router/routes/demo-1/suspend", json={"suspended": True}, headers=hdrs)
        assert susp.status == 200
        assert table.get("demo-1").suspended is True

        dele = await client.delete("/_router/routes/demo-1", headers=hdrs)
        assert dele.status == 200
        assert table.get("demo-1") is None


@pytest.mark.asyncio
async def test_100mb_upload_limit_configured_and_large_payload_streamed():
    async def upload_handler(request: web.Request) -> web.Response:
        total = 0
        async for chunk in request.content.iter_chunked(65536):
            total += len(chunk)
        return web.json_response({"bytes": total})

    upstream = web.Application(client_max_size=105 * 1024 * 1024)
    upstream.router.add_post("/upload", upload_handler)
    async with TestServer(upstream) as up_srv:
        table = RouteTable()
        table.upsert("upload-app", up_srv.host, up_srv.port)
        app = create_public_app(SETTINGS, table)
        assert SETTINGS.max_request_body_bytes == 100 * 1024 * 1024
        async with TestClient(TestServer(app)) as client:
            payload = b"x" * (5 * 1024 * 1024)  # 5 MB streaming upload check
            r = await client.post("/upload", data=payload, headers={"Host": "upload-app.kiitroboticsociety.in"})
            assert r.status == 200
            assert (await r.json())["bytes"] == len(payload)


@pytest.mark.asyncio
async def test_control_api_fails_closed_when_token_empty():
    empty_token_settings = RouterSettings(
        apps_domain="kiitroboticsociety.in",
        control_plane_host="agentcloud.kiitroboticsociety.in",
        control_token="",
    )
    table = RouteTable()
    ctrl = create_control_app(empty_token_settings, table)
    async with TestClient(TestServer(ctrl)) as client:
        hz = await client.get("/healthz")
        assert hz.status == 200
        routes = await client.get("/_router/routes")
        assert routes.status == 503


@pytest.mark.asyncio
async def test_upsert_route_rejects_ssrf_and_invalid_upstream_hosts():
    table = RouteTable()
    ctrl = create_control_app(SETTINGS, table)
    hdrs = {"Authorization": "Bearer secret-token"}
    async with TestClient(TestServer(ctrl)) as client:
        for bad_host in ("169.254.169.254", "8.8.8.8", "http://evil.com", "app-demo/path", "bad host"):
            resp = await client.put(
                "/_router/routes/demo-ssrf",
                json={"upstream_host": bad_host, "port": 3000},
                headers=hdrs,
            )
            assert resp.status == 400, f"Expected 400 for {bad_host}, got {resp.status}"

        ok = await client.put(
            "/_router/routes/demo-ok",
            json={"upstream_host": "172.24.0.5", "port": 3000},
            headers=hdrs,
        )
        assert ok.status == 200


def test_suspended_routes_persist_across_restart_and_rebuild(tmp_path):
    state_file = tmp_path / "routes_state.json"
    t1 = RouteTable(state_path=str(state_file))
    t1.upsert("app-a", "app-a", 3000)
    t1.suspend("app-a", True, actor="admin")
    assert state_file.exists()

    t2 = RouteTable(state_path=str(state_file))
    entry = t2.upsert("app-a", "app-a", 3000, actor="startup-rebuild")
    assert entry.suspended is True


def test_owner_cannot_lift_suspension_by_stopping_and_starting():
    table = RouteTable()
    table.upsert("app-a", "app-a", 3000)
    table.suspend("app-a", True)
    table.remove("app-a")  # what stopping the app does
    assert table.upsert("app-a", "app-a", 3000).suspended is True


@pytest.mark.asyncio
async def test_operator_can_unsuspend_a_stopped_app():
    table = RouteTable()
    table.upsert("app-a", "app-a", 3000)
    table.suspend("app-a", True)
    table.remove("app-a")
    hdrs = {"Authorization": "Bearer secret-token"}
    async with TestClient(TestServer(create_control_app(SETTINGS, table))) as client:
        resp = await client.post("/_router/routes/app-a/suspend", json={"suspended": False}, headers=hdrs)
        assert resp.status == 200
        missing = await client.post("/_router/routes/nope/suspend", json={"suspended": False}, headers=hdrs)
        assert missing.status == 404
    assert table.upsert("app-a", "app-a", 3000).suspended is False


def test_only_the_local_tunnel_may_name_the_visitor(tmp_path, monkeypatch):
    """Requests from cloudflared arrive from this container's own gateway; other containers don't."""
    table = tmp_path / "route"
    header = "Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\n"
    table.write_text(header + "eth0\t000018AC\t00000000\t0001\t0\t0\t0\t0000FFFF\n"
                     "eth0\t00000000\t010018AC\t0003\t0\t0\t0\t00000000\n", encoding="ascii")
    monkeypatch.setattr(router, "_ROUTE_TABLE", table)
    monkeypatch.setattr(router, "_gateway_cache", (0.0, None))
    assert router._is_loopback_or_tunnel("172.24.0.1")
    assert router._is_loopback_or_tunnel("127.0.0.1")
    for other in ("172.24.0.7", "172.25.0.1", "10.0.0.5", "", None, "nonsense"):
        assert not router._is_loopback_or_tunnel(other)

    monkeypatch.setattr(router, "_ROUTE_TABLE", tmp_path / "missing")
    monkeypatch.setattr(router, "_gateway_cache", (0.0, None))
    assert not router._is_loopback_or_tunnel("172.24.0.1")
