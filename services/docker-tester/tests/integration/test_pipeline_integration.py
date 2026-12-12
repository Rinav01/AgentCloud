"""Real Docker: build → smoke test → deploy, using the fixtures in tests/fixtures/.

Skipped automatically when Docker or the agentcloud-analyzer-sandbox image is unavailable.
Run with:  bash scripts/run_all_tests.sh   (or pytest services/docker-tester/tests/integration)
"""

import shutil
import time
import uuid
from pathlib import Path

import pytest

docker = pytest.importorskip("docker")

from app_runtime import AppDeployer, AppTester  # noqa: E402
from builder import ImageBuilder  # noqa: E402
from sandbox.observability.store import ObservabilityStore  # noqa: E402
from settings import TesterSettings  # noqa: E402

FIXTURES = Path(__file__).resolve().parents[4] / "tests" / "fixtures"
SANDBOX_IMAGE = "agentcloud-analyzer-sandbox:latest"


@pytest.fixture(scope="module")
def client():
    try:
        c = docker.from_env()
        c.ping()
        c.images.get(SANDBOX_IMAGE)
    except Exception as exc:
        pytest.skip(f"Docker or {SANDBOX_IMAGE} not available: {exc}")
    return c


@pytest.fixture
def settings():
    return TesterSettings(
        sandbox_image=SANDBOX_IMAGE,
        apps_network=f"agc-it-apps-{uuid.uuid4().hex[:6]}",
        apps_domain="apps.test",
        test_timeout_seconds=60,
        build_timeout_seconds=600,
    )


def build(client, settings, fixture, tmp_path, tag):
    repo = tmp_path / "repository"
    shutil.copytree(FIXTURES / fixture, repo)
    store = ObservabilityStore()
    result = ImageBuilder(lambda: client, settings, store).build(
        repo_root=repo, context=".", dockerfile="Dockerfile", tag=tag, log_key="it"
    )
    return result, store


def test_known_good_app_builds_passes_and_deploys(client, settings, tmp_path):
    tag = f"agentcloud/app-it{uuid.uuid4().hex[:8]}:test"
    deployer = AppDeployer(lambda: client, settings)
    slug = f"it-{uuid.uuid4().hex[:6]}"
    try:
        result, store = build(client, settings, "sample-fastapi-app", tmp_path, tag)
        assert result["success"], result
        assert any(e.service == "build" for e in store.get_logs("it", limit=1000))

        outcome = AppTester(lambda: client, settings).run(image=tag, port=8000, deployment_id="it")
        assert outcome["passed"], outcome
        assert outcome["port"] == 8000

        deployed = deployer.deploy(slug=slug, image=tag, port=8000, env={"GREETING": "hi"}, deployment_id="it")
        container = client.containers.get(f"app-{slug}")
        for _ in range(20):
            container.reload()
            if container.status == "running":
                break
            time.sleep(0.5)
        assert container.status == "running"
        assert container.attrs["HostConfig"]["RestartPolicy"]["Name"] == "on-failure"
        assert "no-new-privileges:true" in container.attrs["HostConfig"]["SecurityOpt"]
        assert container.attrs["Config"]["User"] == "10001:10001"
        assert deployed["url"] == f"http://{slug}.apps.test"
        routers = deployer.traefik_dynamic_config()["http"]["routers"]
        assert f"app-{slug}" in routers
    finally:
        deployer.remove(slug)
        for net in client.networks.list(names=[settings.apps_network]):
            net.remove()
        try:
            client.images.remove(tag, force=True)
        except Exception:
            pass

    leftovers = client.containers.list(all=True, filters={"label": ["agentcloud.deployment.id=it", "agentcloud.kind=test"]})
    assert leftovers == []  # test containers are always destroyed


def test_crashing_app_fails_with_readable_logs(client, settings, tmp_path):
    tag = f"agentcloud/app-it{uuid.uuid4().hex[:8]}:crash"
    try:
        result, _ = build(client, settings, "sample-crashing-app", tmp_path, tag)
        assert result["success"], result
        outcome = AppTester(lambda: client, settings).run(image=tag, port=8000, deployment_id="it-crash")
        assert outcome["passed"] is False
        assert "exited with code 3" in outcome["failure_reason"]
        assert "DATABASE_URL is not set" in outcome["logs"]
    finally:
        try:
            client.images.remove(tag, force=True)
        except Exception:
            pass
