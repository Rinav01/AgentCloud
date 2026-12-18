from __future__ import annotations

import asyncio
import socket
import uuid
from unittest.mock import patch

from fastapi.testclient import TestClient
import httpx
import pytest

from main import app
from services import preview_preflight
from services.preview_preflight import (
    check_deployment_preview_preflight,
    clear_preflight_cache,
)


def _mock_dns_factory(mapping: dict[str, str]):
    def _fake_getaddrinfo(host: str, port: int, *args, **kwargs):
        ip = mapping.get(host.lower().rstrip("."), "93.184.216.34")
        if ip == "GAIERROR":
            raise socket.gaierror(socket.EAI_NONAME, "Name or service not known")
        family = socket.AF_INET6 if ":" in ip else socket.AF_INET
        sockaddr = (ip, port, 0, 0) if family == socket.AF_INET6 else (ip, port)
        return [(family, socket.SOCK_STREAM, 6, "", sockaddr)]

    return _fake_getaddrinfo


@pytest.fixture(autouse=True)
def _reset_cache():
    clear_preflight_cache()
    yield
    clear_preflight_cache()


def test_allows_iframe_when_no_blocking_headers():
    transport = httpx.MockTransport(lambda req: httpx.Response(200))

    async def _run():
        with patch("services.preview_preflight.socket.getaddrinfo", _mock_dns_factory({})):
            async with httpx.AsyncClient(transport=transport, follow_redirects=False) as client:
                return await check_deployment_preview_preflight(
                    deployment_id="dep-ok",
                    url="https://watchtower.example.com/",
                    deployment_state="LIVE",
                    dashboard_origin="https://dashboard.example.com",
                    client=client,
                )

    res = asyncio.run(_run())
    assert res.status == "allowed"
    assert res.embeddable is True
    assert res.reason == "embed_allowed"
    assert res.http_status == 200


def test_blocks_x_frame_options_deny():
    transport = httpx.MockTransport(
        lambda req: httpx.Response(200, headers={"X-Frame-Options": "DENY"})
    )

    async def _run():
        with patch("services.preview_preflight.socket.getaddrinfo", _mock_dns_factory({})):
            async with httpx.AsyncClient(transport=transport, follow_redirects=False) as client:
                return await check_deployment_preview_preflight(
                    deployment_id="dep-deny",
                    url="https://paypal.example.com/",
                    deployment_state="LIVE",
                    dashboard_origin="http://localhost:3000",
                    client=client,
                )

    res = asyncio.run(_run())
    assert res.status == "blocked"
    assert res.embeddable is False
    assert res.reason == "x_frame_options_deny"
    assert res.x_frame_options == "DENY"


def test_blocks_x_frame_options_sameorigin():
    transport = httpx.MockTransport(
        lambda req: httpx.Response(200, headers={"X-Frame-Options": "SAMEORIGIN"})
    )

    async def _run():
        with patch("services.preview_preflight.socket.getaddrinfo", _mock_dns_factory({})):
            async with httpx.AsyncClient(transport=transport, follow_redirects=False) as client:
                return await check_deployment_preview_preflight(
                    deployment_id="dep-same",
                    url="https://app.example.com/",
                    deployment_state="RUNNING",
                    dashboard_origin="http://localhost:3000",
                    client=client,
                )

    res = asyncio.run(_run())
    assert res.status == "blocked"
    assert res.embeddable is False
    assert res.reason == "x_frame_options_sameorigin"
    assert res.x_frame_options == "SAMEORIGIN"


@pytest.mark.parametrize(
    "csp_header",
    [
        "default-src 'self'; frame-ancestors 'none'",
        "frame-ancestors 'self'",
        "frame-ancestors https://other-console.example.org",
    ],
)
def test_blocks_restrictive_csp_frame_ancestors(csp_header: str):
    transport = httpx.MockTransport(
        lambda req: httpx.Response(200, headers={"Content-Security-Policy": csp_header})
    )

    async def _run():
        with patch("services.preview_preflight.socket.getaddrinfo", _mock_dns_factory({})):
            async with httpx.AsyncClient(transport=transport, follow_redirects=False) as client:
                return await check_deployment_preview_preflight(
                    deployment_id="dep-csp",
                    url="https://app.example.com/",
                    deployment_state="LIVE",
                    dashboard_origin="https://console.agentcloud.dev",
                    client=client,
                )

    res = asyncio.run(_run())
    assert res.status == "blocked"
    assert res.embeddable is False
    assert res.reason == "csp_frame_ancestors_blocked"
    assert res.frame_ancestors is not None


