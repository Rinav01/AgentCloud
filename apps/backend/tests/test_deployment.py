import asyncio
import unittest

from cryptography.fernet import Fernet

from deployment import (
    DeploymentOrchestrator,
    DeploymentState,
    DeploymentStore,
    InvalidStateTransition,
    make_slug,
    select_build_target,
    select_monorepo_components,
)
from stores import InMemoryRemediationJobStore, InMemorySecretStore

S = DeploymentState

READY_ANALYSIS = {
    "components": [{"type": "backend", "root": ".", "framework": "FastAPI", "port": 8000}],
    "infrastructure": {"dockerfiles": [{"path": "Dockerfile", "exposed_ports": [8000]}]},
    "environment": {"missing_secrets": []},
    "readiness": {"issues": []},
}


class PassingServices:
    def __init__(self, analysis=None):
        self.analysis = analysis or READY_ANALYSIS
        self.calls = []

    async def clone(self, deployment):
        self.calls.append("clone")
        return {"sandbox_id": "sbx-1", "commit_sha": "abc123"}

    async def scan(self, deployment):
        self.calls.append("scan")
        return self.analysis

    async def remediate(self, deployment, issues, analysis):
        self.calls.append("remediate")
        return {"status": "completed", "files_changed": ["Dockerfile"], "git_diff": "diff --git a/Dockerfile b/Dockerfile\n"}

    async def build(self, deployment):
        self.calls.append("build")
        return {"success": True, "image": f"agentcloud/app-{deployment.id}:abc123", "logs": "built"}

    async def test(self, deployment, env):
        self.calls.append(("test", dict(env)))
        return {"passed": True, "logs": "all tests passed", "port": 8000}

    async def deploy(self, deployment, env):
        self.calls.append(("deploy", dict(env)))
        return {"url": "http://deployment.example", "container_id": "c1"}

    async def cleanup(self, deployment):
        self.calls.append(("cleanup", deployment.sandbox_id))

    async def stop_app(self, deployment):
        self.calls.append("stop")
        return {}

    async def start_app(self, deployment):
        self.calls.append("start")
        return {}

    async def remove_app(self, deployment):
        self.calls.append("remove")
        return {}


class FailingTestServices(PassingServices):
    async def test(self, deployment, env):
        return {"passed": False, "failure_reason": "container exited with 1", "logs": "Traceback..."}


class FailingBuildServices(PassingServices):
    async def build(self, deployment):
        return {"success": False, "failure_reason": "No Dockerfile at 'Dockerfile'.", "logs": ""}


class BrokenScannerServices(PassingServices):
    async def scan(self, deployment):
        raise RuntimeError("clone failed")


class DatabaseServices(PassingServices):
    """Fakes a provisioned database: ``created`` only the first time, like docker-tester."""

    def __init__(self, migration=None):
        super().__init__({**READY_ANALYSIS, "database": {"detected": True}})
        self.migration = migration or {"migrated": True, "output": "ok"}
        self.exists = False
        self.seeds = []

    async def provision_database(self, deployment):
        created, self.exists = not self.exists, True
        return {
            "container_name": "db", "network_name": "db-net", "volume_name": "db-vol",
            "masked_url": "postgresql://u:***@db/app", "database_url": "postgresql://u:p@db/app", "created": created,
        }

    async def migrate_database(self, deployment, image, database_url, db_network=None, *, run_seed=False):
        self.seeds.append(run_seed)
        return self.migration

    async def cleanup_database(self, deployment):
        self.calls.append("cleanup_database")


def run(coro):
    return asyncio.run(coro)


