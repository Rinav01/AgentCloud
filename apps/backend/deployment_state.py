"""deployment_state.py
----------------------
Durable state machine, optimistic concurrency control (OCC), failure classification,
and immutable workspace artifact tracking for Member 4 orchestration.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import StrEnum
from threading import RLock
from typing import Any, Optional
from uuid import uuid4

from adapters.contracts import NormalizedIssue, ValidatedScanReport, TestResult, RemediationResult, DeploymentHandle


class DeploymentState(StrEnum):
    QUEUED = "QUEUED"
    SCANNING = "SCANNING"
    SCAN_COMPLETED = "SCAN_COMPLETED"
    SANDBOX_PROVISIONING = "SANDBOX_PROVISIONING"
    TESTING = "TESTING"
    REMEDIATION_REQUIRED = "REMEDIATION_REQUIRED"
    REMEDIATING = "REMEDIATING"
    RE_TESTING = "RE_TESTING"
    PASSED = "PASSED"
    BLOCKED = "BLOCKED"
    DEPLOYING = "DEPLOYING"
    RUNNING = "RUNNING"
    FAILED = "FAILED"
    FAILED_ROLLED_BACK = "FAILED_ROLLED_BACK"
    ERROR = "ERROR"
    CANCELLING = "CANCELLING"
    CANCELLED = "CANCELLED"


ALLOWED_TRANSITIONS: dict[DeploymentState, set[DeploymentState]] = {
    DeploymentState.QUEUED: {DeploymentState.SCANNING, DeploymentState.CANCELLING, DeploymentState.ERROR},
    DeploymentState.SCANNING: {DeploymentState.SCAN_COMPLETED, DeploymentState.CANCELLING, DeploymentState.FAILED, DeploymentState.ERROR},
    DeploymentState.SCAN_COMPLETED: {DeploymentState.SANDBOX_PROVISIONING, DeploymentState.BLOCKED, DeploymentState.CANCELLING, DeploymentState.ERROR},
    DeploymentState.SANDBOX_PROVISIONING: {DeploymentState.TESTING, DeploymentState.CANCELLING, DeploymentState.ERROR},
    DeploymentState.TESTING: {DeploymentState.PASSED, DeploymentState.REMEDIATION_REQUIRED, DeploymentState.FAILED, DeploymentState.CANCELLING, DeploymentState.ERROR},
    DeploymentState.REMEDIATION_REQUIRED: {DeploymentState.REMEDIATING, DeploymentState.BLOCKED, DeploymentState.FAILED, DeploymentState.CANCELLING, DeploymentState.ERROR},
    DeploymentState.REMEDIATING: {DeploymentState.RE_TESTING, DeploymentState.FAILED, DeploymentState.CANCELLING, DeploymentState.ERROR},
    DeploymentState.RE_TESTING: {DeploymentState.PASSED, DeploymentState.REMEDIATION_REQUIRED, DeploymentState.FAILED, DeploymentState.CANCELLING, DeploymentState.ERROR},
    DeploymentState.PASSED: {DeploymentState.DEPLOYING, DeploymentState.BLOCKED, DeploymentState.CANCELLING, DeploymentState.ERROR},
    DeploymentState.BLOCKED: {DeploymentState.QUEUED, DeploymentState.SCANNING, DeploymentState.DEPLOYING, DeploymentState.FAILED, DeploymentState.CANCELLING, DeploymentState.ERROR},  # Can unblock or re-scan
    DeploymentState.DEPLOYING: {
        DeploymentState.RUNNING,
        DeploymentState.FAILED,
        DeploymentState.FAILED_ROLLED_BACK,
        DeploymentState.CANCELLING,
        DeploymentState.ERROR,
    },
    DeploymentState.CANCELLING: {DeploymentState.CANCELLED, DeploymentState.ERROR},
    DeploymentState.RUNNING: {DeploymentState.QUEUED, DeploymentState.SCANNING, DeploymentState.ERROR},
    DeploymentState.FAILED: {DeploymentState.QUEUED, DeploymentState.SCANNING},
    DeploymentState.FAILED_ROLLED_BACK: {DeploymentState.QUEUED, DeploymentState.SCANNING},
    DeploymentState.CANCELLED: {DeploymentState.QUEUED, DeploymentState.SCANNING},
    DeploymentState.ERROR: {DeploymentState.QUEUED, DeploymentState.SCANNING},
}


class ConcurrencyConflictError(Exception):
    """Raised when an optimistic concurrency update fails due to a version conflict."""


class InvalidStateTransitionError(ValueError):
    """Raised when attempting an unauthorized or out-of-order state transition."""


class GateValidationError(ValueError):
    """Raised when pre-deployment gates fail validation."""


@dataclass
class RemediationAttemptRecord:
    attempt_number: int
    git_diff: str
    files_modified: list[str]
    timestamp: datetime = field(default_factory=lambda: datetime.now(timezone.utc))


@dataclass
class DeploymentRecord:
    id: str
    repository: dict[str, Any]
    owner_key: str = ""
    state: DeploymentState = DeploymentState.QUEUED
    version: int = 1
    initial_commit_sha: Optional[str] = None
    approved_artifact_hash: Optional[str] = None
    workspace_snapshot_uri: Optional[str] = None
    
    # Execution artifacts
    scan_report: Optional[ValidatedScanReport] = None
    last_test_result: Optional[TestResult] = None
    deployment_handle: Optional[DeploymentHandle] = None
    remediation_history: list[RemediationAttemptRecord] = field(default_factory=list)
    
    # Audit & Tracking
    events: list[dict[str, Any]] = field(default_factory=list)
    sandbox_id: Optional[str] = None
    error: Optional[str] = None
    created_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    
    # Gates and approvals
    requires_manual_approval: bool = False
    approved_by: Optional[str] = None
    approval_expires_at: Optional[datetime] = None
    previous_stable_image: Optional[str] = None

    def calculate_artifact_hash(self, workspace_content: bytes) -> str:
        """Create a cryptographic digest of the workspace archive."""
        return hashlib.sha256(workspace_content).hexdigest()


def compute_workspace_artifact_hash(
    sandbox_id: str,
    commit_sha: str,
    remediation_attempt: int,
    git_diff: str = "",
) -> str:
    """Compute a deterministic SHA-256 hash binding sandbox, revision, attempt, and exact diff bytes."""
    h = hashlib.sha256()
    h.update(f"{sandbox_id}:{remediation_attempt}:{commit_sha}".encode("utf-8"))
    if git_diff:
        h.update(b"\x00DIFF\x00")
        h.update(git_diff.encode("utf-8"))
    return h.hexdigest()


class DurableDeploymentStore:
    """Thread-safe, optimistic-locking in-memory repository store for unit tests.
    Runtime deployments persist to PostgreSQL via ``SqlDurableDeploymentStore``.
    """

    def __init__(self, persistence_path: Optional[str] = None) -> None:  # persistence_path kept for call-site compat
        self._deployments: dict[str, DeploymentRecord] = {}
        self._lock = RLock()

    def _load(self) -> None:
        return None

    def _save(self) -> None:
        return None

    def create(
        self,
        repository: Optional[dict[str, Any]] = None,
        initial_commit_sha: Optional[str] = None,
        deployment_id: Optional[str] = None,
        owner_key: str = "",
        approval_expires_at: Optional[datetime] = None,
    ) -> DeploymentRecord:
        with self._lock:
            dep_id = deployment_id or str(uuid4())
            record = DeploymentRecord(
                id=dep_id,
                repository=repository or {},
                owner_key=owner_key,
                initial_commit_sha=initial_commit_sha,
                approval_expires_at=approval_expires_at,
                state=DeploymentState.QUEUED,
                version=1,
            )
            record.events.append({
                "state": DeploymentState.QUEUED,
                "version": 1,
                "timestamp": record.created_at.isoformat(),
            })
            self._deployments[dep_id] = record
            self._save()
            return record

    def get(self, deployment_id: str) -> Optional[DeploymentRecord]:
        with self._lock:
            return self._deployments.get(deployment_id)

    def list_all(self) -> list[DeploymentRecord]:
        with self._lock:
            return list(self._deployments.values())

    def list_for_owner(self, owner_key: str) -> list[DeploymentRecord]:
        with self._lock:
            return [d for d in self._deployments.values() if d.owner_key == owner_key]

    def delete(self, deployment_id: str) -> None:
        with self._lock:
            if deployment_id in self._deployments:
                del self._deployments[deployment_id]

    def update_fields(self, deployment_id: str, **updates: Any) -> Optional[DeploymentRecord]:
        with self._lock:
            record = self._deployments.get(deployment_id)
            if not record:
                return None
            for key, val in updates.items():
                if hasattr(record, key):
                    setattr(record, key, val)
            record.updated_at = datetime.now(timezone.utc)
            return record

    def record_remediation_attempt(self, deployment_id: str, attempt: RemediationAttemptRecord) -> None:
        with self._lock:
            record = self._deployments.get(deployment_id)
            if record and attempt not in record.remediation_history:
                record.remediation_history.append(attempt)

    def transition(
        self,
        deployment_id: str,
        target_state: DeploymentState,
        expected_version: int,
        error: Optional[str] = None,
        **updates: Any,
    ) -> DeploymentRecord:
        with self._lock:
            record = self._deployments.get(deployment_id)
            if not record:
                raise KeyError(f"Deployment {deployment_id} not found")

            # Optimistic Concurrency Control Check
            if record.version != expected_version:
                raise ConcurrencyConflictError(
                    f"Version conflict for deployment {deployment_id}: expected {expected_version}, got {record.version}"
                )

            # State Transition Verification
            if target_state not in ALLOWED_TRANSITIONS[record.state]:
                raise InvalidStateTransitionError(
                    f"Cannot transition from {record.state} to {target_state}"
                )

            record.state = target_state
            record.version += 1
            record.updated_at = datetime.now(timezone.utc)
            if error:
                record.error = error

            for key, val in updates.items():
                if hasattr(record, key):
                    setattr(record, key, val)

            record.events.append({
                "state": target_state,
                "version": record.version,
                "error": error,
                "timestamp": record.updated_at.isoformat(),
            })
            self._save()
            return record


DurableDeploymentState = DeploymentState
