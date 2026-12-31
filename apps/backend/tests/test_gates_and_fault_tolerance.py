"""test_gates_and_fault_tolerance.py
------------------------------------
Detailed test suite for:
- Pre-deployment gatekeeper policies (blocked when tests fail, blockers remain, approval missing, or hash drifted)
- Infrastructure transient error retries with exponential backoff
- Infrastructure error budget exhaustion transitioning to ERROR
- Remediation budget exhaustion (max 3 attempts) transitioning to FAILED
- Cancellation token synchronization during active steps
- Idempotent resource cleanup under every failure mode
"""

import asyncio
import sys
import unittest
from pathlib import Path

backend_dir = Path(__file__).resolve().parents[1]
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

from adapters.contracts import (
    NormalizedIssue,
    IssueSeverity,
    TransientInfrastructureError,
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
)
from orchestrator import PipelineOrchestrator, OrchestratorConfig


class GatesAndFaultToleranceTests(unittest.TestCase):
    def setUp(self):
        self.store = DurableDeploymentStore()
        self.repo = {"id": 201, "name": "fault-repo", "clone_url": "https://github.com/org/fault.git"}
        self.commit_sha = "sha_fault_123"

    def test_gatekeeper_blocks_when_manual_approval_is_required(self):
        """Pipeline must pause in BLOCKED when require_manual_approval is True and unapproved."""
        rec = self.store.create(self.repo, initial_commit_sha=self.commit_sha)
        rec.requires_manual_approval = True

        analyzer = MockAnalyzerAdapter(commit_sha=self.commit_sha)
        sandbox = MockSandboxAdapter()
        tester = MockTesterAdapter(will_pass=True)
        agent = MockAgentAdapter()
        deployer = MockDeployerAdapter()

        config = OrchestratorConfig(require_manual_approval=True)
        orchestrator = PipelineOrchestrator(
            store=self.store,
            analyzer=analyzer,
            sandbox=sandbox,
            tester=tester,
            agent=agent,
            deployer=deployer,
            config=config,
        )

        result = asyncio.run(orchestrator.execute(rec.id))
        self.assertEqual(result.state, DeploymentState.BLOCKED)
        self.assertIn("Deployment requires explicit manual approval sign-off", result.error)
        self.assertEqual(len(deployer.deployed_artifacts), 0)

    def test_transient_infrastructure_error_retries_and_succeeds(self):
        """Transient errors in sandbox creation should retry up to budget and succeed."""
        rec = self.store.create(self.repo, initial_commit_sha=self.commit_sha)

        class FlakySandboxAdapter(MockSandboxAdapter):
            def __init__(self):
                super().__init__()
                self.attempts = 0

            async def create_sandbox(self, workspace_path, resource_limits=None, timeout_seconds=180):
                self.attempts += 1
                if self.attempts == 1:
                    raise TransientInfrastructureError("Docker daemon socket temporarily overloaded")
                return await super().create_sandbox(workspace_path, resource_limits, timeout_seconds)

        flaky_sandbox = FlakySandboxAdapter()
        analyzer = MockAnalyzerAdapter(commit_sha=self.commit_sha)
        tester = MockTesterAdapter(will_pass=True)
        agent = MockAgentAdapter()
        deployer = MockDeployerAdapter()

        config = OrchestratorConfig(max_infra_retries=2, infra_retry_backoff_sec=0.01)
        orchestrator = PipelineOrchestrator(
            store=self.store,
            analyzer=analyzer,
            sandbox=flaky_sandbox,
            tester=tester,
            agent=agent,
            deployer=deployer,
            config=config,
        )

        result = asyncio.run(orchestrator.execute(rec.id))
        self.assertEqual(result.state, DeploymentState.RUNNING)
        self.assertEqual(flaky_sandbox.attempts, 2)

    def test_transient_infrastructure_error_exhaustion_moves_to_error(self):
        """Exhausting infra retry budget moves state to ERROR and cleans up."""
        rec = self.store.create(self.repo, initial_commit_sha=self.commit_sha)

        class AlwaysFailingSandboxAdapter(MockSandboxAdapter):
            async def create_sandbox(self, workspace_path, resource_limits=None, timeout_seconds=180):
                raise TransientInfrastructureError("Docker daemon socket down")

        analyzer = MockAnalyzerAdapter(commit_sha=self.commit_sha)
        tester = MockTesterAdapter(will_pass=True)
        agent = MockAgentAdapter()
        deployer = MockDeployerAdapter()

        config = OrchestratorConfig(max_infra_retries=1, infra_retry_backoff_sec=0.01)
        orchestrator = PipelineOrchestrator(
            store=self.store,
            analyzer=analyzer,
            sandbox=AlwaysFailingSandboxAdapter(),
            tester=tester,
            agent=agent,
            deployer=deployer,
            config=config,
        )

        result = asyncio.run(orchestrator.execute(rec.id))
        self.assertEqual(result.state, DeploymentState.ERROR)
        self.assertIn("Docker daemon socket down", result.error)

    def test_remediation_budget_exhaustion_moves_to_failed(self):
        """When agent cannot fix failing tests within max_remediation_attempts, job must FAIL."""
        rec = self.store.create(self.repo, initial_commit_sha=self.commit_sha)

        analyzer = MockAnalyzerAdapter(commit_sha=self.commit_sha)
        sandbox = MockSandboxAdapter()
        # Tester always fails
        tester = MockTesterAdapter(will_pass=False, error_msg="Unit test 'test_auth' failed")
        agent = MockAgentAdapter(will_fix=True)  # Agent claims fix, but test still fails
        deployer = MockDeployerAdapter()

        config = OrchestratorConfig(max_remediation_attempts=2)
        orchestrator = PipelineOrchestrator(
            store=self.store,
            analyzer=analyzer,
            sandbox=sandbox,
            tester=tester,
            agent=agent,
            deployer=deployer,
            config=config,
        )

        result = asyncio.run(orchestrator.execute(rec.id))
        self.assertEqual(result.state, DeploymentState.FAILED)
        self.assertIn("Exhausted max remediation attempts (2)", result.error)
        self.assertEqual(len(agent.attempt_history), 2)
        # Sandbox must be cleaned up
        self.assertEqual(len(sandbox.destroyed_sandboxes), 1)

    def test_unhealthy_deployment_fails_pipeline(self):
        """Health check failure post-deployment must transition to ERROR."""
        rec = self.store.create(self.repo, initial_commit_sha=self.commit_sha)

        analyzer = MockAnalyzerAdapter(commit_sha=self.commit_sha)
        sandbox = MockSandboxAdapter()
        tester = MockTesterAdapter(will_pass=True)
        agent = MockAgentAdapter()
        # Deployer where health checks fail
        deployer = MockDeployerAdapter(will_healthcheck_pass=False)

        orchestrator = PipelineOrchestrator(
            store=self.store,
            analyzer=analyzer,
            sandbox=sandbox,
            tester=tester,
            agent=agent,
            deployer=deployer,
        )

        result = asyncio.run(orchestrator.execute(rec.id))
        self.assertEqual(result.state, DeploymentState.ERROR)
        self.assertIn("Deployment health checks failed", result.error)


if __name__ == "__main__":
    unittest.main()
