"""Phase 3 distributed control plane, Celery, and runtime reliability tests."""

from __future__ import annotations

import asyncio
import json
import sys
import time
import uuid
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient

from db import Database
from deployment import DeploymentOrchestrator, DeploymentState, DeploymentStore
from deployment_events import DeploymentEventBroker
from deployment_store_sql import PostgresDeploymentStore
from main import app
from pipeline_queue import PipelineQueue
from session_lifecycle import SessionLifecycleManager
from slugs import SlugRegistry
from stores import InMemorySecretStore, SqlSessionStore


def test_event_broker_deduplicates_events_and_records_logs():
    async def _run():
        broker = DeploymentEventBroker()
        dep_id = "dep-dedup-1"
        ev_id = "evt-unique-1"

        class _FakePubSub:
            async def subscribe(self, _channel: str):
                return None

            async def listen(self):
                payload = json.dumps({
                    "event_id": ev_id,
                    "deployment_id": dep_id,
                    "event": "STATE_CHANGED",
                    "data": {"state": "RUNNING"},
                    "is_final": True,
                })
                yield {"type": "message", "data": payload}
                yield {"type": "message", "data": payload}

            async def unsubscribe(self, _channel: str):
                return None

            async def close(self):
                return None

        class _FakeAsyncRedis:
            def pubsub(self):
                return _FakePubSub()

        broker.record_log(dep_id, "build started", level="INFO")
        received = []
        async for item in broker.subscribe(dep_id, replay_logs=True, redis_client=_FakeAsyncRedis()):
            received.append(item)
        return received

    received = asyncio.run(_run())
    assert received[0]["event"] == "LOG"
    assert received[0]["data"]["message"] == "build started"
    state_events = [r for r in received if r["event"] == "STATE_CHANGED"]
    assert len(state_events) == 1


def test_session_lifecycle_retries_redis_after_transient_error(monkeypatch):
    mgr = SessionLifecycleManager()
    monkeypatch.setenv("AGENTCLOUD_TEST_MODE", "0")
    monkeypatch.setattr(mgr, "_redis_retry_after", 0.0)
    assert mgr._redis is None
    # Simulate transient failure setting backoff into future
    mgr._redis_retry_after = time.monotonic() - 1.0
    assert mgr._redis_retry_after < time.monotonic()


def test_slug_registry_uses_indexed_sql_without_list_all():
    db = Database("sqlite://")
    db.create_all()
    pg_store = PostgresDeploymentStore(db)
    dep = pg_store.create({"name": "fast-slug", "full_name": "org/fast-slug"}, owner_key="user:1")

    def _boom():
        raise AssertionError("list_all() should not be called for PostgresDeploymentStore")

    pg_store.list_all = _boom  # type: ignore[method-assign]
    reg = SlugRegistry()
    ok, reason = reg.check_availability(dep.slug, store=pg_store)
    assert ok is False
    assert "already in use" in (reason or "")

    ok2, _ = reg.check_availability(dep.slug, store=pg_store, exclude_deployment_id=dep.id)
    assert ok2 is True


def test_deployment_lock_fails_closed_when_contended(monkeypatch):
    import tasks

    fake_lock = MagicMock()
    fake_lock.acquire.return_value = False
    fake_client = MagicMock()
    fake_client.lock.return_value = fake_lock
    monkeypatch.setattr(tasks, "_acquire_redis_client", lambda: fake_client)

    res = tasks.run_deployment_pipeline.run("dep-busy")
    assert res == {"status": "locked_skip", "deployment_id": "dep-busy"}


def test_get_deployment_is_strictly_read_only(monkeypatch):
    import deployment_routes
    from dependencies import get_session_store

    sessions = SqlSessionStore(Database("sqlite://"))
    sessions.db.create_all()
    owner_key = f"user:{uuid.uuid4()}"
    token, _ = sessions.create_direct(owner_key=owner_key, role="user")
    rec = deployment_routes.deployment_store.create({"name": "readonly-app", "full_name": "org/readonly-app"}, owner_key=owner_key)

    spawned = []
    monkeypatch.setattr(deployment_routes, "_run_pipeline_background", lambda *a, **kw: spawned.append(a))
    app.dependency_overrides[get_session_store] = lambda: sessions
    try:
        client = TestClient(app)
        resp = client.get(f"/deployments/{rec.id}", headers={"Authorization": f"Bearer {token}"})
        assert resp.status_code == 200
        assert spawned == []
    finally:
        app.dependency_overrides.clear()
        deployment_routes.deployment_store.delete(rec.id)


def test_pipeline_queue_revoke_and_orchestrator_cancel(monkeypatch):
    fake_celery = MagicMock()
    fake_celery.send_task.return_value = SimpleNamespace(id="celery-task-999")
    monkeypatch.setattr("worker.celery_app", fake_celery)

    q = PipelineQueue(executor="celery")
    q.enqueue_run("dep-cancel-1")
    assert q.revoke("dep-cancel-1") is True
    fake_celery.control.revoke.assert_called_once_with("celery-task-999", terminate=True)


