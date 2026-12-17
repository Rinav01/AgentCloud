"""Phase 1 security tests for HttpOnly opaque session cookies, CSRF/CORS, RBAC, and boot isolation."""

from __future__ import annotations

import subprocess
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import jwt
from fastapi.testclient import TestClient

from config import settings
from core.security import JWT_AUDIENCE, JWT_ISSUER, create_access_token, decode_access_token
from db_models import SessionRow
from dependencies import get_database
from main import app
from models.user import User
from session_auth import COOKIE_NAME, CSRF_COOKIE_NAME, set_session_cookies
from stores import hash_token


def _register_and_login(
    client: TestClient,
    *,
    is_superuser: bool = False,
) -> tuple[str, str, str, str]:
    suffix = uuid.uuid4().hex[:8]
    email = f"p1_{suffix}@example.com"
    username = f"p1_{suffix}"
    password = "StrongPassword123!"

    reg = client.post(
        "/api/auth/register",
        json={"email": email, "username": username, "password": password},
    )
    assert reg.status_code in (200, 201), reg.text
    user_id = reg.json()["id"]

    if is_superuser:
        with get_database().session() as s:
            u = s.query(User).filter(User.id == uuid.UUID(user_id)).one()
            u.is_superuser = True
            s.commit()

    login = client.post(
        "/api/auth/login",
        json={"email": email, "password": password},
    )
    assert login.status_code == 200, login.text
    return user_id, email, password, login.headers.get("set-cookie", "")


def test_login_sets_httponly_samesite_cookies_and_allows_cookie_only_auth():
    client = TestClient(app)
    _, email, _, _ = _register_and_login(client)

    # Cookie-only GET (no Authorization header)
    me = client.get("/api/auth/me")
    assert me.status_code == 200, me.text
    assert me.json()["email"] == email

    deps = client.get("/deployments")
    assert deps.status_code == 200

    prefs = client.get("/api/users/me/preferences")
    assert prefs.status_code == 200

    # Verify Set-Cookie attributes on fresh login
    login2 = client.post("/api/auth/login", json={"email": email, "password": "StrongPassword123!"})
    raw_cookies = login2.headers.get_list("set-cookie")
    joined = "\n".join(raw_cookies).lower()
    assert f"{COOKIE_NAME.lower()}=" in joined
    assert "httponly" in joined
    assert "samesite=lax" in joined
    assert "path=/" in joined
    assert "max-age=" in joined
    assert f"{CSRF_COOKIE_NAME.lower()}=" in joined


def test_production_cookie_uses_host_prefix_and_secure_flag(monkeypatch):
    from fastapi import Response
    import session_auth

    monkeypatch.setattr(session_auth._settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(session_auth, "COOKIE_NAME", "__Host-agentcloud_session_token")
    monkeypatch.setattr(session_auth, "CSRF_COOKIE_NAME", "__Host-agentcloud_csrf")

    resp = Response()
    session_auth.set_session_cookies(resp, "opaque-tok-123", "csrf-tok-123")
    raw_headers = "\n".join(resp.headers.getlist("set-cookie"))
    assert "__Host-agentcloud_session_token=opaque-tok-123" in raw_headers
    assert "HttpOnly" in raw_headers
    assert "Secure" in raw_headers
    assert "SameSite=lax" in raw_headers


def test_csrf_enforced_on_cookie_mutations_and_origin_referer():
    client = TestClient(app)
    _register_and_login(client)

    # Missing X-CSRF-Token -> 403
    no_csrf = client.patch("/api/users/me/preferences", json={"projects_sort": "name"})
    assert no_csrf.status_code == 403

    # Mismatched X-CSRF-Token -> 403
    bad_csrf = client.patch(
        "/api/users/me/preferences",
        json={"projects_sort": "name"},
        headers={"X-CSRF-Token": "wrong-token"},
    )
    assert bad_csrf.status_code == 403

    # Valid X-CSRF-Token -> 200
    csrf_val = client.cookies.get(CSRF_COOKIE_NAME)
    assert csrf_val
    ok_csrf = client.patch(
        "/api/users/me/preferences",
        json={"projects_sort": "name"},
        headers={"X-CSRF-Token": csrf_val},
    )
    assert ok_csrf.status_code == 200

    # Disallowed Origin -> 403
    bad_origin = client.patch(
        "/api/users/me/preferences",
        json={"projects_sort": "name"},
        headers={"X-CSRF-Token": csrf_val, "Origin": "https://evil.example.com"},
    )
    assert bad_origin.status_code == 403

    # Disallowed Referer without Origin -> 403
    bad_ref = client.patch(
        "/api/users/me/preferences",
        json={"projects_sort": "name"},
        headers={"X-CSRF-Token": csrf_val, "Referer": "https://evil.example.com/attack"},
    )
    assert bad_ref.status_code == 403


def test_logout_revokes_cookie_session_and_clears_cookies():
    client = TestClient(app)
    _register_and_login(client)
    old_cookie = client.cookies.get(COOKIE_NAME)
    csrf_val = client.cookies.get(CSRF_COOKIE_NAME)
    assert old_cookie and csrf_val

    out = client.post("/api/auth/logout", headers={"X-CSRF-Token": csrf_val})
    assert out.status_code == 200
    assert out.json() == {"status": "logged_out"}

    # Reusing the old cookie value in a fresh client must be rejected
    replay_client = TestClient(app)
    replay_client.cookies.set(COOKIE_NAME, old_cookie)
    assert replay_client.get("/api/auth/me").status_code == 401
    assert replay_client.get("/deployments").status_code == 401


def test_expired_session_rejected():
    client = TestClient(app)
    _register_and_login(client)
    token = client.cookies.get(COOKIE_NAME)
    assert token

    with get_database().session() as s:
        row = s.query(SessionRow).filter(SessionRow.token_hash == hash_token(token)).one()
        row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=5)
        s.commit()

    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/deployments").status_code == 401


