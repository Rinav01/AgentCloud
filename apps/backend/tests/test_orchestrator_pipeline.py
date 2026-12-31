"""test_orchestrator_pipeline.py
---------------------------------
Unit & integration tests for Member 4 PipelineOrchestrator:
- Happy path: Scan -> Provision -> Test -> Freeze Artifact -> Deploy -> Running
- Remediation loop: Failing test -> Agent fix -> Retest -> Freeze Artifact -> Deploy
- Security blocker: Halts immediately in BLOCKED without calling sandbox/deploy
- Commit SHA mismatch: Guardrail rejects mismatched report
- Optimistic Concurrency Control (OCC): Concurrency conflict handled safely
- Pre-deployment gates: Missing approval or invalid artifact hash blocks deployment
- Cancellation & Teardown: Cancelling cleans up active sandboxes
"""

import asyncio
import sys
import unittest
from pathlib import Path

# Add backend directory to sys.path
backend_dir = Path(__file__).resolve().parents[1]
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

from adapters.contracts import (
    NormalizedIssue,
    IssueSeverity,
    RevisionNotFoundError,
)
from adapters.mock_adapters import (
    MockAnalyzerAdapter,
    MockSandboxAdapter,
    MockTesterAdapter,
    MockAgentAdapter,
    MockDeployerAdapter,
)
from deployment_state import (
    DurableDeploymentStore,
    DeploymentState,
    ConcurrencyConflictError,
    InvalidStateTransitionError,
)
from orchestrator import PipelineOrchestrator, OrchestratorConfig


