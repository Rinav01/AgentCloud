"""AgentCloudDeploymentServices against a mocked docker-tester HTTP API."""

import asyncio
import json

import httpx
import pytest

from deployment import Deployment
from deployment_services import AgentCloudDeploymentServices
from docker_tester_client import DockerTesterClient, DockerTesterError


class Recorder:
    def __init__(self, responses):
        self.responses = responses
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        key = f"{request.method} {request.url.path}"
        status, body = self.responses.get(key, (404, {"detail": "not mocked"}))
        return httpx.Response(status, json=body)


def make_services(responses, token="svc-token"):
    recorder = Recorder(responses)
    client = DockerTesterClient("http://docker-tester:9999", token, transport=httpx.MockTransport(recorder))

    async def token_provider(installation_id):
        assert installation_id == 7
        return "test-installation-token-fake"  # not a real token — no ghs_ prefix to avoid secret scanners

    return AgentCloudDeploymentServices(client, token_provider, require_llm=False), recorder


def deployment(**kw):
    base = dict(
        id="d1", repository={"name": "demo", "full_name": "o/demo", "clone_url": "https://github.com/o/demo.git", "default_branch": "main"},
        installation_id=7, slug="demo-abc123", sandbox_id="sbx-1", commit_sha="0123456789abcdef",
        primary_component={"context": "api", "dockerfile": "Dockerfile", "port": 8000, "exposed_ports": [8000]},
        build_result={"image": "agentcloud/app-d1:0123456789ab"},
    )
    base.update(kw)
    return Deployment(**base)


def test_clone_sends_token_in_body_only_and_authenticates():
    services, rec = make_services({"POST /workspaces": (201, {"sandbox_id": "sbx-9", "commit_sha": "abc"})})
    result = asyncio.run(services.clone(deployment(sandbox_id=None)))
    assert result == {"sandbox_id": "sbx-9", "commit_sha": "abc"}
    req = rec.requests[0]
    assert req.headers["authorization"] == "Bearer svc-token"
    body = json.loads(req.content)
    assert body["clone_url"] == "https://github.com/o/demo.git"  # never tokenized
    assert body["github_token"] == "test-installation-token-fake"
    assert "ghs_" not in str(req.url)


def test_scan_runs_analyzer_in_workspace():
    services, rec = make_services({"POST /workspaces/sbx-1/analyze": (200, {"repository_name": "demo"})})
    assert asyncio.run(services.scan(deployment()))["repository_name"] == "demo"


def test_build_uses_primary_component():
    services, rec = make_services({"POST /workspaces/sbx-1/build": (200, {"success": True, "image": "x"})})
    asyncio.run(services.build(deployment()))
    body = json.loads(rec.requests[0].content)
    assert body == {"deployment_id": "d1", "commit_sha": "0123456789ab", "context": "api", "dockerfile": "Dockerfile"}


def test_test_and_deploy_payloads_carry_env_and_detected_port():
    services, rec = make_services({
        "POST /test": (200, {"passed": True, "port": 8080}),
        "POST /deploy": (200, {"url": "http://demo-abc123.localhost", "container_id": "c"}),
    })
    d = deployment()
    assert asyncio.run(services.test(d, {"API_KEY": "v"}))["passed"]
    d.test_result = {"port": 8080}
    asyncio.run(services.deploy(d, {"API_KEY": "v"}))
    test_body = json.loads(rec.requests[0].content)
    deploy_body = json.loads(rec.requests[1].content)
    assert rec.requests[0].url.path == "/test"
    assert test_body["image"] == "agentcloud/app-d1:0123456789ab"
    assert test_body["env"] == {"API_KEY": "v"}
    assert deploy_body["port"] == 8080
    assert deploy_body["slug"] == "demo-abc123"


def test_cleanup_tolerates_already_deleted_workspace():
    services, _ = make_services({"DELETE /workspaces/sbx-1": (404, {"detail": "gone"})})
    asyncio.run(services.cleanup(deployment()))


def test_errors_surface_as_docker_tester_error():
    services, _ = make_services({"POST /workspaces/sbx-1/analyze": (500, {"detail": "boom"})})
    with pytest.raises(DockerTesterError):
        asyncio.run(services.scan(deployment()))


def test_remediate_requires_llm_when_configured(monkeypatch):
    services, _ = make_services({})
    services.require_llm = True
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    with pytest.raises(RuntimeError, match="GEMINI_API_KEY"):
        asyncio.run(services.remediate(deployment(), [{"id": "X", "resolution": {"agent_allowed": True}}], {}))
