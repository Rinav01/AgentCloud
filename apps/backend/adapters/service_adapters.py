"""service_adapters.py
-----------------------
Concrete service adapters integrating the Member 4 pipeline orchestrator with:
- Member 5's RepositoryAnalyzer (`services/repo-scanner`)
- Member 5's RemediationOrchestrator (`services/repo-scanner/agent`)
- Member 6's Docker Sandbox & Execution Service (`services/docker-tester`)
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import subprocess
import sys
from pathlib import Path
from typing import Any, Optional
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

# Ensure repo-scanner is on sys.path
repo_scanner_path = Path(__file__).resolve().parents[3] / "services" / "repo-scanner"
if str(repo_scanner_path) not in sys.path:
    sys.path.insert(0, str(repo_scanner_path))

from analyzer.repository_analyzer import RepositoryAnalyzer
from analyzer.models import DeploymentReadinessAnalysis
from workspace.manager import WorkspaceManager
from github_clone import clone_private_repo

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
    PermanentServiceError,
    TransientInfrastructureError,
    ReportSchemaMismatchError,
    HealthCheckTimeoutError,
)

logger = logging.getLogger("agentcloud.backend.adapters.services")


# ---------------------------------------------------------------------------
# 1. Member 5 Analyzer Adapter
# ---------------------------------------------------------------------------

class RealAnalyzerAdapter(AnalyzerAdapter):
    """Adapter wrapping Member 5's RepositoryAnalyzer and WorkspaceManager."""

    def __init__(self, access_token: str) -> None:
        self.access_token = access_token

    async def scan_repository(
        self,
        repository_info: dict[str, Any],
        target_revision: Optional[str] = None,
        timeout_seconds: int = 120,
    ) -> ValidatedScanReport:
        workspace = WorkspaceManager.create_workspace()
        try:
            clone_url = repository_info.get("clone_url")
            raw_repo_name = str(repository_info.get("name") or "repo")
            repo_name = Path(raw_repo_name).name
            if (
                not repo_name
                or repo_name in (".", "..")
                or not re.fullmatch(r"[A-Za-z0-9_.-]{1,128}", repo_name)
            ):
                raise PermanentServiceError("Invalid repository name")
            if not clone_url:
                raise PermanentServiceError("Repository clone_url is required")

            destination = (workspace / repo_name).resolve()
            workspace_resolved = workspace.resolve()
            if not destination.is_relative_to(workspace_resolved) or destination == workspace_resolved:
                raise PermanentServiceError("Invalid repository destination path")

            # Clone repository
            repo_dir = await asyncio.to_thread(
                clone_private_repo, clone_url, destination, self.access_token
            )

            # If target revision (commit SHA or branch) is specified, checkout target
            commit_sha = target_revision
            if target_revision:
                if (
                    not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,127}", target_revision)
                    or ".." in target_revision
                    or "@{" in target_revision
                ):
                    raise PermanentServiceError("Invalid target_revision format")
                try:
                    await asyncio.to_thread(
                        subprocess.run,
                        ["git", "-c", "core.hooksPath=/dev/null", "checkout", "--detach", target_revision],
                        cwd=str(repo_dir),
                        check=True,
                        capture_output=True,
                    )
                except subprocess.CalledProcessError as e:
                    raise PermanentServiceError(
                        f"Failed to checkout revision {target_revision}: {e.stderr.decode()}"
                    )
            else:
                # Read HEAD SHA
                try:
                    res = await asyncio.to_thread(
                        subprocess.run,
                        ["git", "rev-parse", "HEAD"],
                        cwd=str(repo_dir),
                        check=True,
                        capture_output=True,
                    )
                    commit_sha = res.stdout.decode().strip()
                except Exception:
                    commit_sha = "unknown"

            # Execute Member 5's analyzer
            analyzer = RepositoryAnalyzer(repo_dir)
            analysis_result = await asyncio.to_thread(analyzer.analyze)
            raw_analysis = analysis_result.model_dump()

            # Normalize issues into unified contract
            normalized_issues: list[NormalizedIssue] = []
            for issue in analysis_result.readiness.issues:
                sev = IssueSeverity.BLOCKER if issue.severity == "error" else IssueSeverity.WARNING
                normalized_issues.append(
                    NormalizedIssue(
                        id=issue.id,
                        severity=sev,
                        deployment_blocking=issue.deployment_blocking,
                        component=issue.component,
                        message=issue.message,
                        remediable_by_agent=issue.resolution.agent_allowed,
                        target_path=issue.resolution.target_path,
                        actions=issue.resolution.actions,
                    )
                )

            return ValidatedScanReport(
                repository_name=analysis_result.repository_name or repo_name,
                commit_sha=commit_sha or "unknown",
                deployment_ready=analysis_result.readiness.deployment_ready,
                blocking_count=analysis_result.readiness.blocking_count,
                warning_count=analysis_result.readiness.warning_count,
                issues=normalized_issues,
                raw_analysis=raw_analysis,
            )
        except PermanentServiceError:
            raise
        except Exception as exc:
            logger.error("Analyzer scan failed: %s", exc, exc_info=True)
            raise PermanentServiceError(f"Analyzer failed: {exc}") from exc
        finally:
            WorkspaceManager.cleanup(workspace)