def test_password_change_rotates_session_and_admin_deactivation_revokes():
    client = TestClient(app)
    user_id, email, old_password, _ = _register_and_login(client)
    old_cookie = client.cookies.get(COOKIE_NAME)
    csrf_val = client.cookies.get(CSRF_COOKIE_NAME)
    assert old_cookie and csrf_val

    # Change password -> rotates session cookie
    patch = client.patch(
        "/api/users/me",
        json={"current_password": old_password, "password": "NewStrongPassword456!"},
        headers={"X-CSRF-Token": csrf_val},
    )
    assert patch.status_code == 200, patch.text
    new_cookie = client.cookies.get(COOKIE_NAME)
    assert new_cookie and new_cookie != old_cookie

    # Old cookie is revoked
    old_client = TestClient(app)
    old_client.cookies.set(COOKIE_NAME, old_cookie)
    assert old_client.get("/api/auth/me").status_code == 401

    # New cookie still works
    assert client.get("/api/auth/me").status_code == 200

    # Admin deactivates user -> new cookie is immediately revoked
    admin_client = TestClient(app)
    _register_and_login(admin_client, is_superuser=True)
    admin_csrf = admin_client.cookies.get(CSRF_COOKIE_NAME)
    deact = admin_client.patch(
        f"/api/admin/users/{user_id}/status",
        json={"is_active": False},
        headers={"X-CSRF-Token": admin_csrf},
    )
    assert deact.status_code == 200, deact.text
    assert client.get("/api/auth/me").status_code == 401


def test_unauthorized_and_non_admin_rejected_on_admin_endpoints():
    anon = TestClient(app)
    assert anon.get("/api/admin/users").status_code == 401
    assert anon.get("/observability/server").status_code == 401

    non_admin = TestClient(app)
    _register_and_login(non_admin, is_superuser=False)
    assert non_admin.get("/api/admin/users").status_code == 403
    assert non_admin.get("/observability/server").status_code == 403

    admin = TestClient(app)
    _register_and_login(admin, is_superuser=True)
    assert admin.get("/api/admin/users").status_code == 200


def test_jwt_issuer_and_audience_enforced():
    valid = create_access_token("user-123")
    decoded = decode_access_token(valid)
    assert decoded is not None
    assert decoded["iss"] == JWT_ISSUER
    assert decoded["aud"] == JWT_AUDIENCE

    wrong_iss = jwt.encode(
        {
            "sub": "user-123",
            "iss": "evil-issuer",
            "aud": JWT_AUDIENCE,
            "exp": datetime.now(timezone.utc) + timedelta(minutes=5),
        },
        settings.JWT_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )
    assert decode_access_token(wrong_iss) is None

    wrong_aud = jwt.encode(
        {
            "sub": "user-123",
            "iss": JWT_ISSUER,
            "aud": "wrong-audience",
            "exp": datetime.now(timezone.utc) + timedelta(minutes=5),
        },
        settings.JWT_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )
    assert decode_access_token(wrong_aud) is None


def test_backend_main_imports_without_docker_sdk():
    repo_root = Path(__file__).resolve().parents[4]
    proc = subprocess.run(
        [
            sys.executable,
            "-c",
            "import sys; sys.modules['docker'] = None; sys.path.insert(0, 'apps/backend'); import main; print('OK')",
        ],
        cwd=str(repo_root),
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr
    assert "OK" in proc.stdout
