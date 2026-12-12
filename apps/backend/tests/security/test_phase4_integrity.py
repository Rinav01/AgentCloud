"""Phase 4 (Deployment & Verification Integrity) regression tests."""

from __future__ import annotations

import asyncio
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import MagicMock

from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parents[4]
DOCKER_TESTER_SRC = REPO_ROOT / "services" / "docker-tester" / "src"


def test_task4_1_workspace_hash_changes_on_single_byte_diff():
    from deployment_state import compute_workspace_artifact_hash

    h1 = compute_workspace_artifact_hash("sbx-1", "abc123", 1, "diff --git a/app.py b/app.py\n+x = 1\n")
    h2 = compute_workspace_artifact_hash("sbx-1", "abc123", 1, "diff --git a/app.py b/app.py\n+x = 2\n")
    assert h1 != h2
    assert len(h1) == 64


def test_task4_1_expired_and_mismatched_approvals_rejected():
    from dependencies import get_session_store
    from deployment_routes import deployment_store
    from deployment_state import DeploymentState as DurableState
    from main import app
    from stores import SessionRecord

    owner_key = f"user:{uuid.uuid4()}"
    session = SessionRecord(
        id="sess-p4",
        installation_id=0,
        github_login="reviewer",
        owner_key_override=owner_key,
        role="user",
    )

    class _FakeSessionStore:
        def get(self, _token: str):
            return session

    app.dependency_overrides[get_session_store] = lambda: _FakeSessionStore()
    try:
        client = TestClient(app)

        # 1. Expired approval -> 410 Gone
        rec_exp = deployment_store.create({"name": "p4-exp"}, owner_key=owner_key)
        rec_exp = deployment_store.transition(rec_exp.id, DurableState.SCANNING, expected_version=rec_exp.version)
        rec_exp = deployment_store.transition(rec_exp.id, DurableState.SCAN_COMPLETED, expected_version=rec_exp.version)
        rec_exp = deployment_store.transition(
            rec_exp.id,
            DurableState.BLOCKED,
            expected_version=rec_exp.version,
            approved_artifact_hash="a" * 64,
            approval_expires_at=datetime.now(timezone.utc) - timedelta(minutes=1),
        )
        resp_exp = client.post(
            f"/deployments/{rec_exp.id}/approve",
            headers={"Authorization": "Bearer dummy"},
            json={"approver": "reviewer", "artifact_hash": "a" * 64},
        )
        assert resp_exp.status_code == 410

        # 2. Mismatched artifact_hash -> 409 Conflict
        rec_mis = deployment_store.create({"name": "p4-mis"}, owner_key=owner_key)
        rec_mis = deployment_store.transition(rec_mis.id, DurableState.SCANNING, expected_version=rec_mis.version)
        rec_mis = deployment_store.transition(rec_mis.id, DurableState.SCAN_COMPLETED, expected_version=rec_mis.version)
        rec_mis = deployment_store.transition(
            rec_mis.id,
            DurableState.BLOCKED,
            expected_version=rec_mis.version,
            approved_artifact_hash="a" * 64,
            approval_expires_at=datetime.now(timezone.utc) + timedelta(minutes=15),
        )
        resp_mis = client.post(
            f"/deployments/{rec_mis.id}/approve",
            headers={"Authorization": "Bearer dummy"},
            json={"approver": "reviewer", "artifact_hash": "b" * 64},
        )
        assert resp_mis.status_code == 409

        # 3. Matching artifact_hash within window -> 200 OK
        resp_ok = client.post(
            f"/deployments/{rec_mis.id}/approve",
            headers={"Authorization": "Bearer dummy"},
            json={"approver": "reviewer", "artifact_hash": "a" * 64},
        )
        assert resp_ok.status_code == 200
        assert resp_ok.json()["state"] == DurableState.DEPLOYING
    finally:
        app.dependency_overrides.pop(get_session_store, None)


def test_task4_2_orchestrator_auto_rolls_back_on_live_probe_failure():
    from adapters.contracts import DeployerAdapter, DeploymentHandle, SandboxHandle, ValidatedScanReport
    from adapters.mock_adapters import MockAgentAdapter, MockAnalyzerAdapter, MockSandboxAdapter, MockTesterAdapter
    from deployment_state import DeploymentState, DurableDeploymentStore
    from orchestrator import PipelineOrchestrator

    class FailingProbeRollbackDeployer(DeployerAdapter):
        def __init__(self) -> None:
            self.rollback_calls: list[tuple[str, str | None]] = []

        async def deploy_artifact(self, sandbox: SandboxHandle, artifact_hash: str, analysis: ValidatedScanReport) -> DeploymentHandle:
            return DeploymentHandle(
                deployment_id="dep-rb",
                artifact_hash=artifact_hash,
                container_id="cnt-new",
                url="https://app.example.test",
            )

        async def verify_health(self, handle: DeploymentHandle, timeout_seconds: int = 60) -> bool:
            return False

        async def rollback(self, handle: DeploymentHandle, previous_image: str | None = None) -> dict:
            self.rollback_calls.append((handle.artifact_hash, previous_image))
            return {"rolled_back": True, "image": previous_image}

    store = DurableDeploymentStore()
    rec = store.create({"name": "rb-app"})
    rec.previous_stable_image = "agentcloud/app-rb:v1"

    deployer = FailingProbeRollbackDeployer()
    orch = PipelineOrchestrator(
        store=store,
        analyzer=MockAnalyzerAdapter(),
        sandbox=MockSandboxAdapter(),
        tester=MockTesterAdapter(),
        agent=MockAgentAdapter(),
        deployer=deployer,
    )

    final_rec = asyncio.run(orch.execute(rec.id))
    assert final_rec.state == DeploymentState.FAILED_ROLLED_BACK
    assert len(deployer.rollback_calls) == 1
    assert deployer.rollback_calls[0][1] == "agentcloud/app-rb:v1"
    assert "rolled back" in (final_rec.error or "").lower()


def test_task4_2_app_deployer_rollback_restores_previous_image():
    if str(DOCKER_TESTER_SRC) not in sys.path:
        sys.path.insert(0, str(DOCKER_TESTER_SRC))

    from app_runtime import AppDeployer
    from settings import TesterSettings

    client = MagicMock()
    old_cnt = MagicMock()
    old_cnt.id = "old-bad-id"
    restored_cnt = MagicMock()
    restored_cnt.id = "restored-good-id"
    client.containers.get.side_effect = [old_cnt, Exception("not found"), Exception("not found")]
    client.containers.run.return_value = restored_cnt
    net = MagicMock()
    net.id = "abcdef1234567890"
    client.networks.get.return_value = net

    deployer = AppDeployer(lambda: client, TesterSettings())
    res = deployer.rollback(
        slug="my-app",
        previous_image="agentcloud/app-1:stable",
        port=8000,
        env={"PORT": "8000"},
        deployment_id="dep-1",
    )
    assert res["rolled_back"] is True
    assert res["image"] == "agentcloud/app-1:stable"
    old_cnt.remove.assert_called_once_with(force=True)
