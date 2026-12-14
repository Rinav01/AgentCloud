from __future__ import annotations

import uuid
from fastapi.testclient import TestClient

from main import app


def test_post_auth_logout_requires_auth_and_revokes_active_jwt():
    client = TestClient(app)

    unauth = client.post("/api/auth/logout")
    assert unauth.status_code == 401

    suffix = uuid.uuid4().hex[:8]
    email = f"logout_test_{suffix}@example.com"
    password = "DemoPassword123!"

    reg = client.post(
        "/api/auth/register",
        json={"email": email, "username": f"logout_{suffix}", "password": password},
    )
    assert reg.status_code in (200, 201), reg.text

    login = client.post(
        "/api/auth/login",
        json={"email": email, "password": password},
    )
    assert login.status_code == 200, login.text
    token = login.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    me_before = client.get("/api/auth/me", headers=headers)
    assert me_before.status_code == 200

    logout_resp = client.post("/api/auth/logout", headers=headers)
    assert logout_resp.status_code == 200
    assert logout_resp.json() == {"status": "logged_out"}

    me_after = client.get("/api/auth/me", headers=headers)
    assert me_after.status_code == 401
