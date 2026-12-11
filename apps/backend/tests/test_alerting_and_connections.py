"""Tests for alerting dispatcher, BYO database connection probe, deployment alerts, and admin telemetry endpoints."""

from __future__ import annotations

import socket
import uuid
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

import main
from config import settings
from db import Database
from dependencies import get_database, get_deployment_store, get_session_store
from deployment_store_sql import PostgresDeploymentStore
from stores import SqlSessionStore

try:
    from apps.backend.core.dependencies import get_current_user
    from apps.backend.db.session import get_db
    from apps.backend.models.observability import AlertEvent, MetricSample
    from apps.backend.services import alerting
except ImportError:
    from core.dependencies import get_current_user
    from db.session import get_db
    from models.observability import AlertEvent, MetricSample
    from services import alerting


def _seed_deployment(
    client,
    sessions: SqlSessionStore,
    store: PostgresDeploymentStore,
    login: str = "dev-owner",
    github_user_id: int = 777,
):
    code, rec = sessions.create(installation_id=10, github_user_id=github_user_id, github_login=login)
    token, _ = sessions.redeem_login_code(code)
    dep = store.create(
        {"id": 123, "name": "api", "full_name": f"{login}/api", "default_branch": "main"},
        owner_key=rec.owner_key,
        installation_id=10,
    )
    return dep, {"Authorization": f"Bearer {token}"}, rec


@pytest.fixture
def isolated_env(monkeypatch):
    db = Database("sqlite://")
    db.create_all()
    sessions = SqlSessionStore(db)
    store = PostgresDeploymentStore(db)
    main.app.dependency_overrides[get_database] = lambda: db
    main.app.dependency_overrides[get_session_store] = lambda: sessions
    main.app.dependency_overrides[get_deployment_store] = lambda: store
    alerting._last_alert_at.clear()
    yield SimpleNamespace(client=TestClient(main.app), db=db, sessions=sessions, store=store)
    main.app.dependency_overrides.clear()
    alerting._last_alert_at.clear()


def test_evaluate_and_record_sample_persists_and_respects_cooldown(monkeypatch):
    db = Database("sqlite://")
    db.create_all()
    alerting._last_alert_at.clear()

    webhook_calls = []

    def fake_urlopen(req, timeout=5.0):
        webhook_calls.append(req.full_url)
        resp = MagicMock()
        resp.status = 200
        resp.__enter__ = lambda self: self
        resp.__exit__ = lambda self, *a: False
        return resp

    class _FakeOpener:
        def open(self, req, timeout=5.0):
            return fake_urlopen(req, timeout=timeout)

    monkeypatch.setattr(settings, "ALERT_WEBHOOK_URL", "https://hooks.example.test/alerts")
    monkeypatch.setattr(settings, "ALERT_EMAIL_TO", "")
    monkeypatch.setattr(alerting, "validate_webhook_url", lambda url: url)
    monkeypatch.setattr(alerting, "build_opener", lambda *a, **kw: _FakeOpener())

    emitted_first = alerting.evaluate_and_record_sample(
        target_id="dep-alert-1",
        cpu_percent=93.5,
        memory_mb=470.0,
        pids=14,
        probe_ok=False,
        database=db,
    )
    assert len(emitted_first) == 3
    assert len(webhook_calls) == 3

    # Cooldown (60s) prevents immediate re-alerting for identical resources
    emitted_second = alerting.evaluate_and_record_sample(
        target_id="dep-alert-1",
        cpu_percent=95.0,
        memory_mb=480.0,
        pids=15,
        probe_ok=False,
        database=db,
    )
    assert emitted_second == []
    assert len(webhook_calls) == 3

    with db.session() as s:
        assert s.query(MetricSample).filter(MetricSample.target_id == "dep-alert-1").count() == 2
        assert s.query(AlertEvent).filter(AlertEvent.target_id == "dep-alert-1").count() == 3


