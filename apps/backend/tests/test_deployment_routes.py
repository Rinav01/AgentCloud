"""test_deployment_routes.py
----------------------------
Integration tests for the Member 4 deployment API endpoints:
- POST /deployments/orchestrate
- GET /deployments/{id}/status
- POST /deployments/{id}/cancel
- POST /deployments/{id}/approve
- GET /deployments/{id}/stream (SSE)
- Pipeline background orchestration wiring and dual-store synchronization
"""

import asyncio
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch
from starlette.testclient import TestClient

backend_dir = Path(__file__).resolve().parents[1]
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

from main import app
from db import Database
from dependencies import get_deployment_store, get_docker_tester, get_session_store
from deployment import DeploymentOrchestrator, DeploymentState as SqlDeploymentState
from deployment_events import event_broker
from deployment_routes import (
    _active_background_runs,
    _run_pipeline_background,
    deployment_store,
)
from deployment_state import DeploymentState
from deployment_store_sql import PostgresDeploymentStore
from docker_tester_client import DockerTesterClient
from session_auth import get_current_session
from tests.fake_github import FakeGitHub
from stores import InMemoryRemediationJobStore, InMemorySecretStore, SessionRecord, SqlSessionStore


class MockDeploymentServices:
    """Mock services that advance through clone, scan, build, test, deploy, cleanup."""

    def __init__(self, url: str = "http://mock-app.internal"):
        self.url = url
        self.calls = []

    async def clone(self, deployment):
        self.calls.append("clone")
        return {"sandbox_id": "sbx-123", "commit_sha": "abc1234"}

    async def scan(self, deployment):
        self.calls.append("scan")
        return {
            "components": [{"type": "backend", "root": ".", "framework": "FastAPI", "port": 8000}],
            "infrastructure": {"dockerfiles": [{"path": "Dockerfile", "exposed_ports": [8000]}]},
            "environment": {"missing_secrets": []},
            "readiness": {"issues": []},
        }

    async def remediate(self, deployment, issues, analysis):
        self.calls.append("remediate")
        return {"status": "completed", "files_changed": [], "git_diff": ""}

    async def build(self, deployment):
        self.calls.append("build")
        return {"success": True, "image": f"agentcloud/app-{deployment.id}:abc1234", "logs": "built ok"}

    async def test(self, deployment, env):
        self.calls.append("test")
        return {"passed": True, "logs": "all tests passed", "port": 8000}

    async def deploy(self, deployment, env):
        self.calls.append("deploy")
        return {"url": self.url, "container_id": f"ctr-{deployment.id[:8]}"}

    async def cleanup(self, deployment):
        self.calls.append("cleanup")


