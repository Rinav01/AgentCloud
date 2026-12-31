"""Phase 5 tests: X-Request-ID, Prometheus /metrics, scheduled alerting, SMTP STARTTLS, and CI guardrails."""

from __future__ import annotations

import json
import logging
import re
from pathlib import Path

from fastapi.testclient import TestClient


def test_request_id_propagation_and_json_logs():
    from logging_config import JsonFormatter
    from main import app
    from observability_metrics import get_request_id, reset_request_id, set_request_id

    client = TestClient(app)

    res_echo = client.get("/healthz", headers={"X-Request-ID": "req-abc-123"})
    assert res_echo.status_code == 200
    assert res_echo.headers["x-request-id"] == "req-abc-123"

    res_gen = client.get("/healthz")
    assert res_gen.status_code == 200
    assert re.fullmatch(r"[A-Za-z0-9._-]{8,64}", res_gen.headers["x-request-id"])

    res_bad = client.get("/healthz", headers={"X-Request-ID": "bad\nheader value!"})
    assert res_bad.status_code == 200
    assert res_bad.headers["x-request-id"] != "bad\nheader value!"

    tok = set_request_id("corr-log-999")
    try:
        formatter = JsonFormatter()
        rec = logging.LogRecord("test.logger", logging.INFO, __file__, 1, "hello world", (), None)
        parsed = json.loads(formatter.format(rec))
        assert parsed["request_id"] == "corr-log-999"
        assert get_request_id() == "corr-log-999"
    finally:
        reset_request_id(tok)


def test_prometheus_metrics_endpoint_and_prod_auth(monkeypatch):
    from config import settings
    from main import app

    client = TestClient(app)
    client.get("/healthz")

    res = client.get("/metrics")
    assert res.status_code == 200
    assert "text/plain" in res.headers["content-type"]
    assert "agentcloud_http_requests_total" in res.text
    assert "agentcloud_deployments_by_state" in res.text

    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(settings, "METRICS_TOKEN", "secret-prom-token")

    unauth = client.get("/metrics")
    assert unauth.status_code == 401

    wrong = client.get("/metrics", headers={"Authorization": "Bearer wrong"})
    assert wrong.status_code == 401

    authed = client.get("/metrics", headers={"Authorization": "Bearer secret-prom-token"})
    assert authed.status_code == 200
    assert "agentcloud_http_requests_total" in authed.text


def test_send_email_alert_uses_starttls_and_auth(monkeypatch):
    from config import settings
    from services import alerting

    calls: list[tuple] = []

    class FakeSMTP:
        def __init__(self, host, port, timeout=5.0):
            calls.append(("init", host, port, timeout))

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def ehlo(self):
            calls.append(("ehlo",))

        def starttls(self, context=None):
            calls.append(("starttls", context is not None))

        def login(self, user, password):
            calls.append(("login", user, password))

        def send_message(self, msg):
            calls.append(("send_message", msg["To"], msg["Subject"]))

    monkeypatch.setattr(settings, "SMTP_HOST", "smtp.example.com")
    monkeypatch.setattr(settings, "SMTP_PORT", 587)
    monkeypatch.setattr(settings, "SMTP_USERNAME", "mailer@example.com")
    monkeypatch.setattr(settings, "SMTP_PASSWORD", "app-pass")
    monkeypatch.setattr(settings, "SMTP_USE_TLS", True)
    monkeypatch.setattr(alerting.smtplib, "SMTP", FakeSMTP)

    ok = alerting.send_email_alert("ops@example.com", "High CPU", "CPU at 95%")
    assert ok is True
    assert ("ehlo",) in calls
    assert ("starttls", True) in calls
    assert ("login", "mailer@example.com", "app-pass") in calls
    assert any(c[0] == "send_message" and c[1] == "ops@example.com" for c in calls)


def test_sandbox_metrics_get_is_read_only_and_scheduled_sweep_evaluates(monkeypatch):
    import sandbox_routes
    from deployment import Deployment, DeploymentState
    from main import app
    from services import alerting
    from session_auth import get_current_session
    from stores import SessionRecord

    dep = Deployment(id="dep-metrics-ro", repository={"full_name": "org/app"}, state=DeploymentState.LIVE)
    dep.slug = "ro-app"

    class FakeStore:
        def get(self, dep_id):
            return dep if dep_id == dep.id else None

        def list_by_state(self, states):
            return [dep] if dep.state in states else []

    class FakeTester:
        def app_metrics_history(self, target_id, repo_name=None, limit=50):
            return [{"cpu": 92.0, "mem_mb": 120.0, "mem_limit_mb": 1024.0, "pids": 5}]

    eval_calls: list[str] = []
    monkeypatch.setattr(sandbox_routes, "_global_sandbox_manager", None)
    monkeypatch.setattr(sandbox_routes, "durable_deployment_store", FakeStore())
    monkeypatch.setattr(
        sandbox_routes,
        "get_live_metrics_history",
        lambda *_a, **_kw: [{"cpu_percent": 92.0, "memory_mb": 120.0, "pids": 5}],
    )
    monkeypatch.setattr(
        alerting,
        "evaluate_and_record_sample",
        lambda target_id, *a, **kw: eval_calls.append(target_id) or [],
    )

    app.dependency_overrides[sandbox_routes.resolve_deployment] = lambda: dep
    try:
        client = TestClient(app)
        res = client.get(f"/sandboxes/{dep.id}/metrics?history=true")
        assert res.status_code == 200
        assert eval_calls == []
    finally:
        app.dependency_overrides.clear()

    sweep = alerting.run_scheduled_alert_sweep(deployment_store=FakeStore(), docker_tester=FakeTester())
    assert sweep["checked"] == 1
    assert eval_calls == [dep.id]


def test_audit_logger_uses_request_id_and_preserves_chain():
    from audit_logger import record_security_audit_event, verify_audit_chain
    from dependencies import get_database
    from observability_metrics import reset_request_id, set_request_id

    db = get_database()
    tok = set_request_id("req-audit-corr-42")
    try:
        ev = record_security_audit_event(
            action="PHASE5_TEST_EVENT",
            policy_decision="ALLOW",
            user_id="u1",
            details={"note": "ok"},
            database=db,
        )
        assert ev["correlation_id"] == "req-audit-corr-42"
        ok, count, bad_id = verify_audit_chain(db)
        assert ok is True, f"Audit chain broken at {bad_id}"
        assert count >= 1
    finally:
        reset_request_id(tok)


def test_no_pytest_in_sys_modules_in_production_code():
    root = Path(__file__).resolve().parents[3]
    pattern = re.compile(r"pytest.*sys\.modules|sys\.modules.*pytest")
    offenders: list[str] = []
    for base in ("apps", "services"):
        for py_file in (root / base).rglob("*.py"):
            if "/tests/" in str(py_file) or py_file.name.startswith("test_"):
                continue
            text = py_file.read_text(encoding="utf-8", errors="ignore")
            if pattern.search(text):
                offenders.append(str(py_file.relative_to(root)))
    assert offenders == [], f"Found forbidden pytest sys.modules checks: {offenders}"