class DeploymentOrchestratorTests(unittest.TestCase):
    def setUp(self):
        self.store = DeploymentStore()
        self.secrets = InMemorySecretStore(Fernet.generate_key().decode())
        self.jobs = InMemoryRemediationJobStore()
        self.deployment = self.store.create(
            {"id": 1, "name": "demo", "full_name": "o/demo", "clone_url": "https://github.com/o/demo.git"},
            owner_key="user:1",
            installation_id=7,
        )

    def orchestrator(self, services):
        return DeploymentOrchestrator(self.store, services, secrets=self.secrets, remediation_jobs=self.jobs)

    def test_successful_workflow_reaches_running(self):
        services = PassingServices()
        result = run(self.orchestrator(services).run(self.deployment.id))

        self.assertEqual(result.state, S.RUNNING)
        self.assertEqual(result.url, "http://deployment.example")
        self.assertEqual([event["state"] for event in result.events], [
            S.REPOSITORIES_UPLOADED, S.CLONING, S.SCANNING, S.CONFIGURATION_READY,
            S.BUILDING, S.TESTING, S.PASSED, S.DEPLOYING, S.RUNNING,
        ])
        # The workspace sandbox is destroyed once the app is running.
        self.assertIn(("cleanup", "sbx-1"), services.calls)
        self.assertIsNone(self.store.get(self.deployment.id).sandbox_id)

    def test_failed_tests_are_persisted_and_terminal(self):
        services = FailingTestServices()
        result = run(self.orchestrator(services).run(self.deployment.id))

        self.assertEqual(result.state, S.FAILED)
        self.assertEqual(result.error, "container exited with 1")
        self.assertEqual(result.test_result["passed"], False)
        self.assertIn(("cleanup", "sbx-1"), services.calls)

    def test_failed_build_stops_before_testing(self):
        result = run(self.orchestrator(FailingBuildServices()).run(self.deployment.id))
        self.assertEqual(result.state, S.FAILED)
        self.assertIn("No Dockerfile", result.error)
        self.assertNotIn(S.TESTING, [e["state"] for e in result.events])

    def test_service_exception_moves_workflow_to_error(self):
        result = run(self.orchestrator(BrokenScannerServices()).run(self.deployment.id))

        self.assertEqual(result.state, S.ERROR)
        self.assertEqual(result.error, "clone failed")

    def test_store_rejects_skipped_state_transition(self):
        with self.assertRaises(InvalidStateTransition):
            self.store.transition(self.deployment.id, S.RUNNING)

    def test_agent_fixable_issues_pause_for_approval_then_continue(self):
        analysis = {
            **READY_ANALYSIS,
            "readiness": {"issues": [{
                "id": "DOCKERFILE_NO_HEALTHCHECK", "deployment_blocking": True,
                "resolution": {"type": "auto_generate", "agent_allowed": True},
            }]},
        }
        services = PassingServices(analysis)
        orchestrator = self.orchestrator(services)

        paused = run(orchestrator.run(self.deployment.id))
        self.assertEqual(paused.state, S.AWAITING_APPROVAL)
        self.assertEqual(paused.remediation_status, "pending_approval")
        self.assertEqual(self.jobs.latest(self.deployment.id).status, "completed")
        self.assertNotIn("build", services.calls)

        orchestrator.approve(self.deployment.id)
        services.analysis = READY_ANALYSIS  # the agent fixed it
        done = run(orchestrator.run(self.deployment.id))
        self.assertEqual(done.state, S.RUNNING)
        self.assertEqual(done.remediation_status, "applied")
        # Re-analysed after approval, before building.
        self.assertEqual(services.calls.count("scan"), 2)

    def test_reject_moves_to_error_and_cleans_up(self):
        analysis = {**READY_ANALYSIS, "readiness": {"issues": [{
            "id": "X", "deployment_blocking": True, "resolution": {"agent_allowed": True},
        }]}}
        services = PassingServices(analysis)
        orchestrator = self.orchestrator(services)
        run(orchestrator.run(self.deployment.id))

        rejected = run(orchestrator.reject(self.deployment.id))
        self.assertEqual(rejected.state, S.ERROR)
        self.assertIn(("cleanup", "sbx-1"), services.calls)

    def test_remediation_failure_is_recorded_and_errors(self):
        class NoGemini(PassingServices):
            async def remediate(self, deployment, issues, analysis):
                raise RuntimeError("AI remediation requires GEMINI_API_KEY")

        analysis = {**READY_ANALYSIS, "readiness": {"issues": [{
            "id": "X", "deployment_blocking": True, "resolution": {"agent_allowed": True},
        }]}}
        result = run(self.orchestrator(NoGemini(analysis)).run(self.deployment.id))
        self.assertEqual(result.state, S.ERROR)
        self.assertIn("GEMINI_API_KEY", result.error)
        self.assertEqual(self.jobs.latest(self.deployment.id).status, "failed")

    def test_missing_secrets_pause_until_submitted_and_are_injected(self):
        analysis = {**READY_ANALYSIS, "environment": {"missing_secrets": ["API_KEY"]}}
        services = PassingServices(analysis)
        orchestrator = self.orchestrator(services)

        paused = run(orchestrator.run(self.deployment.id))
        self.assertEqual(paused.state, S.AWAITING_SECRETS)

        self.secrets.set_many(self.deployment.id, {"API_KEY": "s3cret"})
        orchestrator.secrets_submitted(self.deployment.id)
        done = run(orchestrator.run(self.deployment.id))
        self.assertEqual(done.state, S.RUNNING)
        self.assertIn(("test", {"API_KEY": "s3cret"}), services.calls)
        self.assertIn(("deploy", {"API_KEY": "s3cret"}), services.calls)
        self.assertNotIn("s3cret", repr(done.to_dict()))

    def test_interrupted_stage_is_recorded_as_error(self):
        self.store.transition(self.deployment.id, S.CLONING)
        result = run(self.orchestrator(PassingServices()).run(self.deployment.id))
        self.assertEqual(result.state, S.ERROR)
        self.assertIn("interrupted", result.error)

    def test_stop_start_redeploy_and_destroy(self):
        services = PassingServices()
        orchestrator = self.orchestrator(services)
        run(orchestrator.run(self.deployment.id))

        self.assertEqual(run(orchestrator.stop(self.deployment.id)).state, S.STOPPED)
        self.assertEqual(run(orchestrator.start(self.deployment.id)).state, S.RUNNING)

        reset = run(orchestrator.prepare_redeploy(self.deployment.id))
        self.assertEqual(reset.state, S.REPOSITORIES_UPLOADED)
        self.assertIsNone(reset.analysis)
        self.assertEqual(run(orchestrator.run(self.deployment.id)).state, S.RUNNING)

        run(orchestrator.destroy(self.deployment.id))
        self.assertIsNone(self.store.get(self.deployment.id))
        self.assertIn("remove", services.calls)

    def _choose_provisioned(self):
        self.store.update(self.deployment.id, analysis={"_db_mode": "provisioned"})

    def test_redeploy_keeps_database_and_seeds_only_once(self):
        self._choose_provisioned()
        services = DatabaseServices()
        orchestrator = self.orchestrator(services)
        first = run(orchestrator.run(self.deployment.id))
        self.assertEqual(first.state, S.RUNNING)
        self.assertEqual(first.db_mode, "provisioned")

        reset = run(orchestrator.prepare_redeploy(self.deployment.id))
        self.assertEqual(reset.db_mode, "provisioned")
        self.assertEqual(reset.db_config["volume_name"], "db-vol")

        again = run(orchestrator.run(self.deployment.id))
        self.assertEqual(again.state, S.RUNNING)
        self.assertEqual(again.db_mode, "provisioned")
        self.assertEqual(services.seeds, [True, False])
        self.assertNotIn("cleanup_database", services.calls)

    def test_failed_migration_stops_the_deployment(self):
        self._choose_provisioned()
        services = DatabaseServices({"migrated": False, "output": "Error: P3009\nmigration would drop column"})
        result = run(self.orchestrator(services).run(self.deployment.id))
        self.assertEqual(result.state, S.FAILED)
        self.assertIn("migration would drop column", result.error)
        self.assertFalse(any(c[0] == "deploy" for c in services.calls if isinstance(c, tuple)))
        # Not seeded yet, so a later successful run still seeds.
        self.assertFalse(result.db_config["seeded"])

    def test_skipped_migration_does_not_block_images_without_prisma(self):
        self._choose_provisioned()
        services = DatabaseServices({"migrated": False, "skipped": True, "output": "no shell"})
        self.assertEqual(run(self.orchestrator(services).run(self.deployment.id)).state, S.RUNNING)

    def test_waiting_deployment_is_left_alone(self):
        analysis = {**READY_ANALYSIS, "environment": {"missing_secrets": ["API_KEY"]}}
        orchestrator = self.orchestrator(PassingServices(analysis))
        run(orchestrator.run(self.deployment.id))
        again = run(orchestrator.run(self.deployment.id))
        self.assertEqual(again.state, S.AWAITING_SECRETS)

    def test_auto_approves_when_manual_approval_not_required(self):
        analysis = {
            **READY_ANALYSIS,
            "readiness": {"issues": [{
                "id": "DOCKERFILE_MISSING", "deployment_blocking": True,
                "resolution": {"type": "auto_generate", "agent_allowed": True},
            }]},
        }
        services = PassingServices(analysis)
        done = run(self.orchestrator(services).run(self.deployment.id, require_manual_approval=False))
        self.assertEqual(done.state, S.RUNNING)
        self.assertEqual(done.remediation_status, "applied")
        self.assertIn("remediate", services.calls)
        self.assertIn("build", services.calls)

    def test_self_healing_retries_build_and_test_failures(self):
        class SelfHealingServices(PassingServices):
            def __init__(self):
                super().__init__()
                self.build_attempts = 0
                self.test_attempts = 0
                self.heal_calls = []

            async def verify_in_sandbox(self, deployment, env):
                self.calls.append("verify_in_sandbox")
                return None

            async def build(self, deployment):
                self.build_attempts += 1
                self.calls.append("build")
                if self.build_attempts == 1:
                    return {"success": False, "failure_reason": "missing dep", "logs": "ModuleNotFoundError"}
                return {"success": True, "image": f"agentcloud/app-{deployment.id}:abc123"}

            async def test(self, deployment, env):
                self.test_attempts += 1
                self.calls.append(("test", dict(env)))
                if self.test_attempts == 1:
                    return {"passed": False, "failure_reason": "bound to 127.0.0.1", "logs": "connection refused"}
                return {"passed": True, "port": 8000}

            async def heal_failure(self, deployment, stage, failure_summary):
                self.heal_calls.append((stage, failure_summary))
                return True

        services = SelfHealingServices()
        done = run(self.orchestrator(services).run(self.deployment.id))
        self.assertEqual(done.state, S.RUNNING)
        self.assertEqual([s for s, _ in services.heal_calls], ["build", "test"])
        self.assertIn("verify_in_sandbox", services.calls)

    def test_cancel_moves_in_flight_deployment_to_error_and_cleans_up(self):
        self.store.transition(self.deployment.id, S.CLONING)
        self.store.update(self.deployment.id, sandbox_id="sbx-cancel")
        services = PassingServices()
        cancelled = run(self.orchestrator(services).cancel(self.deployment.id))
        self.assertEqual(cancelled.state, S.ERROR)
        self.assertIn(("cleanup", "sbx-cancel"), services.calls)

    def _move_to_failed(self, error_msg: str):
        self.store.transition(self.deployment.id, S.CLONING)
        self.store.transition(self.deployment.id, S.SCANNING)
        self.store.transition(
            self.deployment.id,
            S.CONFIGURATION_READY,
            analysis=READY_ANALYSIS,
            primary_component=select_build_target(READY_ANALYSIS),
        )
        self.store.transition(self.deployment.id, S.BUILDING)
        self.store.transition(self.deployment.id, S.FAILED, error=error_msg)
        self.store.update(self.deployment.id, sandbox_id=None)

    def test_trigger_remediation_regenerates_missing_dockerfile_on_fresh_clone(self):
        self._move_to_failed("Stopped remediation: identical failure recurred (No Dockerfile at 'Dockerfile'.)")

        class RegeneratingServices(PassingServices):
            async def verify_in_sandbox(self, deployment, env):
                self.calls.append("verify_in_sandbox")
                return READY_ANALYSIS

            async def heal_failure(self, deployment, stage, failure_summary):
                self.calls.append("heal_failure")
                return False

        services = RegeneratingServices()
        res = run(self.orchestrator(services).trigger_remediation(self.deployment.id))
        self.assertEqual(res.state, S.RUNNING)
        self.assertIn("clone", services.calls)
        self.assertIn("verify_in_sandbox", services.calls)
        self.assertNotIn("heal_failure", services.calls)

    def test_trigger_remediation_runs_verify_in_sandbox_before_heal_on_fresh_clone(self):
        self._move_to_failed("LOCKFILE_ERROR: frozen lockfile")

        class HealAfterVerifyServices(PassingServices):
            async def verify_in_sandbox(self, deployment, env):
                self.calls.append("verify_in_sandbox")
                return READY_ANALYSIS

            async def heal_failure(self, deployment, stage, failure_summary):
                self.calls.append("heal_failure")
                return True

        services = HealAfterVerifyServices()
        res = run(self.orchestrator(services).trigger_remediation(self.deployment.id))
        self.assertEqual(res.state, S.RUNNING)
        self.assertIn("verify_in_sandbox", services.calls)
        self.assertIn("heal_failure", services.calls)
        self.assertLess(
            services.calls.index("verify_in_sandbox"),
            services.calls.index("heal_failure"),
        )

    def test_transition_to_running_clears_previous_error(self):
        self._move_to_failed("Old build error")
        self.store.transition(self.deployment.id, S.REMEDIATING)
        self.store.transition(self.deployment.id, S.CONFIGURATION_READY)
        self.store.transition(self.deployment.id, S.BUILDING)
        self.store.transition(self.deployment.id, S.TESTING)
        self.store.transition(self.deployment.id, S.PASSED)
        self.store.transition(self.deployment.id, S.DEPLOYING)
        running = self.store.transition(self.deployment.id, S.RUNNING, url="https://example.app")
        self.assertEqual(running.state, S.RUNNING)
        self.assertIsNone(running.error)


