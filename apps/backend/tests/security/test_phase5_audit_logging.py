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