@pytest.mark.parametrize(
    "csp_header",
    [
        "frame-ancestors *",
        "frame-ancestors https://*.agentcloud.dev https://other.example.com",
        "frame-ancestors https://console.agentcloud.dev",
    ],
)
def test_allows_permissive_csp_frame_ancestors(csp_header: str):
    transport = httpx.MockTransport(
        lambda req: httpx.Response(200, headers={"Content-Security-Policy": csp_header})
    )

    async def _run():
        with patch("services.preview_preflight.socket.getaddrinfo", _mock_dns_factory({})):
            async with httpx.AsyncClient(transport=transport, follow_redirects=False) as client:
                return await check_deployment_preview_preflight(
                    deployment_id="dep-csp-ok",
                    url="https://app.example.com/",
                    deployment_state="LIVE",
                    dashboard_origin="https://console.agentcloud.dev",
                    client=client,
                )

    res = asyncio.run(_run())
    assert res.status == "allowed"
    assert res.embeddable is True
    assert res.reason == "embed_allowed"


def test_head_405_falls_back_to_streaming_get_without_downloading_body():
    methods: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        methods.append(req.method)
        if req.method == "HEAD":
            return httpx.Response(405)
        return httpx.Response(
            200,
            headers={"X-Frame-Options": "DENY"},
            content=b"ignored large payload",
        )

    transport = httpx.MockTransport(handler)

    async def _run():
        with patch("services.preview_preflight.socket.getaddrinfo", _mock_dns_factory({})):
            async with httpx.AsyncClient(transport=transport, follow_redirects=False) as client:
                return await check_deployment_preview_preflight(
                    deployment_id="dep-head-fallback",
                    url="https://app.example.com/",
                    deployment_state="LIVE",
                    dashboard_origin="http://localhost:3000",
                    client=client,
                )

    res = asyncio.run(_run())
    assert methods == ["HEAD", "GET"]
    assert res.status == "blocked"
    assert res.embeddable is False
    assert res.reason == "x_frame_options_deny"


def test_follows_redirects_to_final_public_url_and_evaluates_final_headers():
    def handler(req: httpx.Request) -> httpx.Response:
        if str(req.url) == "https://entry.example.com/":
            return httpx.Response(302, headers={"Location": "https://final.example.com/home"})
        return httpx.Response(200, headers={"X-Frame-Options": "SAMEORIGIN"})

    transport = httpx.MockTransport(handler)

    async def _run():
        with patch("services.preview_preflight.socket.getaddrinfo", _mock_dns_factory({})):
            async with httpx.AsyncClient(transport=transport, follow_redirects=False) as client:
                return await check_deployment_preview_preflight(
                    deployment_id="dep-redir",
                    url="https://entry.example.com/",
                    deployment_state="LIVE",
                    dashboard_origin="http://localhost:3000",
                    client=client,
                )

    res = asyncio.run(_run())
    assert res.status == "blocked"
    assert res.embeddable is False
    assert res.reason == "x_frame_options_sameorigin"
    assert res.final_url == "https://final.example.com/home"


@pytest.mark.parametrize(
    "bad_url",
    [
        "http://127.0.0.1:8000/",
        "http://localhost:3000/",
        "http://169.254.169.254/latest/meta-data/",
        "http://internal.service.local/",
    ],
)
def test_ssrf_blocks_direct_private_or_internal_targets(bad_url: str):
    called = False

    def handler(req: httpx.Request) -> httpx.Response:
        nonlocal called
        called = True
        return httpx.Response(200)

    transport = httpx.MockTransport(handler)

    async def _run():
        with patch(
            "services.preview_preflight.socket.getaddrinfo",
            _mock_dns_factory({"internal.service.local": "10.0.0.15"}),
        ):
            async with httpx.AsyncClient(transport=transport, follow_redirects=False) as client:
                return await check_deployment_preview_preflight(
                    deployment_id="dep-ssrf",
                    url=bad_url,
                    deployment_state="LIVE",
                    client=client,
                )

    res = asyncio.run(_run())
    assert called is False
    assert res.status == "unknown"
    assert res.embeddable is False
    assert res.reason == "ssrf_blocked"


def test_ssrf_blocks_redirect_into_private_network():
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.host == "public.example.com":
            return httpx.Response(302, headers={"Location": "http://192.168.1.10/admin"})
        raise AssertionError("Should never request private redirect target")

    transport = httpx.MockTransport(handler)

    async def _run():
        with patch("services.preview_preflight.socket.getaddrinfo", _mock_dns_factory({})):
            async with httpx.AsyncClient(transport=transport, follow_redirects=False) as client:
                return await check_deployment_preview_preflight(
                    deployment_id="dep-ssrf-redir",
                    url="https://public.example.com/",
                    deployment_state="LIVE",
                    client=client,
                )

    res = asyncio.run(_run())
    assert res.status == "unknown"
    assert res.embeddable is False
    assert res.reason == "ssrf_blocked"


