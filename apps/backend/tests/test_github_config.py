"""GitHub three-app separation: login app vs repository-access app, private-key handling, config checks.

All GitHub HTTP traffic is faked (``requests.request`` is replaced); no real credentials are used.
Every value below is a made-up sentinel, so tests can assert that no value ever leaks into a message.
"""

from __future__ import annotations

import asyncio
import logging
import os
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit

import jwt
import pytest
import requests
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

import env_validation
import github_app
import github_auth
from config import settings
from env_validation import assert_dev_github_separation, github_config_problems, warn_github_config
from main import app
from routers import auth_routes

APP_ID = "424242"
APP_CLIENT_ID = "Iv1.repo-app-client-SENTINEL"
APP_CLIENT_SECRET = "repo-app-secret-SENTINEL"
LOGIN_CLIENT_ID = "Iv1.login-app-client-SENTINEL"
LOGIN_CLIENT_SECRET = "login-app-secret-SENTINEL"
SENTINELS = (APP_CLIENT_SECRET, LOGIN_CLIENT_SECRET, "PEM-BODY-SENTINEL")


@pytest.fixture(scope="module")
def pem_bytes() -> bytes:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    return key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL, serialization.NoEncryption()
    )


@pytest.fixture
def pem_file(tmp_path, pem_bytes):
    path = tmp_path / "test-app.private-key.pem"
    path.write_bytes(pem_bytes)
    path.chmod(0o600)
    return path


@pytest.fixture
def two_apps(monkeypatch, pem_file):
    """Login app and repository-access app both configured, with distinct credentials."""
    for name, value in {
        "GITHUB_APP_ID": APP_ID,
        "GITHUB_CLIENT_ID": APP_CLIENT_ID,
        "GITHUB_CLIENT_SECRET": APP_CLIENT_SECRET,
        "GITHUB_PRIVATE_KEY": None,
        "GITHUB_PRIVATE_KEY_PATH": str(pem_file),
        "GITHUB_LOGIN_CLIENT_ID": LOGIN_CLIENT_ID,
        "GITHUB_LOGIN_CLIENT_SECRET": LOGIN_CLIENT_SECRET,
        "GITHUB_LOGIN_REDIRECT_URI": None,
        "FRONTEND_URL": "https://cloud.example.com/projects/new",
    }.items():
        monkeypatch.setattr(settings, name, value)


class FakeGitHub:
    """Stands in for ``requests.request``; records every call."""

    def __init__(self):
        self.calls: list[dict] = []

    def __call__(self, method, url, **kwargs):
        self.calls.append({"method": method, "url": url, **kwargs})
        res = requests.Response()
        res.status_code = 200
        if url.endswith("/login/oauth/access_token"):
            body = b'{"access_token": "ghu_fake_user_token"}'
        elif url.endswith("/user/emails"):
            body = b'[{"email": "octo@example.com", "primary": true, "verified": true}]'
        elif url.endswith("/user"):
            body = b'{"id": 98765, "login": "octo-config-test"}'
        elif url.endswith("/access_tokens"):
            body = b'{"token": "ghs_fake_installation_token", "expires_at": "2030-01-01T00:00:00Z"}'
        elif url.endswith("/installation/repositories"):
            body = b'{"repositories": []}'
        else:
            res.status_code = 404
            body = b"{}"
        res._content = body
        return res

    def token_exchanges(self) -> list[dict]:
        return [c for c in self.calls if c["url"].endswith("/login/oauth/access_token")]


@pytest.fixture
def fake_github(monkeypatch) -> FakeGitHub:
    fake = FakeGitHub()
    monkeypatch.setattr(requests, "request", fake)
    return fake


def _run(coro):
    return asyncio.run(coro)


# ---------------------------------------------------------------------------
# 1. exchange_oauth_code: no silent fallback to the repository-access app
# ---------------------------------------------------------------------------

def test_exchange_with_login_credentials_sends_only_login_app(two_apps, fake_github):
    _run(github_auth.exchange_oauth_code("code", client_id=LOGIN_CLIENT_ID, client_secret=LOGIN_CLIENT_SECRET))
    [call] = fake_github.token_exchanges()
    assert call["data"]["client_id"] == LOGIN_CLIENT_ID
    assert call["data"]["client_secret"] == LOGIN_CLIENT_SECRET