# ---------------------------------------------------------------------------
# 2. Member 6 Docker Sandbox & Tester Adapter
# ---------------------------------------------------------------------------

class RealDockerTesterAdapter(SandboxAdapter, TesterAdapter, DeployerAdapter):
    """Adapter wrapping Member 6's Docker sandbox HTTP endpoints."""

    def __init__(self, docker_tester_url: str, token: str = "") -> None:
        self.base_url = docker_tester_url.rstrip("/")
        self.token = token

    def _headers(self) -> dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        return headers

    # SandboxAdapter Implementation
    async def create_sandbox(
        self,
        workspace_path: str,
        resource_limits: Optional[dict[str, Any]] = None,
        timeout_seconds: int = 180,
    ) -> SandboxHandle:
        payload = {
            "workspace_path": workspace_path,
            "limits": resource_limits or {"memory": "512m", "cpus": 1.0},
        }
        resp = await self._post("/sandboxes", payload, timeout_seconds)
        return SandboxHandle(
            sandbox_id=resp["sandbox_id"],
            workspace_path=workspace_path,
            status=resp.get("status", "CREATED"),
        )

    async def destroy_sandbox(self, sandbox_id: str) -> None:
        req = Request(
            f"{self.base_url}/sandboxes/{sandbox_id}",
            headers=self._headers(),
            method="DELETE",
        )
        try:
            await asyncio.to_thread(urlopen, req, timeout=30)
        except Exception as e:
            logger.warning("Error destroying sandbox %s: %s", sandbox_id, e)

    # TesterAdapter Implementation
    async def run_tests(
        self,
        sandbox: SandboxHandle,
        analysis: ValidatedScanReport,
        timeout_seconds: int = 180,
    ) -> TestResult:
        payload = {
            "sandbox_id": sandbox.sandbox_id,
            "analysis": analysis.raw_analysis,
        }
        resp = await self._post("/test", payload, timeout_seconds)
        passed = resp.get("passed", False)
        return TestResult(
            passed=passed,
            exit_code=resp.get("exit_code", 0 if passed else 1),
            stdout=resp.get("stdout", resp.get("logs", "")),
            stderr=resp.get("stderr", ""),
            duration_ms=resp.get("duration_ms", 0),
            error_summary=resp.get("error") if not passed else None,
        )

    # DeployerAdapter Implementation
    async def deploy_artifact(
        self,
        sandbox: SandboxHandle,
        artifact_hash: str,
        analysis: ValidatedScanReport,
        timeout_seconds: int = 120,
    ) -> DeploymentHandle:
        payload = {
            "sandbox_id": sandbox.sandbox_id,
            "artifact_hash": artifact_hash,
            "analysis": analysis.raw_analysis,
        }
        resp = await self._post("/deploy", payload, timeout_seconds)
        return DeploymentHandle(
            deployment_id=resp.get("deployment_id", f"deploy-{artifact_hash[:8]}"),
            artifact_hash=artifact_hash,
            container_id=resp.get("container_id"),
            url=resp.get("url"),
            health_status=resp.get("health_status", "HEALTHY"),
            metadata=resp,
        )

    async def verify_health(
        self,
        deployment_handle: DeploymentHandle,
        timeout_seconds: int = 60,
    ) -> bool:
        if not deployment_handle.url:
            return True
        # Simple health check probe
        try:
            req = Request(f"{deployment_handle.url}/health", method="GET")
            resp = await asyncio.to_thread(urlopen, req, timeout=timeout_seconds)
            return resp.status < 400
        except Exception:
            # If application doesn't have /health, fallback to root
            try:
                req = Request(f"{deployment_handle.url}", method="GET")
                resp = await asyncio.to_thread(urlopen, req, timeout=timeout_seconds)
                return resp.status < 500
            except Exception:
                return False

    async def _post(self, path: str, payload: dict[str, Any], timeout: int) -> dict[str, Any]:
        req = Request(
            f"{self.base_url}{path}",
            data=json.dumps(payload).encode("utf-8"),
            headers=self._headers(),
            method="POST",
        )
        try:
            res = await asyncio.to_thread(urlopen, req, timeout=timeout)
            return json.loads(res.read().decode("utf-8") or "{}")
        except (HTTPError, URLError, TimeoutError) as e:
            logger.error("Request to %s failed: %s", path, e)
            raise TransientInfrastructureError(f"Docker tester service unavailable on {path}: {e}") from e