def test_unreachable_timeout_and_http_error_return_unknown_never_embeddable():
    def connect_err(req: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("Connection refused", request=req)

    def read_timeout(req: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("Timed out", request=req)

    def server_err(req: httpx.Request) -> httpx.Response:
        return httpx.Response(502)

    async def _run(handler):
        with patch("services.preview_preflight.socket.getaddrinfo", _mock_dns_factory({})):
            async with httpx.AsyncClient(
                transport=httpx.MockTransport(handler), follow_redirects=False
            ) as client:
                return await check_deployment_preview_preflight(
                    deployment_id=uuid.uuid4().hex,
                    url="https://down.example.com/",
                    deployment_state="LIVE",
                    client=client,
                )

    res_conn = asyncio.run(_run(connect_err))
    assert res_conn.status == "unknown" and res_conn.embeddable is False and res_conn.reason == "network_error"

    res_timeout = asyncio.run(_run(read_timeout))
    assert res_timeout.status == "unknown" and res_timeout.embeddable is False and res_timeout.reason == "timeout"

    res_http = asyncio.run(_run(server_err))
    assert (
        res_http.status == "unknown"
        and res_http.embeddable is False
        and res_http.reason == "http_error"
        and res_http.http_status == 502
    )


def test_cache_hit_invalidation_on_updated_at_and_manual_refresh():
    calls = 0

    def handler(req: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(200)

    transport = httpx.MockTransport(handler)

    async def _run():
        with patch("services.preview_preflight.socket.getaddrinfo", _mock_dns_factory({})):
            async with httpx.AsyncClient(transport=transport, follow_redirects=False) as client:
                r1 = await check_deployment_preview_preflight(
                    deployment_id="dep-cache",
                    url="https://cache.example.com/",
                    deployment_state="LIVE",
                    updated_at="2026-12-14T00:00:00Z",
                    client=client,
                )
                r2 = await check_deployment_preview_preflight(
                    deployment_id="dep-cache",
                    url="https://cache.example.com/",
                    deployment_state="LIVE",
                    updated_at="2026-12-14T00:00:00Z",
                    client=client,
                )
                r3 = await check_deployment_preview_preflight(
                    deployment_id="dep-cache",
                    url="https://cache.example.com/",
                    deployment_state="LIVE",
                    updated_at="2026-12-14T01:00:00Z",
                    client=client,
                )
                r4 = await check_deployment_preview_preflight(
                    deployment_id="dep-cache",
                    url="https://cache.example.com/",
                    deployment_state="LIVE",
                    updated_at="2026-12-14T01:00:00Z",
                    refresh=True,
                    client=client,
                )
                return r1, r2, r3, r4

    r1, r2, r3, r4 = asyncio.run(_run())
    assert calls == 3
    assert r1.cached is False
    assert r2.cached is True
    assert r3.cached is False
    assert r4.cached is False


def _register_and_login(client: TestClient, email: str) -> str:
    reg = client.post(
        "/api/auth/register",
        json={"email": email, "username": email.split("@")[0], "password": "DemoPass123!"},
    )
    assert reg.status_code in (200, 201), reg.text
    login = client.post(
        "/api/auth/login",
        json={"email": email, "password": "DemoPass123!"},
    )
    assert login.status_code == 200, login.text
    return login.json()["access_token"]


def test_route_enforces_auth_ownership_and_returns_preflight_payload():
    client = TestClient(app)
    suffix = uuid.uuid4().hex[:8]
    token_owner = _register_and_login(client, f"pf_owner_{suffix}@example.com")
    token_other = _register_and_login(client, f"pf_other_{suffix}@example.com")

    orch = client.post(
        "/deployments/orchestrate",
        headers={"Authorization": f"Bearer {token_owner}"},
        json={
            "repository": {"full_name": "agentcloud/demo-fastapi"},
            "access_token": "dummy-token",
            "target_revision": "main",
            "require_manual_approval": False,
        },
    )
    assert orch.status_code == 202, orch.text
    dep_id = orch.json()["deployment_id"]

    # Unauthenticated -> 401
    unauth = TestClient(app).get(f"/deployments/{dep_id}/preview-preflight")
    assert unauth.status_code == 401

    # Different user -> 404
    other_resp = client.get(
        f"/deployments/{dep_id}/preview-preflight",
        headers={"Authorization": f"Bearer {token_other}"},
    )
    assert other_resp.status_code == 404

    # Owner -> 200 with structured preflight result
    async def _fake_preflight(**kwargs):
        return preview_preflight.PreviewPreflightResult(
            deployment_id=kwargs["deployment_id"],
            url="https://paypal-1d62f7.kiitroboticsociety.in",
            final_url="https://paypal-1d62f7.kiitroboticsociety.in/",
            status="blocked",
            embeddable=False,
            reason="x_frame_options_deny",
            detail="The deployed application sets X-Frame-Options: DENY and forbids embedded previews.",
            http_status=200,
            x_frame_options="DENY",
            frame_ancestors=None,
            checked_at="2026-12-14T12:00:00+00:00",
            cached=False,
        )

    with patch("deployment_routes.check_deployment_preview_preflight", side_effect=_fake_preflight):
        ok_resp = client.get(
            f"/deployments/{dep_id}/preview-preflight",
            headers={"Authorization": f"Bearer {token_owner}"},
        )
    assert ok_resp.status_code == 200
    payload = ok_resp.json()
    assert payload["deployment_id"] == dep_id
    assert payload["status"] == "blocked"
    assert payload["embeddable"] is False
    assert payload["reason"] == "x_frame_options_deny"
    assert payload["x_frame_options"] == "DENY"
