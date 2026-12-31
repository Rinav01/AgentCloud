"""mock_adapters.py
-------------------
In-memory mock implementations of the service adapter contracts for testing and verification.
"""

from __future__ import annotations

import hashlib
from typing import Any, Optional

from .contracts import (
    AnalyzerAdapter,
    SandboxAdapter,
    TesterAdapter,
    AgentAdapter,
    DeployerAdapter,
    NormalizedIssue,
    ValidatedScanReport,
    SandboxHandle,
    TestResult,
    RemediationResult,
    DeploymentHandle,
    IssueSeverity,
    ArtifactMismatchError,
)


class MockAnalyzerAdapter(AnalyzerAdapter):
    def __init__(self, issues: Optional[list[NormalizedIssue]] = None, commit_sha: str = "abc1234") -> None:
        self.issues = issues or []
        self.commit_sha = commit_sha
        self.call_count = 0

    async def scan_repository(
        self,
        repository_info: dict[str, Any],
        target_revision: Optional[str] = None,
        timeout_seconds: int = 120,
    ) -> ValidatedScanReport:
        self.call_count += 1
        sha = self.commit_sha if self.commit_sha else (target_revision or "head-sha")
        blocking = [i for i in self.issues if i.deployment_blocking]
        warnings = [i for i in self.issues if not i.deployment_blocking]
        return ValidatedScanReport(
            repository_name=repository_info.get("name", "test-repo"),
            commit_sha=sha,
            deployment_ready=len(blocking) == 0,
            blocking_count=len(blocking),
            warning_count=len(warnings),
            issues=list(self.issues),
            raw_analysis={"framework": "fastapi", "mock": True},
        )


class MockSandboxAdapter(SandboxAdapter):
    def __init__(self) -> None:
        self.created_sandboxes: list[str] = []
        self.destroyed_sandboxes: list[str] = []

    async def create_sandbox(
        self,
        workspace_path: str,
        resource_limits: Optional[dict[str, Any]] = None,
        timeout_seconds: int = 180,
    ) -> SandboxHandle:
        sandbox_id = f"mock-sbx-{len(self.created_sandboxes) + 1}"
        self.created_sandboxes.append(sandbox_id)
        return SandboxHandle(
            sandbox_id=sandbox_id,
            workspace_path=workspace_path,
            status="RUNNING",
        )

    async def destroy_sandbox(self, sandbox_id: str) -> None:
        self.destroyed_sandboxes.append(sandbox_id)


class MockTesterAdapter(TesterAdapter):
    def __init__(self, will_pass: bool = True, error_msg: Optional[str] = None) -> None:
        self.will_pass = will_pass
        self.error_msg = error_msg
        self.run_count = 0

    async def run_tests(
        self,
        sandbox: SandboxHandle,
        analysis: ValidatedScanReport,
        timeout_seconds: int = 180,
    ) -> TestResult:
        self.run_count += 1
        if self.will_pass:
            return TestResult(
                passed=True,
                exit_code=0,
                stdout="All test suites passed cleanly.",
                stderr="",
                duration_ms=450,
            )
        return TestResult(
            passed=False,
            exit_code=1,
            stdout="",
            stderr=self.error_msg or "AssertionError: Expected 200 OK, got 500",
            duration_ms=250,
            error_summary=self.error_msg or "Tests failed",
        )


class MockAgentAdapter(AgentAdapter):
    def __init__(self, will_fix: bool = True) -> None:
        self.will_fix = will_fix
        self.attempt_history: list[int] = []

    async def remediate_issues(
        self,
        sandbox: SandboxHandle,
        issues: list[NormalizedIssue],
        analysis: ValidatedScanReport,
        test_failure_summary: Optional[str] = None,
        attempt: int = 1,
    ) -> RemediationResult:
        self.attempt_history.append(attempt)
        if self.will_fix:
            return RemediationResult(
                status="SUCCESS",
                attempt=attempt,
                files_modified=["Dockerfile", "main.py"],
                git_diff="--- a/Dockerfile\n+++ b/Dockerfile\n@@ -1 +1 @@\n-EXPOSE 80\n+EXPOSE 8000",
                tool_calls_count=3,
                resolved_issues=[i.id for i in issues],
            )
        return RemediationResult(
            status="FAILED",
            attempt=attempt,
            files_modified=[],
            git_diff="",
            tool_calls_count=1,
            error="Agent was unable to determine root cause.",
            unresolved_issues=[i.id for i in issues],
        )


class MockDeployerAdapter(DeployerAdapter):
    def __init__(self, will_healthcheck_pass: bool = True) -> None:
        self.will_healthcheck_pass = will_healthcheck_pass
        self.deployed_artifacts: list[str] = []

    async def deploy_artifact(
        self,
        sandbox: SandboxHandle,
        artifact_hash: str,
        analysis: ValidatedScanReport,
        timeout_seconds: int = 120,
    ) -> DeploymentHandle:
        self.deployed_artifacts.append(artifact_hash)
        return DeploymentHandle(
            deployment_id=f"deploy-{artifact_hash[:8]}",
            artifact_hash=artifact_hash,
            container_id=f"container-{artifact_hash[:8]}",
            url=f"http://app-{artifact_hash[:8]}.internal.agentcloud.dev",
            health_status="HEALTHY" if self.will_healthcheck_pass else "UNHEALTHY",
        )

    async def verify_health(
        self,
        deployment_handle: DeploymentHandle,
        timeout_seconds: int = 60,
    ) -> bool:
        return self.will_healthcheck_pass
