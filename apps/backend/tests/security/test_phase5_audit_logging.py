"""Phase 5 (Structured Tamper-Resistant Audit Logging & Policy Engine Audit) tests."""

from __future__ import annotations

import logging
from sqlalchemy import select


def test_task5_2_hash_chained_audit_log_redacts_secrets_and_detects_tampering():
    from audit_logger import GENESIS_HASH, record_security_audit_event, verify_audit_chain
    from db import Database
    from db_models import SecurityAuditEventRow

    db = Database("sqlite://")
    db.create_all()

    leaked_token = "ghp_" + "Z" * 36
    e1 = record_security_audit_event(
        action="tool.run_command",
        policy_decision="BLOCK",
        user_id="user:alice",
        project_id="proj-1",
        details={"command": f"curl -H 'Authorization: Bearer {leaked_token}'"},
        database=db,
    )
    e2 = record_security_audit_event(
        action="deployment.approve",
        policy_decision="ALLOW",
        user_id="user:alice",
        project_id="proj-1",
        details={"artifact_hash": "a" * 64},
        database=db,
    )

    assert e1["prev_hash"] == GENESIS_HASH
    assert e2["prev_hash"] == e1["entry_hash"]
    assert leaked_token not in str(e1["details"])

    ok, count, err = verify_audit_chain(db)
    assert ok is True
    assert count == 2
    assert err is None

    # Tamper with the first row's policy_decision directly in the DB
    with db.session() as s:
        row = s.execute(select(SecurityAuditEventRow).where(SecurityAuditEventRow.id == e1["id"])).scalar_one()
        row.policy_decision = "ALLOW"
        s.commit()

    ok_after, count_after, err_after = verify_audit_chain(db)
    assert ok_after is False
    assert count_after == 2
    assert err_after is not None and "Tampered" in err_after


def test_task5_2_policy_engine_emits_structured_audit_log(caplog):
    from guardrails.policy_engine import PolicyEngine, PolicyStatus

    engine = PolicyEngine()
    with caplog.at_level(logging.INFO, logger="agentcloud.security.audit"):
        decision = engine.evaluate_action(
            "user:bob",
            "read_file",
            {"path": ".env"},
            context={"project_id": "proj-99", "correlation_id": "corr-42"},
        )
    assert decision.status == PolicyStatus.BLOCK
    audit_records = [r for r in caplog.records if r.name == "agentcloud.security.audit"]
    assert len(audit_records) >= 1
    rec = audit_records[-1]
    assert getattr(rec, "action", None) == "read_file"
    assert getattr(rec, "policy_decision", None) == "BLOCK"
    assert getattr(rec, "user_id", None) == "user:bob"
    assert getattr(rec, "project_id", None) == "proj-99"
    assert getattr(rec, "correlation_id", None) == "corr-42"


def test_admin_security_audit_endpoints_require_admin_and_return_verified_chain():
    from types import SimpleNamespace
    from unittest.mock import patch
    from fastapi.testclient import TestClient

    from audit_logger import record_security_audit_event
    from db import Database
    from main import app

    admin_deps = set()
    for mod_name in ("routers.admin_routes", "apps.backend.routers.admin_routes"):
        try:
            mod = __import__(mod_name, fromlist=["require_admin_user"])
            admin_deps.add(mod.require_admin_user)
        except ImportError:
            pass

    db = Database("sqlite://")
    db.create_all()
    record_security_audit_event(
        action="deployment.approve",
        policy_decision="ALLOW",
        user_id="user:admin-1",
        project_id="proj-1",
        details={"approved_by": "admin"},
        database=db,
    )
    record_security_audit_event(
        action="tool.read_file",
        policy_decision="BLOCK",
        user_id="user:dev-2",
        project_id="proj-2",
        details={"path": ".env"},
        database=db,
    )

    client = TestClient(app)

    # 1. Unauthenticated caller is rejected (401)
    assert client.get("/api/admin/security-audit").status_code == 401
    assert client.get("/api/admin/security-audit/verify").status_code == 401

    # 2. Admin caller can list, filter, and verify chain
    for dep in admin_deps:
        app.dependency_overrides[dep] = lambda: SimpleNamespace(id="admin-1", is_superuser=True)
    try:
        with patch("dependencies.get_database", return_value=db):
            res_all = client.get("/api/admin/security-audit")
            assert res_all.status_code == 200
            data_all = res_all.json()
            assert data_all["total"] == 2
            assert len(data_all["events"]) == 2

            res_block = client.get("/api/admin/security-audit?decision=BLOCK")
            assert res_block.status_code == 200
            assert res_block.json()["total"] == 1
            assert res_block.json()["events"][0]["action"] == "tool.read_file"

            res_verify = client.get("/api/admin/security-audit/verify")
            assert res_verify.status_code == 200
            assert res_verify.json() == {"intact": True, "checked_count": 2, "error": None}
    finally:
        for dep in admin_deps:
            app.dependency_overrides.pop(dep, None)
