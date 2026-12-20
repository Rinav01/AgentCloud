"""Sign in with GitHub (/api/auth/github/*): state/CSRF, open-redirect guard, account resolution, session."""

from __future__ import annotations

import uuid
from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from config import settings
from main import app
from routers import auth_routes
from session_auth import COOKIE_NAME


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(settings, "GITHUB_LOGIN_CLIENT_ID", "Iv1.login-client")
    monkeypatch.setattr(settings, "GITHUB_LOGIN_CLIENT_SECRET", "login-secret")
    monkeypatch.setattr(settings, "GITHUB_LOGIN_REDIRECT_URI", None)
    monkeypatch.setattr(settings, "FRONTEND_URL", "https://cloud.example.com/projects/new")
    return TestClient(app, follow_redirects=False)


def _start(client, next_path: str | None = "/projects") -> tuple[str, str, str]:
    """Begin the flow; return (state, state_cookie_value, next_cookie_value)."""
    params = {"next": next_path} if next_path is not None else {}
    res = client.get("/api/auth/github/login", params=params)
    assert res.status_code == 302, res.text
    query = parse_qs(urlsplit(res.headers["location"]).query)
    state = query["state"][0]
    state_cookie = res.cookies.get(auth_routes.GITHUB_LOGIN_STATE_COOKIE)
    next_cookie = res.cookies.get(auth_routes.GITHUB_LOGIN_NEXT_COOKIE)
    return state, state_cookie, next_cookie


def _callback(client, state: str, cookies: dict[str, str], code: str = "gh-code"):
    cookie_header = "; ".join(f"{k}={v}" for k, v in cookies.items() if v is not None)
    return client.get(
        "/api/auth/github/callback",
        params={"code": code, "state": state},
        headers={"Cookie": cookie_header},
    )


class _MockGitHub:
    """Patch GitHub calls under both import names the backend uses (``github_auth`` / ``apps.backend.github_auth``)."""

    def __init__(self, gh_id: int, login: str, email: str | None):
        self.exchange = AsyncMock(return_value="gho_login_token")
        mocks = {
            "exchange_oauth_code": self.exchange,
            "get_authenticated_user": AsyncMock(return_value={"id": gh_id, "login": login}),
            "get_verified_primary_email": AsyncMock(return_value=email),
        }
        self._patches = [
            patch(f"{mod}.{name}", new=mock)
            for mod in ("github_auth", "apps.backend.github_auth")
            for name, mock in mocks.items()
        ]

    def __enter__(self):
        for p in self._patches:
            p.start()
        return self

    def __exit__(self, *exc):
        for p in reversed(self._patches):
            p.stop()


def _mock_github(gh_id: int, login: str, email: str | None) -> _MockGitHub:
    return _MockGitHub(gh_id, login, email)


def test_config_reports_enabled(client, monkeypatch):
    assert client.get("/api/auth/github/config").json() == {"enabled": True}
    monkeypatch.setattr(settings, "GITHUB_LOGIN_CLIENT_SECRET", None)
    assert client.get("/api/auth/github/config").json() == {"enabled": False}


def test_login_not_configured_redirects_to_login_page(client, monkeypatch):
    monkeypatch.setattr(settings, "GITHUB_LOGIN_CLIENT_ID", None)
    res = client.get("/api/auth/github/login")
    assert res.status_code == 302
    assert res.headers["location"] == "https://cloud.example.com/login?github_error=not_configured"


def test_login_redirects_to_github_with_state_scope_and_redirect_uri(client):
    res = client.get("/api/auth/github/login", params={"next": "/projects/abc"})
    assert res.status_code == 302
    loc = urlsplit(res.headers["location"])
    assert f"{loc.scheme}://{loc.netloc}{loc.path}" == f"{settings.GITHUB_WEB_URL}/login/oauth/authorize"
    q = parse_qs(loc.query)
    assert q["client_id"] == ["Iv1.login-client"]
    assert q["redirect_uri"] == ["https://cloud.example.com/api/auth/github/callback"]
    assert q["scope"] == ["read:user user:email"]
    assert res.cookies.get(auth_routes.GITHUB_LOGIN_STATE_COOKIE) == q["state"][0]
    assert res.cookies.get(auth_routes.GITHUB_LOGIN_NEXT_COOKIE).strip('"') == "/projects/abc"


@pytest.mark.parametrize("bad", ["//evil.com", "https://evil.com", "/\\evil.com", "projects", ""])
def test_next_path_rejects_open_redirects(bad):
    assert auth_routes._safe_next_path(bad) == "/projects"


