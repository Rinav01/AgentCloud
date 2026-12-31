"""test_service_adapters.py
----------------------------
Tests for concrete service adapters verifying parsing, error handling,
and interface adherence against Member 5's analyzer models.
"""

import asyncio
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

backend_dir = Path(__file__).resolve().parents[1]
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

repo_scanner_path = Path(__file__).resolve().parents[3] / "services" / "repo-scanner"
if str(repo_scanner_path) not in sys.path:
    sys.path.insert(0, str(repo_scanner_path))

from adapters.contracts import IssueSeverity, TransientInfrastructureError
from adapters.service_adapters import RealAnalyzerAdapter, RealDockerTesterAdapter
from analyzer.models import DeploymentReadinessAnalysis, ReadinessOutput, ReadinessIssueInfo, ResolutionInfo


class ServiceAdaptersTests(unittest.TestCase):
    @patch("adapters.service_adapters.subprocess.run")
    @patch("adapters.service_adapters.WorkspaceManager")
    @patch("adapters.service_adapters.clone_private_repo")
    @patch("adapters.service_adapters.RepositoryAnalyzer")
    def test_analyzer_adapter_maps_report_and_issues(self, mock_analyzer_cls, mock_clone, mock_workspace_mgr, mock_subproc):
        mock_subproc.return_value = MagicMock(returncode=0, stdout=b"sha12345\n")
        mock_workspace_mgr.create_workspace.return_value = Path("/tmp/mock_ws")
        mock_clone.return_value = Path("/tmp/mock_ws/demo")

        # Mock readiness analysis output from Member 5
        mock_analysis = DeploymentReadinessAnalysis(
            repository_name="demo-repo",
            readiness=ReadinessOutput(
                deployment_ready=False,
                blocking_count=1,
                warning_count=0,
                issues=[
                    ReadinessIssueInfo(
                        id="DOCKERFILE_MISSING",
                        severity="error",
                        deployment_blocking=True,
                        component="docker",
                        message="Missing Dockerfile",
                        resolution=ResolutionInfo(
                            type="automated",
                            agent_allowed=True,
                            target_path="Dockerfile",
                            actions=["generate_dockerfile"],
                        ),
                    )
                ],
            ),
        )

        mock_analyzer_instance = MagicMock()
        mock_analyzer_instance.analyze.return_value = mock_analysis
        mock_analyzer_cls.return_value = mock_analyzer_instance

        adapter = RealAnalyzerAdapter(access_token="fake-token")
        report = asyncio.run(adapter.scan_repository(
            {"name": "demo-repo", "clone_url": "https://example.com/demo.git"},
            target_revision="sha12345",
        ))

        self.assertEqual(report.repository_name, "demo-repo")
        self.assertEqual(report.commit_sha, "sha12345")
        self.assertEqual(report.blocking_count, 1)
        self.assertEqual(len(report.issues), 1)
        self.assertEqual(report.issues[0].id, "DOCKERFILE_MISSING")
        self.assertEqual(report.issues[0].severity, IssueSeverity.BLOCKER)
        self.assertTrue(report.issues[0].remediable_by_agent)

    @patch("adapters.service_adapters.urlopen")
    def test_docker_tester_adapter_translates_network_error(self, mock_urlopen):
        from urllib.error import URLError
        mock_urlopen.side_effect = URLError("Connection refused")

        adapter = RealDockerTesterAdapter(docker_tester_url="http://localhost:9999")
        with self.assertRaises(TransientInfrastructureError):
            asyncio.run(adapter.create_sandbox(workspace_path="/tmp/test"))

    @patch("adapters.service_adapters.urlopen")
    def test_docker_tester_adapter_sends_bearer_token(self, mock_urlopen):
        mock_resp = MagicMock()
        mock_resp.read.return_value = b'{"sandbox_id": "sbx-1", "status": "CREATED"}'
        mock_urlopen.return_value = mock_resp

        adapter = RealDockerTesterAdapter(docker_tester_url="http://localhost:9999", token="secret-dt-token")
        handle = asyncio.run(adapter.create_sandbox(workspace_path="/tmp/test"))
        self.assertEqual(handle.sandbox_id, "sbx-1")

        req = mock_urlopen.call_args[0][0]
        self.assertEqual(req.get_header("Authorization"), "Bearer secret-dt-token")

    @patch("agent.remediation_agent.RemediationOrchestrator")
    @patch("agent.sandbox_tools.SandboxTools")
    def test_agent_adapter_passes_failure_context_and_tools(self, mock_tools_cls, mock_orch_cls):
        from adapters.contracts import NormalizedIssue, SandboxHandle, ValidatedScanReport
        from adapters.service_adapters import RealAgentAdapter

        mock_orch_instance = MagicMock()
        mock_orch_instance.remediate.return_value = MagicMock(
            status="COMPLETED",
            files_changed=["Dockerfile"],
            git_diff="+FROM node:20-alpine",
            tool_calls=[1, 2],
            issues_resolved=["DOCKERFILE_MISSING"],
            issues_skipped=[],
            error=None,
        )
        mock_orch_cls.return_value = mock_orch_instance

        adapter = RealAgentAdapter()
        sandbox = SandboxHandle(sandbox_id="sbx-99", workspace_path="/tmp/ws", status="RUNNING")
        issue = NormalizedIssue(
            id="DOCKERFILE_MISSING",
            severity=IssueSeverity.BLOCKER,
            deployment_blocking=True,
            component="backend",
            message="Missing Dockerfile",
            remediable_by_agent=True,
        )
        scan = ValidatedScanReport(
            repository_name="demo",
            commit_sha="abc",
            deployment_ready=False,
            blocking_count=1,
            warning_count=0,
            issues=[issue],
            raw_analysis={"components": []},
        )
        res = asyncio.run(adapter.remediate_issues(sandbox, [issue], scan, test_failure_summary="npm ERR!", attempt=2))
        self.assertEqual(res.status, "COMPLETED")
        self.assertEqual(res.files_modified, ["Dockerfile"])
        self.assertEqual(res.resolved_issues, ["DOCKERFILE_MISSING"])
        mock_orch_instance.remediate.assert_called_once()
        self.assertEqual(mock_orch_instance.remediate.call_args[0][2], "npm ERR!")


if __name__ == "__main__":
    unittest.main()