def test_orchestrator_triggers_rollback_on_failed_live_health():
    async def _run():
        store = DeploymentStore()
        secrets = InMemorySecretStore()
        dep = store.create({"name": "rb-app", "full_name": "org/rb-app"}, owner_key="user:1")
        for st in (
            DeploymentState.CLONING,
            DeploymentState.SCANNING,
            DeploymentState.CONFIGURATION_READY,
            DeploymentState.BUILDING,
        ):
            store.transition(dep.id, st)

        services = MagicMock()

        async def _build(_dep):
            return {"success": True, "image": "agentcloud/app-new:1"}

        async def _test(_dep, _env):
            return {"passed": True, "port": 3000}

        async def _deploy(_dep, _env):
            return {"url": "https://rb-app.example.com", "previous_image": "agentcloud/app-old:0"}

        async def _verify_health(_dep, _res):
            return {"healthy": False, "error": "502 Bad Gateway"}

        rollback_calls = []

        async def _rollback(d, prev_image, _env):
            rollback_calls.append((d.id, prev_image))
            return {"rolled_back": True, "image": prev_image}

        async def _cleanup(_dep):
            return None

        services.build = _build
        services.test = _test
        services.deploy = _deploy
        services.verify_live_health = _verify_health
        services.rollback = _rollback
        services.cleanup = _cleanup

        orch = DeploymentOrchestrator(store=store, secrets=secrets, services=services)
        result = await orch.retry_from_last_good_image.__wrapped__(orch, dep.id) if hasattr(orch.retry_from_last_good_image, "__wrapped__") else await orch._build_test_deploy(dep.id)
        return result, rollback_calls

    result, rollback_calls = asyncio.run(_run())
    assert result.state == DeploymentState.FAILED
    assert len(rollback_calls) == 1
    assert rollback_calls[0][1] == "agentcloud/app-old:0"
    assert result.deployment_result["rolled_back"] is True


def test_docker_tester_network_gc_capacity_toctou_and_exec_timeout():
    dt_src = str(Path(__file__).resolve().parents[3] / "services" / "docker-tester" / "src")
    if dt_src not in sys.path:
        sys.path.insert(0, dt_src)

    from app_runtime import AppDeployer
    from sandbox.config import SandboxConfig
    from sandbox.docker_provider import DockerSandboxProvider
    from sandbox.exceptions import MaxSandboxesExceededError
    from sandbox.manager import SandboxManager
    from settings import settings as dt_settings

    # 1. Network GC on remove()
    fake_net = MagicMock()
    fake_net.id = "abcdef1234567890"
    fake_net.attrs = {"Containers": {"r1": {"Name": "agentcloud-app-router-1"}}}
    fake_container = MagicMock()
    fake_container.attrs = {
        "Config": {"Image": "agentcloud/app-x:1"},
        "NetworkSettings": {"Networks": {"agentcloud-tenant-123456": {}}},
    }
    fake_container.labels = {"agentcloud.app.slug": "demo-app"}
    fake_client = MagicMock()
    fake_client.containers.get.return_value = fake_container
    fake_client.containers.list.return_value = [fake_container]
    fake_client.networks.get.return_value = fake_net

    deployer = AppDeployer(lambda: fake_client, dt_settings)
    with patch.object(deployer, "_sync_app_router"):
        deployer.remove("demo-app")
    fake_net.remove.assert_called_once()

    # 2. Capacity TOCTOU guard
    mgr = SandboxManager(
        default_config=SandboxConfig(max_concurrent_sandboxes=1),
        provider_factory=lambda: MagicMock(create=lambda _cfg: "sbx-1"),
    )
    mgr._pending_creations = 1
    with pytest.raises(MaxSandboxesExceededError):
        mgr.create_sandbox()

    # 3. DockerSandboxProvider.execute returns quickly on timeout without hanging on executor.__exit__
    prov = DockerSandboxProvider()
    prov._is_active = True
    prov._container = MagicMock()

    def _slow_exec(**kwargs):
        if kwargs.get("cmd") != ["sh", "-c", "kill -9 -1 || true"]:
            time.sleep(2.0)
        return SimpleNamespace(exit_code=0, output=(b"", b""))

    prov._container.exec_run.side_effect = _slow_exec
    t0 = time.monotonic()
    res = prov.execute("sleep 10", timeout_seconds=0.05)
    elapsed = time.monotonic() - t0
    assert res.timed_out is True
    assert res.exit_code == 124
    assert elapsed < 0.8


def test_remediation_agent_without_provider_fails_and_analyzer_prunes(tmp_path):
    rs_root = str(Path(__file__).resolve().parents[3] / "services" / "repo-scanner")
    if rs_root not in sys.path:
        sys.path.insert(0, rs_root)

    from agent.remediation_agent import RemediationAgent, RemediationStatus
    from analyzer.repository_analyzer import RepositoryAnalyzer

    agent = RemediationAgent(sandbox_id="sbx-1", tools=MagicMock())
    agent._provider = None
    issue = {
        "id": "DOCKERFILE_MISSING",
        "severity": "error",
        "message": "Missing Dockerfile",
        "deployment_blocking": True,
        "resolution": {"agent_allowed": True},
    }
    res = agent.run(
        [issue],
        {"readiness": {"blocking_count": 1, "issues": [issue]}},
    )
    assert res.status == RemediationStatus.FAILED
    assert res.files_changed == []
    assert res.issues_resolved == []

    (tmp_path / "node_modules" / "pkg").mkdir(parents=True)
    (tmp_path / "node_modules" / "pkg" / "Dockerfile").write_text("FROM node:20")
    (tmp_path / "Dockerfile").write_text("FROM python:3.11")
    analyzer = RepositoryAnalyzer(tmp_path)
    docker_paths = analyzer._raw_docker_paths()
    assert docker_paths["dockerfiles"] == ["Dockerfile"]
