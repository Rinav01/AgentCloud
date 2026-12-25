"""approval_policy.py
-------------------
One place for the rules about what may be approved.

Why ``BLOCKED`` needs a reason
    The durable pipeline (``orchestrator.py``) uses ``BLOCKED`` for unrelated
    situations: an unfixable security finding, failed tests, a missing build
    digest, or simply "waiting for sign-off". Only the last one is something a
    user should approve. The pipeline writes one of the messages below, and
    ``block_reason`` maps the message back to a reason, so both sides use the
    same strings.

Unresolved blockers (real-repo pipeline)
    ``deployment.py`` sends only issues the AI may fix to remediation; blocking
    issues it cannot fix do not stop the deployment. For now that stays as is
    (warn-first): ``unresolved_blockers`` lists them so they are logged and
    shown, instead of passing silently.

Approval proof enforcement
    Approvals should carry proof of what was reviewed (repairs fingerprint or
    build digest). ``APPROVAL_PROOF_ENFORCED`` (default off) turns the existing
    ``approval.unbound`` warning into a refusal. Turn it on only after the logs
    show no unbound approvals.
"""

from __future__ import annotations

from typing import Any, Literal, Optional

BlockReason = Literal["security_finding", "tests_failed", "missing_digest", "awaiting_signoff", "unknown"]

# Messages the pipeline writes into ``error`` when it blocks. Keep in sync via these
# constants only; ``block_reason`` matches on them.
SECURITY_BLOCKER_PREFIX = "Security blocker detected"
GATE_MISSING_DIGEST = "Missing approved artifact hash"
GATE_TESTS_FAILED = "Test suite did not pass against final artifact"
GATE_AWAITING_SIGNOFF = "Deployment requires explicit manual approval sign-off"

# Plain-language refusals for each reason that is not approvable.
REFUSALS: dict[str, str] = {
    "security_finding": (
        "This deployment is blocked by a security finding the AI couldn't fix. "
        "Fix it in the repository and re-run the deployment."
    ),
    "tests_failed": "Tests failed on the final build, so there is nothing safe to approve. Fix the failure or re-run the pipeline.",
    "missing_digest": "There is no sealed build to approve yet. Re-run the pipeline.",
    "unknown": "This deployment is blocked for a reason that can't be approved here. Re-run the pipeline.",
}


def block_reason(state: Any, error: Optional[str], *, at_signoff_stage: bool = False) -> Optional[BlockReason]:
    """Why a deployment is blocked, or ``None`` when it is not blocked.

    ``at_signoff_stage``: the record has an approval expiry, which the pipeline
    sets only at the final sign-off gate. Used when the message is missing.
    """
    state_str = str(getattr(state, "value", state) or "")
    if state_str != "BLOCKED":
        return None
    text = (error or "").strip()
    if text.startswith(SECURITY_BLOCKER_PREFIX):
        return "security_finding"
    if text.startswith(GATE_TESTS_FAILED):
        return "tests_failed"
    if text.startswith(GATE_MISSING_DIGEST):
        return "missing_digest"
    if text.startswith(GATE_AWAITING_SIGNOFF) or "approval" in text.lower():
        return "awaiting_signoff"
    if not text and at_signoff_stage:
        return "awaiting_signoff"
    return "unknown"


def is_approvable(reason: Optional[BlockReason]) -> bool:
    return reason == "awaiting_signoff"


def unresolved_blockers(analysis: Optional[dict[str, Any]]) -> list[dict[str, Any]]:
    """Blocking readiness issues the AI is not allowed to fix (they would otherwise pass silently)."""
    issues = ((analysis or {}).get("readiness") or {}).get("issues") or []
    return [
        i
        for i in issues
        if isinstance(i, dict)
        and i.get("deployment_blocking")
        and not (i.get("resolution") or {}).get("agent_allowed")
    ]
