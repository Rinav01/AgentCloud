"""Regression tests for Phase 2 (P1) production security hardening."""

from __future__ import annotations

import asyncio
import time
import uuid
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest


def test_p1_1_sql_session_record_preserves_owner_key_and_role():
    from stores import SqlSessionStore

    now = datetime.now(timezone.utc)
    fake_row = SimpleNamespace(
        id="sess-1",
        installation_id=0,
        github_user_id=None,
        github_login="alice",
        owner_key="user:11111111-1111-1111-1111-111111111111",
        role="admin",
        created_at=now,
        expires_at=now,
        status="ACTIVE",
        closed_at=None,
    )
    rec = SqlSessionStore._record(fake_row)
    assert rec.owner_key == "user:11111111-1111-1111-1111-111111111111"
    assert rec.role == "admin"
    assert rec.is_admin is True


def test_p1_2_jwt_revocation_on_logout_and_password_reset():
    from session_lifecycle import SessionLifecycleManager

    mgr = SessionLifecycleManager()
    owner = f"user:{uuid.uuid4()}"

    # 1. Explicit sid revocation
    assert mgr.is_sid_active(owner, "sid-abc") is True
    mgr.close_sid("sid-abc", owner)
    assert mgr.is_sid_active(owner, "sid-abc") is False

    # 2. Owner-wide revocation invalidates tokens issued at or before cutoff
    old_iat = time.time() - 5
    mgr.revoke_all_for_owner(owner)
    assert mgr.is_token_valid_for_owner(owner, old_iat) is False
    assert mgr.is_token_valid_for_owner(owner, time.time() + 5) is True


def test_p1_5_extract_client_ip_blocks_xff_spoofing():
    from rate_limit import extract_client_ip

    # Untrusted public peer: X-Forwarded-For must be ignored completely
    req_untrusted = SimpleNamespace(
        client=SimpleNamespace(host="203.0.113.50"),
        headers={"X-Forwarded-For": "1.2.3.4"},
    )
    assert extract_client_ip(req_untrusted) == "203.0.113.50"

    # Trusted proxy peer (Traefik on 172.18.0.2): rightmost non-proxy hop wins, ignoring spoofed leftmost
    req_trusted = SimpleNamespace(
        client=SimpleNamespace(host="172.18.0.2"),
        headers={"X-Forwarded-For": "8.8.8.8, 198.51.100.77"},
    )
    assert extract_client_ip(req_trusted) == "198.51.100.77"


def test_p1_8_alerting_blocks_ssrf_targets():
    from services.alerting import validate_webhook_url

    for bad in (
        "file:///etc/passwd",
        "http://127.0.0.1:8000/internal",
        "http://169.254.169.254/latest/meta-data/",
        "http://localhost:6379/",
        "http://10.0.0.5/hook",
    ):
        with pytest.raises(ValueError):
            validate_webhook_url(bad)


def test_p1_10_gcm2_aad_prevents_ciphertext_transplantation():
    from stores import SecretsUnavailableError, _Cipher

    cipher = _Cipher("a-very-strong-test-key-at-least-32-bytes!!")
    ct = cipher.encrypt("super-secret-db-pass", aad="dep-A:DATABASE_URL")
    assert ct.startswith("gcm2:")

    # Correct AAD succeeds
    assert cipher.decrypt(ct, aad="dep-A:DATABASE_URL") == "super-secret-db-pass"

    # Transplanted to another deployment or key fails closed
    with pytest.raises(SecretsUnavailableError):
        cipher.decrypt(ct, aad="dep-B:DATABASE_URL")

    with pytest.raises(SecretsUnavailableError):
        cipher.decrypt(ct, aad="dep-A:OTHER_KEY")

    with pytest.raises(SecretsUnavailableError):
        cipher.decrypt(ct)

    # Legacy gcm1 remains backwards-compatible
    legacy_ct = cipher.encrypt("legacy-val")
    assert legacy_ct.startswith("gcm1:")
    assert cipher.decrypt(legacy_ct, aad="dep-A:KEY") == "legacy-val"


def test_p1_10_event_broker_redacts_secrets_in_logs_and_events():
    from deployment_events import DeploymentEventBroker

    broker = DeploymentEventBroker()
    dep_id = "dep-redact-test"
    fake_gh_token = "ghp_" + "A" * 36

    asyncio.run(broker.publish(dep_id, "LOG", {"message": f"Cloning with token {fake_gh_token}"}))
    logs = broker.get_logs(dep_id)
    assert len(logs) == 1
    assert fake_gh_token not in logs[0]["message"]
