"""Unit tests for approval_policy: which blocked deployments may be approved."""

import pytest

from approval_policy import (
    GATE_AWAITING_SIGNOFF,
    GATE_MISSING_DIGEST,
    GATE_TESTS_FAILED,
    SECURITY_BLOCKER_PREFIX,
    block_reason,
    is_approvable,
    unresolved_blockers,
)


@pytest.mark.parametrize(
    "error,expected",
    [
        (f"{SECURITY_BLOCKER_PREFIX}: secret committed", "security_finding"),
        (GATE_TESTS_FAILED, "tests_failed"),
        (GATE_MISSING_DIGEST, "missing_digest"),
        (GATE_AWAITING_SIGNOFF, "awaiting_signoff"),
        ("Something odd happened", "unknown"),
        ("", "unknown"),
    ],
)
def test_block_reason_from_pipeline_message(error, expected):
    assert block_reason("BLOCKED", error) == expected


def test_only_signoff_is_approvable():
    assert is_approvable("awaiting_signoff")
    for reason in ("security_finding", "tests_failed", "missing_digest", "unknown", None):
        assert not is_approvable(reason)


def test_no_reason_when_not_blocked():
    assert block_reason("AWAITING_APPROVAL", GATE_TESTS_FAILED) is None


def test_empty_message_at_signoff_stage_counts_as_signoff():
    # The pipeline sets an approval expiry only at the final sign-off gate.
    assert block_reason("BLOCKED", None, at_signoff_stage=True) == "awaiting_signoff"


def test_unresolved_blockers_are_blocking_issues_the_ai_may_not_fix():
    analysis = {
        "readiness": {
            "issues": [
                {"id": "SECRET_IN_REPO", "deployment_blocking": True, "resolution": {"agent_allowed": False}},
                {"id": "NO_DOCKERFILE", "deployment_blocking": True, "resolution": {"agent_allowed": True}},
                {"id": "PORT_WARNING", "deployment_blocking": False, "resolution": {"agent_allowed": False}},
                {"id": "NO_RESOLUTION", "deployment_blocking": True},
            ]
        }
    }
    assert [i["id"] for i in unresolved_blockers(analysis)] == ["SECRET_IN_REPO", "NO_RESOLUTION"]
    assert unresolved_blockers(None) == []