@pytest.mark.parametrize("cid,secret", [("", LOGIN_CLIENT_SECRET), (LOGIN_CLIENT_ID, ""), ("", "")])
def test_exchange_with_empty_login_credentials_fails_instead_of_using_app(two_apps, fake_github, cid, secret):
    with pytest.raises(github_auth.GitHubError) as exc:
        _run(github_auth.exchange_oauth_code("code", client_id=cid, client_secret=secret))
    assert fake_github.calls == []  # nothing was sent anywhere, least of all with the app's credentials
    assert "not configured" in str(exc.value)
    assert all(s not in str(exc.value) for s in SENTINELS)


def test_exchange_without_override_uses_repository_app(two_apps, fake_github):
    _run(github_auth.exchange_oauth_code("code"))
    [call] = fake_github.token_exchanges()
    assert call["data"]["client_id"] == APP_CLIENT_ID
    assert call["data"]["client_secret"] == APP_CLIENT_SECRET


def test_exchange_without_any_app_credentials_fails_safely(two_apps, fake_github, monkeypatch):
    monkeypatch.setattr(settings, "GITHUB_CLIENT_ID", None)
    monkeypatch.setattr(settings, "GITHUB_CLIENT_SECRET", None)
    with pytest.raises(github_auth.GitHubError):
        _run(github_auth.exchange_oauth_code("code"))
    assert fake_github.calls == []


# ---------------------------------------------------------------------------
# Login flow end to end (real exchange_oauth_code, fake GitHub)
# ---------------------------------------------------------------------------

def _login_round_trip(client):
    """Start the login, then call back with the state and cookies; return (start, start_query, callback)."""
    start = client.get("/api/auth/github/login", params={"next": "/projects"})
    assert start.status_code == 302
    query = parse_qs(urlsplit(start.headers["location"]).query)
    cookies = {
        auth_routes.GITHUB_LOGIN_STATE_COOKIE: start.cookies.get(auth_routes.GITHUB_LOGIN_STATE_COOKIE),
        auth_routes.GITHUB_LOGIN_NEXT_COOKIE: start.cookies.get(auth_routes.GITHUB_LOGIN_NEXT_COOKIE),
    }
    return start, query, client.get(
        "/api/auth/github/callback",
        params={"code": "gh-code", "state": query["state"][0]},
        headers={"Cookie": "; ".join(f"{k}={v}" for k, v in cookies.items())},
    )


def test_login_flow_uses_login_app_never_repository_app(two_apps, fake_github):
    client = TestClient(app, follow_redirects=False)
    _, query, res = _login_round_trip(client)

    assert query["client_id"] == [LOGIN_CLIENT_ID]
    assert query["redirect_uri"] == ["https://cloud.example.com/api/auth/github/callback"]
    assert res.status_code == 302 and "github_error" not in res.headers["location"]

    [exchange] = fake_github.token_exchanges()
    assert exchange["data"]["client_id"] == LOGIN_CLIENT_ID
    assert exchange["data"]["client_secret"] == LOGIN_CLIENT_SECRET
    assert APP_CLIENT_ID not in str(fake_github.calls) and APP_CLIENT_SECRET not in str(fake_github.calls)
    # Login only identifies the user: no installation token, no repository access.
    assert not any("/installation" in c["url"] or "/repos/" in c["url"] for c in fake_github.calls)


def test_login_not_configured_never_falls_back_to_repository_app(two_apps, fake_github, monkeypatch):
    monkeypatch.setattr(settings, "GITHUB_LOGIN_CLIENT_ID", None)
    monkeypatch.setattr(settings, "GITHUB_LOGIN_CLIENT_SECRET", None)
    client = TestClient(app, follow_redirects=False)
    start = client.get("/api/auth/github/login")
    assert "github_error=not_configured" in start.headers["location"]
    callback = client.get("/api/auth/github/callback", params={"code": "c", "state": "s"})
    assert "github_error=not_configured" in callback.headers["location"]
    assert fake_github.calls == []


# ---------------------------------------------------------------------------
# Repository access: installation tokens are signed with the repository app's ID and key
# ---------------------------------------------------------------------------