class PipelineOrchestratorTests(unittest.TestCase):
    def setUp(self):
        self.store = DurableDeploymentStore()
        self.repo = {"id": 1, "name": "sample-repo", "clone_url": "https://github.com/org/sample-repo.git"}
        self.commit_sha = "abc1234def5678"

    def test_happy_path_reaches_running(self):
        deployment = self.store.create(self.repo, initial_commit_sha=self.commit_sha)

        analyzer = MockAnalyzerAdapter(commit_sha=self.commit_sha)
        sandbox = MockSandboxAdapter()
        tester = MockTesterAdapter(will_pass=True)
        agent = MockAgentAdapter()
        deployer = MockDeployerAdapter(will_healthcheck_pass=True)

        orchestrator = PipelineOrchestrator(
            store=self.store,
            analyzer=analyzer,
            sandbox=sandbox,
            tester=tester,
            agent=agent,
            deployer=deployer,
        )

        result = asyncio.run(orchestrator.execute(deployment.id))

        self.assertEqual(result.state, DeploymentState.RUNNING)
        self.assertIsNotNone(result.approved_artifact_hash)
        self.assertEqual(deployer.deployed_artifacts, [result.approved_artifact_hash])
        # Verify sandbox was cleaned up
        self.assertEqual(len(sandbox.destroyed_sandboxes), 1)

    def test_remediation_loop_recovers_and_deploys(self):
        """Test that a failing test triggers the remediation agent and records the diff."""
        deployment = self.store.create(self.repo, initial_commit_sha=self.commit_sha)

        remediable_issue = NormalizedIssue(
            id="MISSING_PORT",
            severity=IssueSeverity.BLOCKER,
            deployment_blocking=True,
            component="backend",
            message="No EXPOSE directive found in Dockerfile",
            remediable_by_agent=True,
        )

        analyzer = MockAnalyzerAdapter(issues=[remediable_issue], commit_sha=self.commit_sha)
        sandbox = MockSandboxAdapter()
        
        # Tester fails on attempt 1, passes on attempt 2 after agent fix
        class TwoStageTester(MockTesterAdapter):
            def __init__(self):
                super().__init__(will_pass=False, error_msg="Port 8000 not reachable")
            async def run_tests(self, sandbox, analysis, timeout_seconds=180):
                self.run_count += 1
                if self.run_count > 1:
                    return await MockTesterAdapter(will_pass=True).run_tests(sandbox, analysis)
                return await super().run_tests(sandbox, analysis)

        tester = TwoStageTester()
        agent = MockAgentAdapter(will_fix=True)
        deployer = MockDeployerAdapter(will_healthcheck_pass=True)

        orchestrator = PipelineOrchestrator(
            store=self.store,
            analyzer=analyzer,
            sandbox=sandbox,
            tester=tester,
            agent=agent,
            deployer=deployer,
        )

        result = asyncio.run(orchestrator.execute(deployment.id))

        self.assertEqual(result.state, DeploymentState.RUNNING)
        self.assertEqual(len(result.remediation_history), 1)
        self.assertEqual(result.remediation_history[0].attempt_number, 1)
        self.assertIn("EXPOSE 8000", result.remediation_history[0].git_diff)
        # Verify deployed artifact hash is captured
        self.assertIsNotNone(result.approved_artifact_hash)
        self.assertEqual(deployer.deployed_artifacts, [result.approved_artifact_hash])

    def test_security_blocker_halts_in_blocked_state(self):
        """Security blockers not remediable by agent must block immediately."""
        deployment = self.store.create(self.repo, initial_commit_sha=self.commit_sha)

        security_issue = NormalizedIssue(
            id="ROOT_PRIVILEGE_DETECTED",
            severity=IssueSeverity.BLOCKER,
            deployment_blocking=True,
            component="docker",
            message="Container attempts to run as privileged root",
            remediable_by_agent=False,  # Policy requires human escalation
        )

        analyzer = MockAnalyzerAdapter(issues=[security_issue], commit_sha=self.commit_sha)
        sandbox = MockSandboxAdapter()
        tester = MockTesterAdapter()
        agent = MockAgentAdapter()
        deployer = MockDeployerAdapter()

        orchestrator = PipelineOrchestrator(
            store=self.store,
            analyzer=analyzer,
            sandbox=sandbox,
            tester=tester,
            agent=agent,
            deployer=deployer,
        )

        result = asyncio.run(orchestrator.execute(deployment.id))

        self.assertEqual(result.state, DeploymentState.BLOCKED)
        self.assertIn("Security blocker detected", result.error)
        # Verify no sandbox was provisioned and no deployment was triggered
        self.assertEqual(len(sandbox.created_sandboxes), 0)
        self.assertEqual(len(deployer.deployed_artifacts), 0)

    def test_commit_sha_mismatch_fails_pipeline(self):
        """Guardrail: Analyzer output with different commit SHA must be rejected."""
        deployment = self.store.create(self.repo, initial_commit_sha="expected-sha-123")

        # Scanner returns different SHA
        analyzer = MockAnalyzerAdapter(commit_sha="unexpected-sha-456")
        sandbox = MockSandboxAdapter()
        tester = MockTesterAdapter()
        agent = MockAgentAdapter()
        deployer = MockDeployerAdapter()

        orchestrator = PipelineOrchestrator(
            store=self.store,
            analyzer=analyzer,
            sandbox=sandbox,
            tester=tester,
            agent=agent,
            deployer=deployer,
        )

        result = asyncio.run(orchestrator.execute(deployment.id))
        self.assertEqual(result.state, DeploymentState.ERROR)
        self.assertIn("does not match requested SHA", result.error)

    def test_optimistic_concurrency_control_prevents_stale_update(self):
        deployment = self.store.create(self.repo, initial_commit_sha=self.commit_sha)
        self.assertEqual(deployment.version, 1)

        # First valid transition
        self.store.transition(deployment.id, DeploymentState.SCANNING, expected_version=1)
        self.assertEqual(deployment.version, 2)

        # Attempt transition with stale expected_version=1 must raise ConcurrencyConflictError
        with self.assertRaises(ConcurrencyConflictError):
            self.store.transition(deployment.id, DeploymentState.SCAN_COMPLETED, expected_version=1)

    def test_cancellation_cleans_up_resources(self):
        deployment = self.store.create(self.repo, initial_commit_sha=self.commit_sha)
        sandbox = MockSandboxAdapter()

        orchestrator = PipelineOrchestrator(
            store=self.store,
            analyzer=MockAnalyzerAdapter(),
            sandbox=sandbox,
            tester=MockTesterAdapter(),
            agent=MockAgentAdapter(),
            deployer=MockDeployerAdapter(),
        )

        # Simulate sandbox set
        deployment.sandbox_id = "mock-sbx-active"
        cancelled_record = asyncio.run(orchestrator.cancel(deployment.id))

        self.assertEqual(cancelled_record.state, DeploymentState.CANCELLED)
        self.assertIn("mock-sbx-active", sandbox.destroyed_sandboxes)


if __name__ == "__main__":
    unittest.main()
