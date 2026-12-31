"""Visitor addresses, session checks when something is down, password rules, and what listens where."""
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

import session_auth
import session_lifecycle as lifecycle_module
from rate_limit import extract_client_ip
from schemas.auth import ResetPasswordRequest, UserLoginRequest, UserRegisterRequest
from schemas.user import UserUpdateRequest
from session_lifecycle import SessionLifecycleManager

ROOT = Path(__file__).resolve().parents[3]


def visitor(peer, xff=None):
    headers = {"X-Forwarded-For": xff} if xff else {}
    return extract_client_ip(SimpleNamespace(client=SimpleNamespace(host=peer), headers=headers))


def test_visitors_behind_the_tunnel_are_told_apart():
    assert visitor("127.0.0.1", "203.0.113.5, 127.0.0.1") == "203.0.113.5"
    assert visitor("127.0.0.1", "203.0.113.6, 127.0.0.1") == "203.0.113.6"


def test_a_forged_address_is_ignored():
    assert visitor("127.0.0.1", "1.2.3.4, 203.0.113.5, 127.0.0.1") == "203.0.113.5"
    assert visitor("10.2.0.9", "1.2.3.4") == "10.2.0.9"  # campus network, not a proxy of ours


class _Sessions:
    def __init__(self, record=None):
        self.record = record

    def get(self, token):
        return self.record


def _broken(*args, **kwargs):
    raise RuntimeError("unexpected")


@pytest.mark.parametrize("check", ["is_sid_active", "is_token_valid_for_owner"])
def test_session_check_errors_never_let_anyone_in(monkeypatch, check):
    monkeypatch.setattr(lifecycle_module.session_lifecycle, check, _broken)
    with pytest.raises(HTTPException) as err:
        lifecycle_module.token_is_active("user:x", "sid", 1)
    assert err.value.status_code == 503


def test_stored_session_check_error_is_503(monkeypatch):
    monkeypatch.setattr(lifecycle_module.session_lifecycle, "is_sid_active", _broken)
    record = SimpleNamespace(id="sid", owner_key="installation:7")
    with pytest.raises(HTTPException) as err:
        session_auth._resolve_session_from_token("token", _Sessions(record))
    assert err.value.status_code == 503


def test_unreadable_account_is_503_not_a_sign_out(monkeypatch):
    monkeypatch.setattr(session_auth, "get_database", _broken)
    record = SimpleNamespace(id="sid", owner_key="user:6f3c4b1e-0000-4000-8000-000000000001", installation_id=7)
    with pytest.raises(HTTPException) as err:
        session_auth._resolve_session_from_token("token", _Sessions(record))
    assert err.value.status_code == 503


def test_people_stay_signed_in_when_only_redis_is_down(monkeypatch, caplog):
    class BrokenRedis:
        def __getattr__(self, name):
            return _broken

    manager = SessionLifecycleManager()
    monkeypatch.setattr(manager, "_get_redis", lambda: BrokenRedis())
    assert manager.is_sid_active("user:x", "sid") is True
    assert manager.is_token_valid_for_owner("user:x", 1) is True
    assert sum("Redis is unavailable" in r.getMessage() for r in caplog.records) == 1
    manager.close_sid("sid", "user:x")
    assert manager.is_sid_active("user:x", "sid") is False


def _register(password):
    return UserRegisterRequest(email="a@example.com", username="abc", password=password)


@pytest.mark.parametrize("choose", [
    _register,
    lambda p: ResetPasswordRequest(token="t", new_password=p),
    lambda p: UserUpdateRequest(password=p),
])
def test_new_passwords_are_8_characters_to_72_bytes(choose):
    choose("x" * 8)
    choose("x" * 72)
    for bad in ("x" * 7, "x" * 73, "\u00e9" * 37):
        with pytest.raises(ValidationError):
            choose(bad)


def test_an_older_short_password_still_signs_in():
    assert UserLoginRequest(email="a@example.com", password="abc123").password == "abc123"


def test_only_this_machine_can_reach_the_backend_website_and_proxy():
    assert "--host 127.0.0.1 --port 8000" in (ROOT / "scripts/run-backend.sh").read_text()
    unit = (ROOT / "infrastructure/systemd/agentcloud-frontend.service").read_text()
    assert "npm run start -- -H 127.0.0.1" in unit and "0.0.0.0" not in unit
    compose = (ROOT / "docker-compose.yml").read_text()
    traefik = compose.split("\n  traefik:\n")[1].split("\n  # THE edge")[0]
    assert "network_mode: host" in traefik and "ports:" not in traefik
    assert "--entrypoints.web.address=127.0.0.1:" in traefik
    assert "--entrypoints.web.forwardedheaders.trustedips=127.0.0.1/32" in traefik