def test_installation_token_uses_repository_app_jwt(two_apps, fake_github, pem_bytes):
    _run(github_auth.get_installation_repositories(777))
    token_call = next(c for c in fake_github.calls if c["url"].endswith("/app/installations/777/access_tokens"))
    app_jwt = token_call["headers"]["Authorization"].removeprefix("Bearer ")
    public_key = serialization.load_pem_private_key(pem_bytes, password=None).public_key()
    claims = jwt.decode(app_jwt, public_key, algorithms=["RS256"])
    assert claims["iss"] == APP_ID
    assert LOGIN_CLIENT_ID not in str(fake_github.calls)
    # Read-only: the only non-GET request is the installation-token request itself.
    non_get = [c for c in fake_github.calls if c["method"] != "GET"]
    assert len(non_get) == 1 and non_get[0]["url"].endswith("/access_tokens")


# ---------------------------------------------------------------------------
# 3. Private-key loading: clear errors, never key material
# ---------------------------------------------------------------------------

def test_private_key_loads_from_path(two_apps, pem_bytes):
    assert github_app.load_private_key() == pem_bytes.decode()


def test_private_key_relative_path_resolves_like_before(two_apps, pem_file, monkeypatch):
    monkeypatch.chdir(pem_file.parent)
    monkeypatch.setattr(settings, "GITHUB_PRIVATE_KEY_PATH", pem_file.name)
    assert "PRIVATE KEY" in github_app.load_private_key()


def test_private_key_missing_file(two_apps, monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "GITHUB_PRIVATE_KEY_PATH", str(tmp_path / "absent.pem"))
    with pytest.raises(FileNotFoundError, match="not found"):
        github_app.load_private_key()


def test_private_key_not_a_pem_does_not_echo_contents(two_apps, monkeypatch, tmp_path):
    bogus = tmp_path / "bogus.pem"
    bogus.write_text("PEM-BODY-SENTINEL not a key")
    monkeypatch.setattr(settings, "GITHUB_PRIVATE_KEY_PATH", str(bogus))
    with pytest.raises(ValueError) as exc:
        github_app.load_private_key()
    assert "PEM-BODY-SENTINEL" not in str(exc.value)
    assert "GITHUB_PRIVATE_KEY_PATH" in str(exc.value)


@pytest.mark.skipif(os.geteuid() == 0, reason="root can read any file")
def test_private_key_unreadable_file(two_apps, monkeypatch, pem_file):
    pem_file.chmod(0o000)
    try:
        with pytest.raises(ValueError) as exc:
            github_app.load_private_key()
    finally:
        pem_file.chmod(0o600)
    assert "could not be read" in str(exc.value) and "PermissionError" in str(exc.value)
    assert exc.value.__cause__ is None and exc.value.__suppress_context__


def test_private_key_not_configured(two_apps, monkeypatch):
    monkeypatch.setattr(settings, "GITHUB_PRIVATE_KEY_PATH", None)
    with pytest.raises(ValueError, match="GITHUB_PRIVATE_KEY_PATH"):
        github_app.load_private_key()


# ---------------------------------------------------------------------------
# 2. Startup GitHub config checks: warnings only, names not values
# ---------------------------------------------------------------------------

def _cfg(**overrides) -> SimpleNamespace:
    base = {
        "ENVIRONMENT": "development",
        "GITHUB_APP_ID": "",
        "GITHUB_APP_NAME": "",
        "GITHUB_APP_INSTALL_URL": "",
        "GITHUB_CLIENT_ID": "",
        "GITHUB_CLIENT_SECRET": "",
        "GITHUB_PRIVATE_KEY": "",
        "GITHUB_PRIVATE_KEY_PATH": "",
        "GITHUB_WEBHOOK_SECRET": "",
        "GITHUB_LOGIN_CLIENT_ID": "",
        "GITHUB_LOGIN_CLIENT_SECRET": "",
    }
    base.update(overrides)
    return SimpleNamespace(**base)


def _full_app(pem_file) -> dict:
    return {
        "GITHUB_APP_ID": APP_ID,
        "GITHUB_APP_INSTALL_URL": "https://github.com/apps/x/installations/new",
        "GITHUB_CLIENT_ID": APP_CLIENT_ID,
        "GITHUB_CLIENT_SECRET": APP_CLIENT_SECRET,
        "GITHUB_PRIVATE_KEY_PATH": str(pem_file),
    }