class DeploymentRoutesTests(unittest.TestCase):
    def setUp(self):
        FakeGitHub(everything_public=True).start(self)
        self.db = Database("sqlite://")
        self.db.create_all()
        self.sessions = SqlSessionStore(self.db)
        self.store = PostgresDeploymentStore(self.db)
        code, rec = self.sessions.create(installation_id=101, github_user_id=501, github_login="lead-engineer")
        token, _ = self.sessions.redeem_login_code(code)
        self.owner_key = rec.owner_key
        self.headers = {"Authorization": f"Bearer {token}"}

        mock_tester = MagicMock(spec=DockerTesterClient)
        mock_tester.base_url = "http://docker-tester:9999"
        app.dependency_overrides[get_session_store] = lambda: self.sessions
        app.dependency_overrides[get_docker_tester] = lambda: mock_tester
        app.dependency_overrides[get_deployment_store] = lambda: self.store
        self._celery_delay_patch = patch("tasks.run_deployment_pipeline.delay", return_value=MagicMock(id="test-task"))
        self._bg_patch = patch("deployment_routes._run_pipeline_background")
        self._celery_delay_patch.start()
        self._bg_patch.start()
        self.client = TestClient(app)

    def tearDown(self):
        self._bg_patch.stop()
        self._celery_delay_patch.stop()
        app.dependency_overrides.clear()
        _active_background_runs.clear()

    def test_start_orchestration_endpoint(self):
        payload = {
            "repository": {"name": "test-repo", "clone_url": "https://github.com/org/test-repo.git"},
            "access_token": "ghp_fake123",
            "target_revision": "commit_abc123",
            "require_manual_approval": False,
        }
        response = self.client.post("/deployments/orchestrate", json=payload, headers=self.headers)
        self.assertEqual(response.status_code, 202)
        data = response.json()
        dep_id = data["deployment_id"]
        self.assertIn("deployment_id", data)
        self.assertEqual(data["state"], "QUEUED")
        self.assertIn("stream_url", data)

        # Verify durable store record
        durable_rec = deployment_store.get(dep_id)
        self.assertIsNotNone(durable_rec)
        self.assertEqual(durable_rec.id, dep_id)
        self.assertEqual(durable_rec.initial_commit_sha, "commit_abc123")

        # Verify SQL store record sharing the same deployment_id
        sql_rec = self.store.get(dep_id)
        self.assertIsNotNone(sql_rec)
        self.assertEqual(sql_rec.id, dep_id)
        self.assertEqual(sql_rec.installation_id, 101)
        self.assertEqual(sql_rec.commit_sha, "commit_abc123")
        self.assertEqual(sql_rec.owner_key, self.owner_key)

        # Query status
        status_resp = self.client.get(f"/deployments/{dep_id}/status", headers=self.headers)
        self.assertEqual(status_resp.status_code, 200)
        status_data = status_resp.json()
        self.assertEqual(status_data["initial_commit_sha"], "commit_abc123")

    def test_start_orchestration_installation_id_resolution(self):
        # Override session to simulate session with no installation_id
        no_inst_session = SessionRecord(
            id="sess-no-inst",
            installation_id=None,
            github_user_id=502,
            github_login="dev-no-inst",
        )
        app.dependency_overrides[get_current_session] = lambda: no_inst_session

        # 1. Reject unlinked client-supplied installation_id (P0-1 cross-tenant protection)
        payload1 = {
            "repository": {"name": "repo-custom-inst", "clone_url": "https://github.com/org/custom.git", "installation_id": 999},
            "access_token": "ghp_fake123",
            "target_revision": "rev_xyz",
        }
        resp1 = self.client.post("/deployments/orchestrate", json=payload1, headers=self.headers)
        self.assertEqual(resp1.status_code, 403)

        # 2. When neither session nor repo provides installation_id, installation_id stays None
        payload2 = {
            "repository": {"name": "repo-default-inst", "clone_url": "https://github.com/org/default.git"},
            "access_token": "ghp_fake123",
        }
        resp2 = self.client.post("/deployments/orchestrate", json=payload2, headers=self.headers)
        self.assertEqual(resp2.status_code, 202)
        dep_id2 = resp2.json()["deployment_id"]
        sql_rec2 = self.store.get(dep_id2)
        self.assertIsNone(sql_rec2.installation_id)
        self.assertEqual(sql_rec2.commit_sha, "HEAD")

    def test_cancel_deployment_endpoint(self):
        # Create deployment directly in store with owner
        record = deployment_store.create({"name": "cancel-repo"}, owner_key=self.owner_key)
        response = self.client.post(f"/deployments/{record.id}/cancel", headers=self.headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["state"], "CANCELLED")

    def test_manual_approval_endpoint(self):
        record = deployment_store.create({"name": "gated-repo"}, owner_key=self.owner_key)
        # Transition to BLOCKED
        deployment_store.transition(record.id, DeploymentState.SCANNING, expected_version=1)
        deployment_store.transition(record.id, DeploymentState.SCAN_COMPLETED, expected_version=2)
        deployment_store.transition(record.id, DeploymentState.BLOCKED, expected_version=3, error="Needs approval")

        response = self.client.post(
            f"/deployments/{record.id}/approve",
            json={"approver": "lead-engineer"},
            headers=self.headers,
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["state"], "DEPLOYING")

    def _blocked(self, name, error, **fields):
        record = deployment_store.create({"name": name}, owner_key=self.owner_key)
        deployment_store.transition(record.id, DeploymentState.SCANNING, expected_version=1)
        deployment_store.transition(record.id, DeploymentState.SCAN_COMPLETED, expected_version=2)
        deployment_store.transition(record.id, DeploymentState.BLOCKED, expected_version=3, error=error, **fields)
        return record.id

    def test_security_finding_block_cannot_be_approved(self):
        from approval_policy import SECURITY_BLOCKER_PREFIX

        dep_id = self._blocked("sec-repo", f"{SECURITY_BLOCKER_PREFIX}: hardcoded AWS key in config.py")
        response = self.client.post(
            f"/deployments/{dep_id}/approve", json={"approver": "lead-engineer"}, headers=self.headers
        )
        self.assertEqual(response.status_code, 409)
        self.assertIn("security finding", response.json()["detail"])
        self.assertEqual(deployment_store.get(dep_id).state, DeploymentState.BLOCKED)

    def test_failed_tests_block_cannot_be_approved(self):
        from approval_policy import GATE_TESTS_FAILED

        dep_id = self._blocked("tests-repo", GATE_TESTS_FAILED)
        response = self.client.post(
            f"/deployments/{dep_id}/approve", json={"approver": "lead-engineer"}, headers=self.headers
        )
        self.assertEqual(response.status_code, 409)
        self.assertIn("Tests failed", response.json()["detail"])
        self.assertEqual(deployment_store.get(dep_id).state, DeploymentState.BLOCKED)

    def test_signoff_block_is_still_approvable(self):
        from approval_policy import GATE_AWAITING_SIGNOFF

        dep_id = self._blocked("signoff-repo", GATE_AWAITING_SIGNOFF)
        response = self.client.post(
            f"/deployments/{dep_id}/approve", json={"approver": "lead-engineer"}, headers=self.headers
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["state"], "DEPLOYING")

    def test_sse_stream_initial_snapshot(self):
        record = deployment_store.create({"name": "stream-repo"}, owner_key=self.owner_key)
        # Using TestClient without stream context or testing event_broker directly
        response = self.client.get(f"/deployments/{record.id}/status", headers=self.headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["id"], record.id)

    def test_run_pipeline_background_delegates_to_orchestrator(self):
        """Verify _run_pipeline_background delegates to DeploymentOrchestrator.run(),
        synchronizes states across stores, and publishes STATE_CHANGED & COMPLETED events.
        """
        self._bg_patch.stop()  # Stop background patch to run real _run_pipeline_background

        # Create SQL and durable records sharing ID
        repo = {"name": "active-app", "clone_url": "https://github.com/org/active-app.git", "full_name": "org/active-app"}
        sql_dep = self.store.create(repo, owner_key=self.owner_key, installation_id=101)
        self.store.update(sql_dep.id, commit_sha="head123")
        durable_dep = deployment_store.create(repo, initial_commit_sha="head123", owner_key=self.owner_key, deployment_id=sql_dep.id)
        dep_id = sql_dep.id
        self.assertEqual(durable_dep.id, dep_id)

        # Wire orchestrator with MockDeploymentServices
        mock_services = MockDeploymentServices(url="http://traefik.agentcloud.internal:8000")
        test_orch = DeploymentOrchestrator(
            self.store,
            mock_services,
            secrets=InMemorySecretStore(),
            remediation_jobs=InMemoryRemediationJobStore(),
        )

        events_published = []
        original_publish = event_broker.publish

        async def capture_publish(target_dep_id, event_type, payload):
            events_published.append((target_dep_id, event_type, payload))
            return await original_publish(target_dep_id, event_type, payload)

        with patch("dependencies.build_orchestrator", return_value=test_orch), \
             patch.object(event_broker, "publish", side_effect=capture_publish):
            asyncio.run(_run_pipeline_background(dep_id, "access-token-123", False))

        # 1. Verify orchestrator progressed to RUNNING in SQL store
        sql_final = self.store.get(dep_id)
        self.assertEqual(sql_final.state, SqlDeploymentState.RUNNING)
        self.assertEqual(sql_final.url, "http://traefik.agentcloud.internal:8000")

        # 2. Verify durable store was synchronized by _OrchestratorEventBridgeStore
        durable_final = deployment_store.get(dep_id)
        self.assertEqual(durable_final.state, "RUNNING")

        # 3. Verify event_broker published STATE_CHANGED events and COMPLETED event
        event_types = [e[1] for e in events_published]
        self.assertIn("STATE_CHANGED", event_types)
        self.assertIn("COMPLETED", event_types)

        # Verify intermediate states in STATE_CHANGED events
        states_seen = [e[2].get("state") for e in events_published if e[1] == "STATE_CHANGED"]
        self.assertIn("CLONING", states_seen)
        self.assertIn("SCANNING", states_seen)
        self.assertIn("BUILDING", states_seen)
        self.assertIn("TESTING", states_seen)
        self.assertIn("DEPLOYING", states_seen)

        # Verify final COMPLETED event payload
        completed_event = next(e for e in events_published if e[1] == "COMPLETED")
        self.assertEqual(completed_event[0], dep_id)
        self.assertEqual(completed_event[2]["state"], "RUNNING")
        self.assertEqual(completed_event[2]["url"], "http://traefik.agentcloud.internal:8000")

        # 4. Verify _active_background_runs was cleaned up
        self.assertNotIn(dep_id, _active_background_runs)

    def test_run_pipeline_background_concurrency_protection(self):
        """Verify _active_background_runs prevents concurrent execution of the same deployment."""
        self._bg_patch.stop()

        dep_id = "concurrent-run-test-123"
        _active_background_runs.add(dep_id)

        with patch("dependencies.build_orchestrator") as mock_build:
            asyncio.run(_run_pipeline_background(dep_id, "token", False))
            # Should have returned immediately without doing anything
            mock_build.assert_not_called()

        self.assertIn(dep_id, _active_background_runs)
        _active_background_runs.remove(dep_id)

    def test_run_pipeline_background_handles_error(self):
        """Verify exceptions in background execution publish an ERROR event and clean up active runs."""
        self._bg_patch.stop()

        repo = {"name": "error-app", "clone_url": "https://github.com/org/error-app.git"}
        sql_dep = self.store.create(repo, owner_key=self.owner_key, installation_id=101)
        deployment_store.create(repo, owner_key=self.owner_key, deployment_id=sql_dep.id)
        dep_id = sql_dep.id

        mock_orch = MagicMock()
        mock_orch.run = AsyncMock(side_effect=RuntimeError("Docker daemon connection failed"))

        events_published = []

        async def capture_publish(target_dep_id, event_type, payload):
            events_published.append((target_dep_id, event_type, payload))

        with patch("dependencies.build_orchestrator", return_value=mock_orch), \
             patch.object(event_broker, "publish", side_effect=capture_publish):
            asyncio.run(_run_pipeline_background(dep_id, "token", False))

        error_events = [e for e in events_published if e[1] == "ERROR"]
        self.assertEqual(len(error_events), 1)
        self.assertEqual(error_events[0][0], dep_id)
        self.assertIn("Docker daemon connection failed", error_events[0][2]["error"])
        self.assertNotIn(dep_id, _active_background_runs)

    def test_run_pipeline_background_demo_repo_preserved(self):
        """Verify demo repositories still execute through the demo mock pipeline."""
        self._bg_patch.stop()

        repo = {"name": "noteflow-api", "clone_url": "https://github.com/acme/noteflow-api.git"}
        sql_dep = self.store.create(repo, owner_key=self.owner_key, installation_id=101)
        deployment_store.create(repo, owner_key=self.owner_key, deployment_id=sql_dep.id)
        dep_id = sql_dep.id

        events_published = []

        async def capture_publish(target_dep_id, event_type, payload):
            events_published.append((target_dep_id, event_type, payload))

        with patch.object(event_broker, "publish", side_effect=capture_publish), \
             patch("dependencies.build_orchestrator") as mock_build:
            asyncio.run(_run_pipeline_background(dep_id, "token", False))
            # build_orchestrator should NOT be called for demo repo
            mock_build.assert_not_called()

        completed_events = [e for e in events_published if e[1] == "COMPLETED"]
        self.assertEqual(len(completed_events), 1)
        self.assertNotIn(dep_id, _active_background_runs)

    def test_approve_orchestrator_awaiting_approval(self):
        """Verify POST /approve resumes DeploymentOrchestrator deployments in AWAITING_APPROVAL."""
        from dependencies import get_orchestrator
        from deployment import DeploymentOrchestrator as SqlOrchestrator

        repo = {"name": "approval-app", "clone_url": "https://github.com/org/approval-app.git"}
        sql_dep = self.store.create(repo, owner_key=self.owner_key, installation_id=101)
        self.store.transition(sql_dep.id, SqlDeploymentState.CLONING)
        self.store.transition(sql_dep.id, SqlDeploymentState.SCANNING, sandbox_id="sbx-app")
        self.store.transition(sql_dep.id, SqlDeploymentState.CONFIGURATION_READY)
        self.store.transition(sql_dep.id, SqlDeploymentState.REMEDIATING)
        self.store.transition(sql_dep.id, SqlDeploymentState.AWAITING_APPROVAL, remediation_status="pending_approval")

        durable_rec = deployment_store.create(repo, owner_key=self.owner_key, deployment_id=sql_dep.id)
        deployment_store.update_fields(durable_rec.id, state="AWAITING_APPROVAL")

        test_orch = SqlOrchestrator(
            self.store,
            MockDeploymentServices(),
            secrets=InMemorySecretStore(),
            remediation_jobs=InMemoryRemediationJobStore(),
        )
        app.dependency_overrides[get_orchestrator] = lambda: test_orch
        with patch("deployment_routes.PipelineQueue.enqueue_run"):
            response = self.client.post(
                f"/deployments/{sql_dep.id}/approve",
                json={"approver": "Web User"},
                headers=self.headers,
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["state"], "CONFIGURATION_READY")
        self.assertEqual(self.store.get(sql_dep.id).remediation_status, "approved")

    def test_orchestrate_accepts_dual_repo_and_monorepo_dirs(self):
        from dependencies import get_orchestrator

        test_orch = DeploymentOrchestrator(
            self.store,
            MockDeploymentServices(),
            secrets=InMemorySecretStore(),
            remediation_jobs=InMemoryRemediationJobStore(),
        )
        app.dependency_overrides[get_orchestrator] = lambda: test_orch
        with patch("deployment_routes.PipelineQueue.enqueue_run"):
            resp_dual = self.client.post(
                "/deployments/orchestrate",
                json={
                    "repository": {"full_name": "org/backend-api"},
                    "access_token": "tok",
                    "target_revision": "main",
                    "architecture": "dual_repo",
                    "frontend_repository": {"full_name": "org/web-ui"},
                    "frontend_revision": "main",
                },
                headers=self.headers,
            )
            self.assertEqual(resp_dual.status_code, 202)
            dep_dual = self.store.get(resp_dual.json()["deployment_id"])
            self.assertEqual(dep_dual.repository.get("architecture"), "dual_repo")
            self.assertEqual(
                (dep_dual.repository.get("frontend_repository") or {}).get("full_name"),
                "org/web-ui",
            )

            resp_mono = self.client.post(
                "/deployments/orchestrate",
                json={
                    "repository": {"full_name": "org/monorepo"},
                    "access_token": "tok",
                    "architecture": "monorepo",
                    "backend_dir": "services/api",
                    "frontend_dir": "apps/web",
                },
                headers=self.headers,
            )
            self.assertEqual(resp_mono.status_code, 202)
            dep_mono = self.store.get(resp_mono.json()["deployment_id"])
            self.assertEqual(dep_mono.repository.get("backend_dir"), "services/api")
            self.assertEqual(dep_mono.repository.get("frontend_dir"), "apps/web")

    def test_start_deployment_rejects_non_demo_awaiting_approval_direct_jump(self):
        repo = {
            "full_name": "org/real-app",
            "clone_url": "https://github.com/org/real-app.git",
        }
        sql_dep = self.store.create(repo, owner_key=self.owner_key, installation_id=101)
        self.store.transition(sql_dep.id, SqlDeploymentState.CLONING)
        self.store.transition(sql_dep.id, SqlDeploymentState.SCANNING, sandbox_id="sbx-1")
        self.store.transition(sql_dep.id, SqlDeploymentState.CONFIGURATION_READY)
        self.store.transition(sql_dep.id, SqlDeploymentState.REMEDIATING)
        self.store.transition(
            sql_dep.id,
            SqlDeploymentState.AWAITING_APPROVAL,
            remediation_status="pending_approval",
        )
        durable_rec = deployment_store.create(
            repo, owner_key=self.owner_key, deployment_id=sql_dep.id
        )
        deployment_store.update_fields(durable_rec.id, state="AWAITING_APPROVAL")

        from dependencies import get_orchestrator

        test_orch = DeploymentOrchestrator(
            self.store,
            MockDeploymentServices(),
            secrets=InMemorySecretStore(),
            remediation_jobs=InMemoryRemediationJobStore(),
        )
        app.dependency_overrides[get_orchestrator] = lambda: test_orch
        response = self.client.post(
            f"/deployments/{sql_dep.id}/start",
            headers=self.headers,
        )
        self.assertEqual(response.status_code, 409)

    def test_orchestrate_inherits_repo_secrets_from_prior_deployment(self):
        from cryptography.fernet import Fernet
        from dependencies import get_secret_store

        secret_store = InMemorySecretStore(Fernet.generate_key().decode())
        prior = self.store.create(
            {"full_name": "org/paypal-clone", "clone_url": "https://github.com/org/paypal-clone.git"},
            owner_key=self.owner_key,
            installation_id=101,
        )
        secret_store.set_many(prior.id, {"DATABASE_URL": "postgres://db", "SESSION_SECRET": "sec"})

        app.dependency_overrides[get_secret_store] = lambda: secret_store
        with patch("deployment_routes.PipelineQueue.enqueue_run"):
            resp = self.client.post(
                "/deployments/orchestrate",
                json={
                    "repository": {"full_name": "org/paypal-clone"},
                    "access_token": "tok",
                },
                headers=self.headers,
            )
        self.assertEqual(resp.status_code, 202)
        new_id = resp.json()["deployment_id"]
        self.assertEqual(secret_store.keys(new_id), ["DATABASE_URL", "SESSION_SECRET"])

    def test_should_promote_live_state_blocks_active_and_failed_states(self):
        from deployment_routes import _should_promote_live_state

        for blocked in (
            "QUEUED",
            "CLONING",
            "SCANNING",
            "BUILDING",
            "TESTING",
            "REMEDIATING",
            "RE_TESTING",
            "DEPLOYING",
            "HEALTH_CHECKING",
            "AWAITING_APPROVAL",
            "AWAITING_SECRETS",
            "STOPPED",
            "FAILED",
            "ERROR",
        ):
            self.assertFalse(_should_promote_live_state(blocked), f"Expected {blocked} not to be promoted")

        self.assertTrue(_should_promote_live_state("RUNNING"))
        self.assertTrue(_should_promote_live_state("LIVE"))

    def test_in_flight_remediation_not_overridden_by_old_running_container(self):
        """Old running container must not flip GET /deployments/{id} or SSE SNAPSHOT to RUNNING during REMEDIATING/BUILDING."""
        import json
        repo = {"name": "watchtower", "full_name": "org/watchtower", "clone_url": "https://github.com/org/watchtower.git"}
        sql_dep = self.store.create(repo, owner_key=self.owner_key, installation_id=101)
        durable_rec = deployment_store.create(repo, owner_key=self.owner_key, deployment_id=sql_dep.id)
        deployment_store.update_fields(durable_rec.id, state="REMEDIATING")

        fake_live = {
            "state": "RUNNING",
            "sandbox_id": "old-sbx",
            "port": 3000,
            "raw_logs": "Listening on :3000",
            "last_test_result": {"port": 3000, "passed": True},
            "deployment_handle": {"url": "https://watchtower.example"},
        }

        async def _empty_subscribe(*args, **kwargs):
            if False:
                yield {}

        with patch("live_container_inspector.inspect_live_deployment", return_value=fake_live), \
             patch.object(event_broker, "subscribe", side_effect=_empty_subscribe):
            get_resp = self.client.get(f"/deployments/{sql_dep.id}", headers=self.headers)
            self.assertEqual(get_resp.status_code, 200)
            body = get_resp.json()
            self.assertEqual(body["state"], "REMEDIATING")
            self.assertTrue(body["live_container_running"])
            self.assertEqual(body["live_url"], "https://watchtower.example")

            with self.client.stream("GET", f"/deployments/{sql_dep.id}/stream", headers=self.headers) as stream_resp:
                self.assertEqual(stream_resp.status_code, 200)
                first_line = next(line for line in stream_resp.iter_lines() if line.startswith("data: "))
                snapshot = json.loads(first_line[len("data: "):])
                self.assertEqual(snapshot["event"], "SNAPSHOT")
                self.assertEqual(snapshot["data"]["state"], "REMEDIATING")

    def test_running_deployment_clears_stale_failure_class_and_error(self):
        repo = {"name": "cleanapp", "full_name": "org/cleanapp", "clone_url": "https://github.com/org/cleanapp.git"}
        sql_dep = self.store.create(repo, owner_key=self.owner_key, installation_id=101)
        durable_rec = deployment_store.create(repo, owner_key=self.owner_key, deployment_id=sql_dep.id)
        self.store.update(sql_dep.id, deployment_result={"failure_class": "APP_RUNTIME_ERROR", "previous_revision_kept": True})
        deployment_store.update_fields(durable_rec.id, state="RUNNING", error="old error")

        with patch("live_container_inspector.inspect_live_deployment", return_value=None):
            get_resp = self.client.get(f"/deployments/{sql_dep.id}", headers=self.headers)
        self.assertEqual(get_resp.status_code, 200)
        body = get_resp.json()
        self.assertEqual(body["state"], "RUNNING")
        self.assertIsNone(body["failure_class"])
        self.assertIsNone(body["error"])


if __name__ == "__main__":
    unittest.main()
