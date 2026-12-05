"""Unit tests for control-plane Origin/Referer/CSRF hardening and host-only cookies."""

from __future__ import annotations

import sys
from pathlib import Path

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from config import settings  # noqa: E402
from main import app  # noqa: E402


def test_app_origin_and_referer_rejected_on_state_changing_endpoints():
    client = TestClient(app, base_url=f"https://{settings.CONTROL_PLANE_HOST}")
    app_origin = f"https://paypal-213c02.{settings.APPS_DOMAIN}"

    r_orig = client.post(
        "/deployments/nonexistent/suspend",
        json={"suspended": True},
        headers={"Origin": app_origin},
    )
    assert r_orig.status_code == 403

    r_ref = client.post(
        "/deployments/nonexistent/suspend",
        json={"suspended": True},
        headers={"Referer": f"{app_origin}/dashboard"},
    )
    assert r_ref.status_code == 403


def test_cors_does_not_allow_wildcard_or_app_origins():
    client = TestClient(app, base_url=f"https://{settings.CONTROL_PLANE_HOST}")
    app_origin = f"https://paypal-213c02.{settings.APPS_DOMAIN}"
    r = client.options(
        "/deployments/slugs/check",
        headers={
            "Origin": app_origin,
            "Access-Control-Request-Method": "POST",
        },
    )
    assert r.headers.get("access-control-allow-origin") != "*"
    assert r.headers.get("access-control-allow-origin") != app_origin


def test_csrf_required_for_cookie_auth_state_changes():
    client = TestClient(app, base_url=f"https://{settings.CONTROL_PLANE_HOST}")
    csrf_resp = client.get("/auth/csrf")
    assert csrf_resp.status_code == 200
    token = csrf_resp.json()["csrf_token"]

    # Simulate cookie auth without CSRF header -> 403
    client.cookies.set("agentcloud_session_token", "fake-session")
    r_missing = client.post("/deployments/nonexistent/suspend", json={"suspended": True})
    assert r_missing.status_code == 403
    assert "CSRF" in r_missing.json()["detail"]

    # With matching CSRF header -> passes CSRF guard (reaches auth/401 instead of 403)
    r_valid = client.post(
        "/deployments/nonexistent/suspend",
        json={"suspended": True},
        headers={"X-CSRF-Token": token},
    )
    assert r_valid.status_code == 401