class BuildTargetTests(unittest.TestCase):
    def test_prefers_component_with_its_own_dockerfile(self):
        analysis = {
            "components": [
                {"type": "frontend", "root": "web", "port": 3000, "confidence": 0.9},
                {"type": "backend", "root": "api", "port": 8000, "confidence": 0.8},
            ],
            "infrastructure": {"dockerfiles": [
                {"path": "web/Dockerfile", "exposed_ports": [3000]},
                {"path": "api/Dockerfile", "exposed_ports": [8000]},
            ]},
        }
        target = select_build_target(analysis)
        self.assertEqual(target["component_type"], "backend")
        self.assertEqual(target["context"], "api")
        self.assertEqual(target["dockerfile"], "Dockerfile")
        self.assertEqual(target["port"], 8000)

    def test_root_dockerfile_and_exposed_port_fallback(self):
        analysis = {
            "components": [{"type": "backend", "root": "."}],
            "infrastructure": {"dockerfiles": [{"path": "Dockerfile", "exposed_ports": [5000]}]},
        }
        target = select_build_target(analysis)
        self.assertEqual((target["context"], target["port"]), (".", 5000))

    def test_no_dockerfile_reports_component_root(self):
        target = select_build_target({"components": [{"type": "backend", "root": "svc"}]})
        self.assertEqual(target["context"], "svc")
        self.assertFalse(target["has_dockerfile"])

    def test_slug_is_dns_safe(self):
        slug = make_slug("My_Cool.Repo!!", "0f3c9e2a-1111-2222-3333-444455556666")
        self.assertRegex(slug, r"^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$")
        self.assertTrue(slug.startswith("my-cool-repo-"))

    def test_select_monorepo_components_returns_backend_then_frontend(self):
        analysis = {
            "components": [
                {"type": "frontend", "root": "web", "port": 3000, "confidence": 0.9},
                {"type": "backend", "root": "api", "port": 8000, "confidence": 0.8},
            ],
            "infrastructure": {"dockerfiles": [
                {"path": "web/Dockerfile", "exposed_ports": [3000]},
                {"path": "api/Dockerfile", "exposed_ports": [8000]},
            ]},
        }
        targets = select_monorepo_components(analysis)
        self.assertEqual([t["component_type"] for t in targets], ["backend", "frontend"])
        self.assertEqual([t["context"] for t in targets], ["api", "web"])


if __name__ == "__main__":
    unittest.main()
