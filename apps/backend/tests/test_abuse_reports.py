import json
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

import dependencies
import rate_limit
from db import Database
from db_models import SecurityAuditEventRow
from main import app
from models.user import User
from notifications import list_notifications

REPORT = {
    "app": "https://fake-bank.example.com",
    "reason": "phishing",
    "details": "This page asks for my bank password.",
    "contact": "reporter@example.com",
    "request_id": "req-1",
}


@pytest.fixture
def db(monkeypatch):
    database = Database("sqlite://")
    database.create_all()
    monkeypatch.setattr(dependencies, "get_database", lambda: database)
    return database


def _user(db, name, *, admin):
    uid = uuid.uuid4()
    with db.session() as s:
        s.add(User(id=uid, email=f"{name}@example.com", username=name, is_superuser=admin))
        s.commit()
    return str(uid)


def test_a_report_reaches_administrators_only(db):
    admin, other = _user(db, "root", admin=True), _user(db, "asha", admin=False)
    assert TestClient(app).post("/api/abuse-reports", json=REPORT).status_code == 202

    (message,) = list_notifications(db, admin)["notifications"]
    assert REPORT["app"] in message["body"] and REPORT["contact"] in message["body"]
    assert list_notifications(db, other)["notifications"] == []


def test_the_permanent_log_does_not_keep_the_reporters_address(db):
    TestClient(app).post("/api/abuse-reports", json=REPORT)
    with db.session() as s:
        event = s.scalars(select(SecurityAuditEventRow)).one()
    assert event.action == "abuse.reported"
    assert REPORT["contact"] not in json.dumps(event.details)


@pytest.mark.parametrize("change", [{"reason": "boring"}, {"details": "short"}, {"contact": "nope"}, {"app": "x" * 301}])
def test_bad_reports_are_refused(db, change):
    assert TestClient(app).post("/api/abuse-reports", json={**REPORT, **change}).status_code == 422


def test_reports_are_rate_limited(db, monkeypatch):
    limits = []

    class Full:
        def hit(self, key, limit, window):
            limits.append(key)
            return False

    monkeypatch.setattr(type(rate_limit.settings), "rate_limiting_active", property(lambda self: True), raising=False)
    app.dependency_overrides[rate_limit.get_rate_limiter] = Full
    try:
        assert TestClient(app).post("/api/abuse-reports", json=REPORT).status_code == 429
    finally:
        app.dependency_overrides.pop(rate_limit.get_rate_limiter)
    assert limits


def test_a_report_that_cannot_be_saved_says_so(db, monkeypatch):
    import routers.abuse_routes as plain
    for name in ("apps.backend.routers.abuse_routes", "routers.abuse_routes"):
        module = __import__(name, fromlist=["x"])
        monkeypatch.setattr(module, "record_security_audit_event", lambda **k: {})
    assert plain
    assert TestClient(app).post("/api/abuse-reports", json=REPORT).status_code == 503