def test_test_connection_validates_uri_and_tcp_reachability(isolated_env, monkeypatch):
    dep, headers, _ = _seed_deployment(isolated_env.client, isolated_env.sessions, isolated_env.store)

    # Unauthenticated fails with 401
    assert isolated_env.client.post(
        f"/deployments/{dep.id}/secrets/test-connection",
        json={"key": "DATABASE_URL", "value": "postgresql://u:p@db.internal:5432/app"},
    ).status_code == 401

    # Invalid URL scheme returns 400
    bad = isolated_env.client.post(
        f"/deployments/{dep.id}/secrets/test-connection",
        headers=headers,
        json={"key": "DATABASE_URL", "value": "http://not-a-db.local"},
    )
    assert bad.status_code == 400

    # Mock DNS resolution to a public IP so SEC-01 SSRF guard permits external test hosts
    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda host, port, *a, **kw: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", int(port or 5432)))],
    )

    # mongodb+srv format is validated cleanly
    srv = isolated_env.client.post(
        f"/deployments/{dep.id}/secrets/test-connection",
        headers=headers,
        json={"key": "DATABASE_URL", "value": "mongodb+srv://cluster0.mongodb.net/app"},
    )
    assert srv.status_code == 200
    assert srv.json()["reachable"] is True
    assert srv.json()["scheme"] == "mongodb+srv"

    # Successful TCP connect
    fake_sock = MagicMock()
    monkeypatch.setattr(socket, "create_connection", lambda addr, timeout: fake_sock)
    ok = isolated_env.client.post(
        f"/deployments/{dep.id}/secrets/test-connection",
        headers=headers,
        json={"key": "DATABASE_URL", "value": "postgresql://user:pass@pg.internal:5432/prod"},
    )
    assert ok.status_code == 200
    assert ok.json()["reachable"] is True
    assert ok.json()["port"] == 5432
    fake_sock.close.assert_called_once()

    # Unreachable host returns reachable=False without throwing 500
    def fail_connect(*args, **kwargs):
        raise ConnectionRefusedError("refused")

    monkeypatch.setattr(socket, "create_connection", fail_connect)
    down = isolated_env.client.post(
        f"/deployments/{dep.id}/secrets/test-connection",
        headers=headers,
        json={"key": "REDIS_URL", "value": "redis://cache.internal:6379/0"},
    )
    assert down.status_code == 200
    assert down.json()["reachable"] is False
    assert "ConnectionRefusedError" in down.json()["detail"]


def test_deployment_alerts_requires_ownership_and_lists_events(isolated_env):
    dep, owner_headers, _ = _seed_deployment(
        isolated_env.client, isolated_env.sessions, isolated_env.store, login="owner", github_user_id=701
    )
    _, other_headers, _ = _seed_deployment(
        isolated_env.client, isolated_env.sessions, isolated_env.store, login="intruder", github_user_id=702
    )

    with isolated_env.db.session() as s:
        s.add(
            AlertEvent(
                target_id=dep.id,
                resource="cpu",
                severity="warning",
                message="CPU saturation at 91.0%",
                current_value=91.0,
                limit_value=85.0,
            )
        )
        s.commit()

    forbidden = isolated_env.client.get(f"/deployments/{dep.id}/alerts", headers=other_headers)
    assert forbidden.status_code == 404

    res = isolated_env.client.get(f"/deployments/{dep.id}/alerts", headers=owner_headers)
    assert res.status_code == 200
    alerts = res.json()["alerts"]
    assert len(alerts) == 1
    assert alerts[0]["resource"] == "cpu"
    assert alerts[0]["current_value"] == 91.0


def test_admin_llm_usage_and_alerts_enforce_superuser_and_return_data(isolated_env):
    class _FakeExecResult:
        def __init__(self, rows):
            self._rows = rows

        def all(self):
            return self._rows

        def scalars(self):
            return self

    class _FakeAsyncDb:
        def __init__(self):
            self.calls = 0

        async def execute(self, stmt):
            self.calls += 1
            sql = str(stmt)
            if "llm_usage_logs" in sql:
                return _FakeExecResult([("gemini-2.5-flash", 4, 12000, 3500, 0.0125)])
            return _FakeExecResult([
                AlertEvent(
                    id=uuid.uuid4(),
                    target_id="dep-99",
                    resource="memory",
                    severity="warning",
                    message="Memory at 460 MB",
                    current_value=89.8,
                    limit_value=85.0,
                    acknowledged=False,
                )
            ])

    async def _get_fake_db():
        yield _FakeAsyncDb()

    main.app.dependency_overrides[get_db] = _get_fake_db

    # Non-admin user gets 403
    main.app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
        id=uuid.uuid4(), username="dev", is_superuser=False, is_active=True
    )
    assert isolated_env.client.get("/api/admin/llm-usage").status_code == 403
    assert isolated_env.client.get("/api/admin/alerts").status_code == 403

    # Admin user gets 200 with formatted telemetry & alerts
    main.app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
        id=uuid.uuid4(), username="admin", is_superuser=True, is_active=True
    )
    usage = isolated_env.client.get("/api/admin/llm-usage")
    assert usage.status_code == 200
    assert usage.json()["usage"][0]["model"] == "gemini-2.5-flash"
    assert usage.json()["usage"][0]["calls"] == 4
    assert usage.json()["usage"][0]["cost"] == "$0.0125"

    alerts = isolated_env.client.get("/api/admin/alerts")
    assert alerts.status_code == 200
    assert len(alerts.json()["alerts"]) == 1
    assert alerts.json()["alerts"][0]["resource"] == "memory"