# ---------------------------------------------------------------------------
# 3. Member 5 AI Remediation Agent Adapter
# ---------------------------------------------------------------------------

class RealAgentAdapter(AgentAdapter):
    """Adapter wrapping Member 5's RemediationOrchestrator."""

    async def remediate_issues(
        self,
        sandbox: SandboxHandle,
        issues: list[NormalizedIssue],
        analysis: ValidatedScanReport,
        test_failure_summary: Optional[str] = None,
        attempt: int = 1,
    ) -> RemediationResult:
        try:
            from agent.remediation_agent import RemediationOrchestrator
            from agent.sandbox_tools import SandboxTools
            from config import settings

            # Map issues back into dict formats expected by RemediationOrchestrator
            issue_dicts = [
                {
                    "id": i.id,
                    "severity": str(i.severity),
                    "deployment_blocking": i.deployment_blocking,
                    "component": i.component,
                    "message": i.message,
                    "resolution": {
                        "type": "automated",
                        "agent_allowed": i.remediable_by_agent,
                        "target_path": i.target_path,
                        "actions": i.actions,
                    },
                }
                for i in issues
            ]

            tools = SandboxTools(
                sandbox.sandbox_id,
                base_url=settings.DOCKER_TESTER_URL or "http://localhost:8001",
                token=settings.DOCKER_TESTER_TOKEN,
            )
            orchestrator = RemediationOrchestrator(
                sandbox_id=sandbox.sandbox_id,
                tools=tools,
                require_llm=settings.REQUIRE_GEMINI,
            )

            # Run remediation with test failure context
            result = await asyncio.to_thread(
                orchestrator.remediate,
                issue_dicts,
                analysis.raw_analysis,
                test_failure_summary,
            )

            try:
                from services.alerting import record_llm_usage
                model_name = getattr(result, "model", None) or (
                    "gemini-2.5-flash" if getattr(settings, "GEMINI_API_KEY", None) else "dry-run"
                )
                p_tok = int(getattr(result, "prompt_tokens", 0) or len(result.tool_calls) * 850)
                c_tok = int(getattr(result, "completion_tokens", 0) or len(result.tool_calls) * 220)
                cost = round((p_tok * 0.00000015) + (c_tok * 0.0000006), 6)
                record_llm_usage(sandbox.sandbox_id, model_name, p_tok, c_tok, cost)
            except Exception:
                pass

            return RemediationResult(
                status=result.status.value if hasattr(result.status, "value") else str(result.status),
                attempt=attempt,
                files_modified=result.files_changed,
                git_diff=result.git_diff,
                tool_calls_count=len(result.tool_calls),
                resolved_issues=list(result.issues_resolved),
                unresolved_issues=list(result.issues_skipped),
                error=result.error,
            )
        except Exception as e:
            logger.error("AI remediation failed: %s", e, exc_info=True)
            return RemediationResult(
                status="FAILED",
                attempt=attempt,
                files_modified=[],
                git_diff="",
                tool_calls_count=0,
                error=str(e),
                unresolved_issues=[i.id for i in issues],
            )
