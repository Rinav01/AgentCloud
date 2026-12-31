"""Structured, tamper-resistant hash-chained security audit logger (Phase 5 Task 5.2)."""

from __future__ import annotations

import hashlib
import json
import logging
import threading
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select, text

from db_models import SecurityAuditEventRow

logger = logging.getLogger("agentcloud.security.audit")
_CHAIN_LOCK = threading.RLock()
GENESIS_HASH = "GENESIS"


def _scrub(value: Any) -> Any:
    if isinstance(value, str):
        try:
            from guardrails.secret_redactor import scrub_secrets
            return scrub_secrets(value)
        except Exception:
            return value
    if isinstance(value, dict):
        return {str(k): _scrub(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_scrub(v) for v in value]
    return value


def compute_audit_entry_hash(
    *,
    prev_hash: str,
    correlation_id: str,
    user_id: str | None,
    project_id: str | None,
    action: str,
    policy_decision: str,
    details: dict[str, Any],
    timestamp_iso: str,
) -> str:
    canonical = json.dumps(
        {
            "prev_hash": prev_hash,
            "correlation_id": correlation_id,
            "user_id": user_id,
            "project_id": project_id,
            "action": action,
            "policy_decision": policy_decision,
            "details": details,
            "timestamp_utc": timestamp_iso,
        },
        sort_keys=True,
        separators=(",", ":"),
        default=str,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def record_security_audit_event(
    *,
    action: str,
    policy_decision: str,
    user_id: str | None = None,
    project_id: str | None = None,
    correlation_id: str | None = None,
    details: dict[str, Any] | None = None,
    database: Any = None,
) -> dict[str, Any]:
    """Emit a redacted structured JSON audit event and persist a hash-chained DB row."""
    req_id = ""
    if not correlation_id:
        try:
            from observability_metrics import get_request_id

            req_id = get_request_id()
        except Exception:
            req_id = ""
    corr_id = correlation_id or req_id or uuid.uuid4().hex
    now = datetime.now(timezone.utc)
    ts_iso = now.isoformat()
    safe_details = _scrub(details or {})
    decision_norm = str(policy_decision).upper()

    entry_payload: dict[str, Any] = {
        "correlation_id": corr_id,
        "user_id": user_id,
        "project_id": project_id,
        "action": action,
        "policy_decision": decision_norm,
        "details": safe_details,
        "timestamp_utc": ts_iso,
    }

    logger.info(
        "security_audit action=%s decision=%s",
        action,
        decision_norm,
        extra=entry_payload,
    )

    if database is None:
        try:
            from dependencies import get_database
            database = get_database()
        except Exception:
            database = None

    if database is not None:
        with _CHAIN_LOCK:
            try:
                with database.session() as s:
                    if s.bind is not None and s.bind.dialect.name == "postgresql":
                        s.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": 72491820341})
                    last_row = s.execute(
                        select(SecurityAuditEventRow)
                        .order_by(SecurityAuditEventRow.timestamp_utc.desc(), SecurityAuditEventRow.id.desc())
                        .limit(1)
                    ).scalar_one_or_none()
                    prev_hash = last_row.entry_hash if last_row is not None else GENESIS_HASH
                    entry_hash = compute_audit_entry_hash(
                        prev_hash=prev_hash,
                        correlation_id=corr_id,
                        user_id=user_id,
                        project_id=project_id,
                        action=action,
                        policy_decision=decision_norm,
                        details=safe_details,
                        timestamp_iso=ts_iso,
                    )
                    row = SecurityAuditEventRow(
                        id=str(uuid.uuid4()),
                        correlation_id=corr_id,
                        user_id=user_id,
                        project_id=project_id,
                        action=action,
                        policy_decision=decision_norm,
                        details=safe_details,
                        prev_hash=prev_hash,
                        entry_hash=entry_hash,
                        timestamp_utc=now,
                    )
                    s.add(row)
                    s.commit()
                    entry_payload["id"] = row.id
                    entry_payload["prev_hash"] = prev_hash
                    entry_payload["entry_hash"] = entry_hash
            except Exception as exc:
                logger.warning("Failed to persist security audit event: %s", exc)

    return entry_payload


def verify_audit_chain(database: Any) -> tuple[bool, int, str | None]:
    """Verify cryptographic hash-chain continuity across all stored security_audit_events."""
    with database.session() as s:
        rows = (
            s.execute(
                select(SecurityAuditEventRow).order_by(
                    SecurityAuditEventRow.timestamp_utc.asc(),
                    SecurityAuditEventRow.id.asc(),
                )
            )
            .scalars()
            .all()
        )

    expected_prev = GENESIS_HASH
    for idx, row in enumerate(rows):
        if row.prev_hash != expected_prev:
            return (
                False,
                len(rows),
                f"Chain break at index {idx} (id={row.id}): expected prev_hash={expected_prev}, got {row.prev_hash}",
            )
        ts = row.timestamp_utc
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)
        recomputed = compute_audit_entry_hash(
            prev_hash=row.prev_hash,
            correlation_id=row.correlation_id,
            user_id=row.user_id,
            project_id=row.project_id,
            action=row.action,
            policy_decision=row.policy_decision,
            details=row.details or {},
            timestamp_iso=ts.isoformat(),
        )
        if recomputed != row.entry_hash:
            return (
                False,
                len(rows),
                f"Tampered row detected at index {idx} (id={row.id}): entry_hash mismatch",
            )
        expected_prev = row.entry_hash

    return (True, len(rows), None)