def _assert_no_values(problems):
    text = " ".join(problems)
    for value in (*SENTINELS, APP_CLIENT_ID, LOGIN_CLIENT_ID, APP_ID):
        assert value not in text


def test_dev_without_any_github_app_is_fine():
    assert github_config_problems(_cfg()) == []


def test_dev_with_only_login_app_is_fine():
    cfg = _cfg(GITHUB_LOGIN_CLIENT_ID=LOGIN_CLIENT_ID, GITHUB_LOGIN_CLIENT_SECRET=LOGIN_CLIENT_SECRET)
    assert github_config_problems(cfg) == []


def test_complete_config_without_webhook_has_no_problems(pem_file):
    cfg = _cfg(ENVIRONMENT="production", **_full_app(pem_file),
               GITHUB_LOGIN_CLIENT_ID=LOGIN_CLIENT_ID, GITHUB_LOGIN_CLIENT_SECRET=LOGIN_CLIENT_SECRET)
    assert github_config_problems(cfg) == []


def test_production_without_repository_app_is_reported():
    problems = github_config_problems(_cfg(ENVIRONMENT="production"))
    assert len(problems) == 1 and "not configured" in problems[0]


def test_half_configured_login_app_is_reported():
    problems = github_config_problems(_cfg(GITHUB_LOGIN_CLIENT_ID=LOGIN_CLIENT_ID))
    assert len(problems) == 1 and "GITHUB_LOGIN_CLIENT_SECRET" in problems[0]
    _assert_no_values(problems)


def test_half_configured_repository_app_lists_missing_names_only():
    problems = github_config_problems(_cfg(GITHUB_APP_ID=APP_ID, GITHUB_CLIENT_SECRET=APP_CLIENT_SECRET))
    text = " ".join(problems)
    assert "GITHUB_CLIENT_ID" in text and "GITHUB_APP_INSTALL_URL" in text and "GITHUB_PRIVATE_KEY_PATH" in text
    _assert_no_values(problems)


def test_bad_key_files_are_reported_without_contents(tmp_path, pem_file):
    bogus = tmp_path / "bogus.pem"
    bogus.write_text("PEM-BODY-SENTINEL")
    for path, expected in ((tmp_path / "missing.pem", "missing file"), (bogus, "does not look like")):
        problems = github_config_problems(_cfg(**{**_full_app(pem_file), "GITHUB_PRIVATE_KEY_PATH": str(path)}))
        assert len(problems) == 1 and expected in problems[0]
        _assert_no_values(problems)


def test_same_client_id_for_login_and_repository_app_is_reported(pem_file):
    cfg = _cfg(**_full_app(pem_file), GITHUB_LOGIN_CLIENT_ID=APP_CLIENT_ID, GITHUB_LOGIN_CLIENT_SECRET="x")
    problems = github_config_problems(cfg)
    assert any("separate GitHub Apps" in p for p in problems)
    _assert_no_values(problems)


def test_warnings_never_fail_startup_even_in_production(caplog):
    cfg = _cfg(ENVIRONMENT="production", GITHUB_APP_ID=APP_ID, GITHUB_LOGIN_CLIENT_ID=LOGIN_CLIENT_ID)
    with caplog.at_level(logging.WARNING, logger="agentcloud.config"):
        problems = warn_github_config(cfg)  # must not raise
    assert problems and len([r for r in caplog.records if r.levelno == logging.WARNING]) == len(problems)
    _assert_no_values([r.getMessage() for r in caplog.records])


def test_validate_runtime_env_production_does_not_fail_on_github(monkeypatch):
    cfg = _cfg(
        ENVIRONMENT="production",
        DATABASE_URL="postgresql://localhost/db",
        BACKEND_URL="https://api.example.com",
        FRONTEND_URL="https://app.example.com",
        DOCKER_TESTER_URL="http://tester:9999",
        JWT_SECRET_KEY="j" * 48,
        SESSION_SECRET="s" * 48,
        SECRETS_ENCRYPTION_KEY="e" * 32,
        SESSION_TTL_HOURS=24,
        DOCKER_TESTER_TOKEN="t" * 32,
    )
    assert env_validation.validate_runtime_env(cfg).ENVIRONMENT == "production"