def test_callback_creates_user_sets_session_and_redirects(client):
    gh_id = 900_000_000 + uuid.uuid4().int % 1_000_000
    state, state_cookie, next_cookie = _start(client, "/projects/new")
    with _mock_github(gh_id, f"octo-{gh_id}", f"octo-{gh_id}@example.com") as gh:
        res = _callback(
            client,
            state,
            {auth_routes.GITHUB_LOGIN_STATE_COOKIE: state_cookie, auth_routes.GITHUB_LOGIN_NEXT_COOKIE: next_cookie},
        )
    assert res.status_code == 302, res.text
    assert res.headers["location"] == "https://cloud.example.com/projects/new"
    assert gh.exchange.await_args.kwargs["client_id"] == "Iv1.login-client"
    assert gh.exchange.await_args.kwargs["redirect_uri"] == "https://cloud.example.com/api/auth/github/callback"

    token = res.cookies.get(COOKIE_NAME)
    assert token
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200, me.text
    assert me.json()["email"] == f"octo-{gh_id}@example.com"


def test_callback_second_login_reuses_same_user(client):
    gh_id = 910_000_000 + uuid.uuid4().int % 1_000_000
    ids = []
    for _ in range(2):
        state, state_cookie, _ = _start(client)
        with _mock_github(gh_id, f"repeat-{gh_id}", None):
            res = _callback(client, state, {auth_routes.GITHUB_LOGIN_STATE_COOKIE: state_cookie})
        assert res.status_code == 302
        assert res.headers["location"] == "https://cloud.example.com/projects"
        token = res.cookies.get(COOKIE_NAME)
        ids.append(client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).json()["id"])
    assert ids[0] == ids[1]


def test_callback_rejects_missing_or_mismatched_state(client):
    state, state_cookie, _ = _start(client)
    res = _callback(client, state, {})
    assert res.headers["location"] == "https://cloud.example.com/login?github_error=state_mismatch"

    state, _, _ = _start(client)
    res = _callback(client, state, {auth_routes.GITHUB_LOGIN_STATE_COOKIE: "forged.value"})
    assert res.headers["location"] == "https://cloud.example.com/login?github_error=state_mismatch"


def test_callback_rejects_replayed_state(client):
    gh_id = 920_000_000 + uuid.uuid4().int % 1_000_000
    state, state_cookie, _ = _start(client)
    cookies = {auth_routes.GITHUB_LOGIN_STATE_COOKIE: state_cookie}
    with _mock_github(gh_id, f"replay-{gh_id}", None):
        assert _callback(client, state, cookies).headers["location"] == "https://cloud.example.com/projects"
        again = _callback(client, state, cookies)
    assert again.headers["location"] == "https://cloud.example.com/login?github_error=state_mismatch"


def test_callback_user_cancel_on_github(client):
    res = client.get("/api/auth/github/callback", params={"error": "access_denied", "state": "x"})
    assert res.headers["location"] == "https://cloud.example.com/login?github_error=access_denied"


def test_callback_does_not_merge_into_unverified_password_account(client):
    suffix = uuid.uuid4().hex[:8]
    email = f"pw_{suffix}@example.com"
    reg = client.post(
        "/api/auth/register",
        json={"email": email, "username": f"pw_{suffix}", "password": "DemoPassword123!"},
    )
    assert reg.status_code in (200, 201), reg.text

    gh_id = 930_000_000 + uuid.uuid4().int % 1_000_000
    state, state_cookie, _ = _start(client)
    with _mock_github(gh_id, f"merge-{gh_id}", email):
        res = _callback(client, state, {auth_routes.GITHUB_LOGIN_STATE_COOKIE: state_cookie})
    assert res.headers["location"] == "https://cloud.example.com/login?github_error=link_required"
    assert COOKIE_NAME not in res.cookies


def test_login_hops_to_callback_host_when_browser_used_another_host(client):
    res = client.get(
        "/api/auth/github/login",
        params={"next": "/projects/abc"},
        headers={"x-forwarded-host": "127.0.0.1:3000"},
    )
    assert res.status_code == 302
    assert res.headers["location"] == (
        "https://cloud.example.com/api/auth/github/login?next=%2Fprojects%2Fabc&hop=1"
    )
    assert auth_routes.GITHUB_LOGIN_STATE_COOKIE not in res.cookies


def test_login_does_not_hop_on_callback_host_or_twice(client):
    for headers, params in (
        ({"x-forwarded-host": "cloud.example.com"}, {}),
        ({"x-forwarded-host": "127.0.0.1:3000"}, {"hop": 1}),  # loop guard
        ({}, {}),  # no forwarded host: unknown, never redirect on Host alone
    ):
        res = client.get("/api/auth/github/login", params=params, headers=headers)
        assert res.headers["location"].startswith(f"{settings.GITHUB_WEB_URL}/login/oauth/authorize?")
        assert res.cookies.get(auth_routes.GITHUB_LOGIN_STATE_COOKIE)


def test_login_hop_ignores_untrusted_next(client):
    res = client.get(
        "/api/auth/github/login",
        params={"next": "//evil.com"},
        headers={"x-forwarded-host": "evil.com"},
    )
    assert res.headers["location"] == "https://cloud.example.com/api/auth/github/login?next=%2Fprojects&hop=1"
