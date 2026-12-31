"""contracts.py
---------------------
Formal service interface contracts and protocols for the deployment orchestration pipeline.
Decouples Member 4's orchestration engine from the concrete implementation details of
Members 3, 5, and 6.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import StrEnum
from typing import Any, Optional


# ---------------------------------------------------------------------------
# Domain Exceptions
# ---------------------------------------------------------------------------

class ServiceAdapterError(Exception):
    """Base exception for all service adapter errors."""


class TransientInfrastructureError(ServiceAdapterError):
    """Temporary infrastructure failure (e.g. network timeout, docker socket busy).
    Eligible for infrastructure-level backoff retry."""


class PermanentServiceError(ServiceAdapterError):
    """Unrecoverable failure (e.g. invalid credentials, corrupted git repo, malformed schema)."""


class RevisionNotFoundError(PermanentServiceError):
    """Specified git revision / commit SHA was not found in the repository."""


class ReportSchemaMismatchError(PermanentServiceError):
    """The analyzer report does not match the expected schema or is missing required fields."""


class ArtifactMismatchError(PermanentServiceError):
    """The workspace snapshot hash does not match the approved artifact hash."""


class HealthCheckTimeoutError(PermanentServiceError):
    """Deployed application failed health checks within the allotted timeout window."""


# ---------------------------------------------------------------------------
# Data Models / Transfer Objects
# ---------------------------------------------------------------------------

class IssueSeverity(StrEnum):
    BLOCKER = "error"
    WARNING = "warning"
    INFO = "info"


@dataclass
class NormalizedIssue:
    id: str
    severity: IssueSeverity
    deployment_blocking: bool
    component: str
    message: str
    remediable_by_agent: bool
    target_path: Optional[str] = None
    actions: list[str] = field(default_factory=list)


@dataclass
class ValidatedScanReport:
    repository_name: str
    commit_sha: str
    deployment_ready: bool
    blocking_count: int
    warning_count: int
    issues: list[NormalizedIssue]
    raw_analysis: dict[str, Any]
    scanned_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))


@dataclass
class SandboxHandle:
    sandbox_id: str
    workspace_path: str
    status: str
    created_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))


@dataclass
class TestResult:
    passed: bool
    exit_code: int
    stdout: str
    stderr: str
    duration_ms: int = 0
    test_suite: Optional[str] = None
    error_summary: Optional[str] = None


@dataclass
class RemediationResult:
    status: str  # SUCCESS | PARTIAL | FAILED
    attempt: int
    files_modified: list[str]
    git_diff: str
    tool_calls_count: int
    resolved_issues: list[str] = field(default_factory=list)
    unresolved_issues: list[str] = field(default_factory=list)
    error: Optional[str] = None


@dataclass
class DeploymentHandle:
    deployment_id: str
    artifact_hash: str
    container_id: Optional[str] = None
    url: Optional[str] = None
    health_status: str = "UNKNOWN"
    metadata: dict[str, Any] = field(default_factory=dict)


# ---------------------------------------------------------------------------
# Adapter Protocols / Abstract Base Classes
# ---------------------------------------------------------------------------

class AnalyzerAdapter(ABC):
    @abstractmethod
    async def scan_repository(
        self,
        repository_info: dict[str, Any],
        target_revision: Optional[str] = None,
        timeout_seconds: int = 120,
    ) -> ValidatedScanReport:
        """Run repository analyzer on the specified revision and produce a validated scan report."""


class SandboxAdapter(ABC):
    @abstractmethod
    async def create_sandbox(
        self,
        workspace_path: str,
        resource_limits: Optional[dict[str, Any]] = None,
        timeout_seconds: int = 180,
    ) -> SandboxHandle:
        """Create an isolated execution container with strict resource limits."""

    @abstractmethod
    async def destroy_sandbox(self, sandbox_id: str) -> None:
        """Safely and idempotently terminate and cleanup the sandbox resources."""


class TesterAdapter(ABC):
    @abstractmethod
    async def run_tests(
        self,
        sandbox: SandboxHandle,
        analysis: ValidatedScanReport,
        timeout_seconds: int = 180,
    ) -> TestResult:
        """Execute default build, linting, and automated test suites inside the sandbox."""


class AgentAdapter(ABC):
    @abstractmethod
    async def remediate_issues(
        self,
        sandbox: SandboxHandle,
        issues: list[NormalizedIssue],
        analysis: ValidatedScanReport,
        test_failure_summary: Optional[str] = None,
        attempt: int = 1,
    ) -> RemediationResult:
        """Trigger Member 5 AI Remediation Agent to fix code/config defects inside the sandbox."""


class DeployerAdapter(ABC):
    @abstractmethod
    async def deploy_artifact(
        self,
        sandbox: SandboxHandle,
        artifact_hash: str,
        analysis: ValidatedScanReport,
        timeout_seconds: int = 120,
    ) -> DeploymentHandle:
        """Deploy the verified, approved immutable workspace artifact."""

    @abstractmethod
    async def verify_health(
        self,
        deployment_handle: DeploymentHandle,
        timeout_seconds: int = 60,
    ) -> bool:
        """Perform readiness and liveness health checks on the deployed application."""
