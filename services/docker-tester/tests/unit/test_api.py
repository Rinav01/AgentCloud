"""docker-tester HTTP API: authentication, workspace routes and read-only observability."""

import pytest
from fastapi.testclient import TestClient
from unittest.mock import MagicMock

from api import create_app
from fakes import FakeProvider, ok
from sandbox.manager import SandboxManager
from settings import TesterSettings

TOKEN = "test-service-token"
AUTH = {"Authorization": f"Bearer {TOKEN}"}


@pytest.fixture
def setup(tmp_path):
    def handler(argv, kwargs):
        if isinstance(argv, list) and argv[-2:] == ["rev-parse", "HEAD"]:
            return ok("deadbeef\n")
        return ok("listing\n")

    manager = SandboxManager(provider_factory=lambda: FakeProvider(tmp_path, handler))
    docker_client = MagicMock()
    docker_client.containers.list.return_value = []
    settings = TesterSettings(token=TOKEN, traefik_provider_token="traefik-token")
    app = create_app(settings=settings, manager=manager, client_provider=lambda: docker_client, reconcile_on_startup=False)
    return TestClient(app), manager, docker_client


def new_workspace(client):
    resp = client.post("/workspaces", headers=AUTH, json={
        "repo_full_name": "org/repo", "clone_url": "https://github.com/org/repo.git", "github_token": "mock-token",
    })
    assert resp.status_code == 201, resp.text
    return resp.json()["sandbox_id"]


def test_healthz_is_open_everything_else_needs_token(setup):
    client, _, _ = setup
    assert client.get("/healthz").status_code == 200
    for method, path in [("get", "/readyz"), ("post", "/workspaces"), ("get", "/apps"), ("get", "/sandboxes/sbx-1"), ("post", "/test")]:
        assert getattr(client, method)(path).status_code == 401, path
        assert getattr(client, method)(path, headers={"Authorization": "Bearer wrong"}).status_code == 401, path


def test_missing_token_configuration_fails_closed(tmp_path):
    app = create_app(settings=TesterSettings(token=""), manager=SandboxManager(provider_factory=lambda: FakeProvider(tmp_path)),
                     client_provider=MagicMock, reconcile_on_startup=False)
    assert TestClient(app).get("/apps").status_code == 503


def test_workspace_lifecycle_over_http(setup):
    client, manager, _ = setup
    sid = new_workspace(client)
    assert client.post(f"/workspaces/{sid}/exec", headers=AUTH, json={"argv": ["ls"]}).json()["stdout"] == "listing\n"
    assert client.put(f"/workspaces/{sid}/files", headers=AUTH, json={"path": "a.txt", "content": "hi"}).status_code == 200
    assert client.get(f"/workspaces/{sid}/files", headers=AUTH, params={"path": "a.txt"}).json()["content"] == "hi"
    assert client.put(f"/workspaces/{sid}/files", headers=AUTH, json={"path": "../x", "content": "hi"}).status_code == 400
    assert client.post(f"/workspaces/{sid}/exec", headers=AUTH, json={"argv": "ls -la"}).status_code == 422  # no shell strings
    assert client.delete(f"/workspaces/{sid}", headers=AUTH).status_code == 200
    assert manager.active_sandboxes_count == 0


def test_cannot_address_containers_not_created_by_service(setup):
    client, _, _ = setup
    assert client.post("/workspaces/sbx-cnt-sbx-1/exec", headers=AUTH, json={"argv": ["id"]}).status_code == 404
    assert client.post("/workspaces/agentcloud-postgres-1/analyze", headers=AUTH).status_code == 404
    assert client.delete("/sandboxes/some-host-container", headers=AUTH).json()["status"] == "skipped"


def test_test_and_deploy_validate_image_names(setup):
    client, _, _ = setup
    assert client.post("/test", headers=AUTH, json={"image": "alpine:latest"}).status_code == 422
    assert client.post("/deploy", headers=AUTH, json={"image": "alpine", "slug": "x", "port": 80}).status_code == 422
    resp = client.post("/deploy", headers=AUTH, json={"image": "agentcloud/app-d1:abc", "slug": "Bad_Slug", "port": 80})
    assert resp.status_code == 400


def test_traefik_feed_uses_its_own_token(setup):
    client, _, _ = setup
    assert client.get("/traefik/dynamic").status_code == 401
    assert client.get("/traefik/dynamic", params={"token": TOKEN}).status_code == 401
    assert client.get("/traefik/dynamic", params={"token": "traefik-token"}).json() == {"http": {"routers": {}, "services": {}}}


# -- observability (moved from the backend) ------------------------------------------------

def test_observability_endpoints_on_active_sandbox(setup):
    client, manager, _ = setup
    sandbox_id = manager.create_sandbox()

    snap = client.get(f"/sandboxes/{sandbox_id}", headers=AUTH).json()
    assert snap["sandbox_id"] == sandbox_id
    assert snap["state"] == "RUNNING"
    assert snap["security"]["privileged"] == "disabled"
    assert snap["security"]["docker_socket_available"] == "unavailable"

    metrics = client.get(f"/sandboxes/{sandbox_id}/metrics", headers=AUTH).json()
    assert metrics["memory"]["used_bytes"] == 50000000

    procs = client.get(f"/sandboxes/{sandbox_id}/processes", headers=AUTH).json()
    assert procs[0]["pid"] == 1 and procs[0]["command"] == "python main.py"

    logs = client.get(f"/sandboxes/{sandbox_id}/logs", headers=AUTH).json()
    assert logs[0]["level"] == "INFO"

    states = [e["state"] for e in client.get(f"/sandboxes/{sandbox_id}/timeline", headers=AUTH).json()]
    assert "CREATED" in states and "RUNNING" in states

    assert client.get(f"/sandboxes/{sandbox_id}/security", headers=AUTH).json()["privileged"] == "disabled"


def test_nonexistent_sandbox_404(setup):
    client, _, _ = setup
    assert client.get("/sandboxes/sbx-nonexistent", headers=AUTH).status_code == 404


def test_sse_event_stream_is_bounded(setup):
    client, manager, _ = setup
    sandbox_id = manager.create_sandbox()
    with client.stream("GET", f"/sandboxes/{sandbox_id}/events", headers=AUTH, params={"max_seconds": 0.5}) as response:
        assert response.status_code == 200
        assert "text/event-stream" in response.headers["content-type"]
        body = "".join(response.iter_text())
    assert "event: snapshot" in body