# ---------------------------------------------------------------------------
# 4. A dev stack refuses production's GitHub App
# ---------------------------------------------------------------------------

PROD = {"GITHUB_APP_ID": "111", "GITHUB_CLIENT_ID": "Iv1.prod-SENTINEL", "GITHUB_PRIVATE_KEY_PATH": "/keys/prod.pem"}


def test_dev_guard_is_noop_outside_a_dev_stack():
    assert_dev_github_separation(env={**PROD}, prod_values=PROD)


def test_dev_guard_allows_dev_without_app_and_with_own_app():
    assert_dev_github_separation(env={"AGENTCLOUD_INSTANCE": "dev"}, prod_values=PROD)
    own = {"AGENTCLOUD_INSTANCE": "dev", "GITHUB_APP_ID": "222", "GITHUB_CLIENT_ID": "Iv1.dev",
           "GITHUB_PRIVATE_KEY_PATH": "/keys/dev.pem"}
    assert_dev_github_separation(env=own, prod_values=PROD)


def test_dev_guard_allows_shared_login_app():
    env = {"AGENTCLOUD_INSTANCE": "dev", "GITHUB_LOGIN_CLIENT_ID": "same", "GITHUB_LOGIN_CLIENT_SECRET": "same"}
    assert_dev_github_separation(env=env, prod_values={**PROD, "GITHUB_LOGIN_CLIENT_ID": "same",
                                                      "GITHUB_LOGIN_CLIENT_SECRET": "same"})


@pytest.mark.parametrize("name", ["GITHUB_APP_ID", "GITHUB_CLIENT_ID", "GITHUB_PRIVATE_KEY_PATH"])
def test_dev_guard_refuses_production_app(name):
    with pytest.raises(RuntimeError) as exc:
        assert_dev_github_separation(env={"AGENTCLOUD_INSTANCE": "dev", name: PROD[name]}, prod_values=PROD)
    assert name in str(exc.value)
    assert PROD[name] not in str(exc.value)


def test_dev_guard_refuses_same_key_file_by_another_path(tmp_path, monkeypatch):
    key = tmp_path / "prod.pem"
    key.write_text("x")
    monkeypatch.chdir(tmp_path)
    with pytest.raises(RuntimeError, match="GITHUB_PRIVATE_KEY_PATH"):
        assert_dev_github_separation(
            env={"AGENTCLOUD_INSTANCE": "dev", "GITHUB_PRIVATE_KEY_PATH": "prod.pem"},
            prod_values={"GITHUB_PRIVATE_KEY_PATH": str(key)},
        )


def test_dev_guard_reads_prod_overlay_from_files(tmp_path, monkeypatch):
    (tmp_path / ".env").write_text("GITHUB_API_URL=https://api.github.com\n")
    (tmp_path / ".env.prod").write_text("GITHUB_APP_ID=111\n")
    env = {"AGENTCLOUD_INSTANCE": "dev", "AGENTCLOUD_ENV_FILE": str(tmp_path / ".env"), "GITHUB_APP_ID": "111"}
    with pytest.raises(RuntimeError, match="GITHUB_APP_ID"):
        assert_dev_github_separation(env=env)
    env["GITHUB_APP_ID"] = "222"
    assert_dev_github_separation(env=env)


# ---------------------------------------------------------------------------
# Development without the dev repository-access app: safe "not configured" responses
# ---------------------------------------------------------------------------

def test_dev_without_repository_app_install_and_setup_report_not_configured(monkeypatch):
    for name in ("GITHUB_APP_INSTALL_URL", "GITHUB_APP_ID", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET",
                 "GITHUB_PRIVATE_KEY", "GITHUB_PRIVATE_KEY_PATH"):
        monkeypatch.setattr(settings, name, None)
    client = TestClient(app, follow_redirects=False)
    install = client.get("/github/install")
    assert install.status_code in (302, 307)
    assert "reason=github_app_not_configured" in install.headers["location"]
    for path in ("/github/callback", "/github/setup"):
        res = client.get(path, params={"code": "c", "state": "s"})
        assert "reason=oauth_not_configured" in res.headers["location"]
    assert client.get("/github/login").status_code == 503
