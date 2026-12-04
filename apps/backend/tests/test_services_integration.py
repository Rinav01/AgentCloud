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
        return "ghs_installationtoken123"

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
    assert body["github_token"] == "ghs_installationtoken123"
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


def test_monorepo_build_test_deploy_wires_backend_url_to_frontend():
    call_log = []

    class MultiRecorder:
        def __call__(self, request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content or b"{}") if request.content else {}
            call_log.append((request.method, request.url.path, body))
            if request.url.path == "/workspaces/sbx-1/build":
                return httpx.Response(200, json={"success": True, "image": f"agentcloud/app-{body['deployment_id']}:abc"})
            if request.url.path == "/test":
                port = 8000 if body["deployment_id"].endswith("-be") else 3000
                return httpx.Response(200, json={"passed": True, "port": port})
            if request.url.path == "/deploy":
                return httpx.Response(200, json={"url": f"http://{body['slug']}.apps.localhost:8080", "container_id": "c"})
            return httpx.Response(404, json={"detail": "not mocked"})

    client = DockerTesterClient("http://docker-tester:9999", "tok", transport=httpx.MockTransport(MultiRecorder()))

    async def tok(inst_id):
        return "t"

    services = AgentCloudDeploymentServices(client, tok, require_llm=False)
    mono = deployment(
        analysis={
            "components": [
                {"type": "backend", "root": "backend", "port": 8000},
                {"type": "frontend", "root": "frontend", "port": 3000},
            ],
            "infrastructure": {"dockerfiles": [
                {"path": "backend/Dockerfile", "exposed_ports": [8000]},
                {"path": "frontend/Dockerfile", "exposed_ports": [3000]},
            ]},
        }
    )
    mono.build_result = asyncio.run(services.build(mono))
    assert mono.build_result["success"] is True
    assert mono.build_result["backend_image"].endswith("-be:abc")
    assert mono.build_result["frontend_image"].endswith("-fe:abc")

    mono.test_result = asyncio.run(services.test(mono, {}))
    assert mono.test_result["passed"] is True

    res = asyncio.run(services.deploy(mono, {}))
    assert res["backend_slug"]
    assert res["url"] == "http://demo-abc123.apps.localhost:8080"
    fe_deploy_bodies = [b for _, path, b in call_log if path == "/deploy" and b["slug"] == "demo-abc123"]
    assert len(fe_deploy_bodies) == 1
    assert "NEXT_PUBLIC_API_URL" in fe_deploy_bodies[0]["env"]


def test_normalize_frontend_dockerfile_issue_marks_non_blocking():
    from deployment_services import _normalize_frontend_dockerfile_issue

    fe_analysis = {
        "application_type": "frontend",
        "readiness": {
            "blocking_count": 1,
            "warning_count": 0,
            "deployment_ready": False,
            "status": "blocked",
            "issues": [
                {
                    "id": "DOCKERFILE_MISSING",
                    "severity": "error",
                    "deployment_blocking": True,
                    "message": "No Dockerfile found for React frontend.",
                }
            ],
        },
    }
    normalized = _normalize_frontend_dockerfile_issue(fe_analysis)
    assert normalized["readiness"]["blocking_count"] == 0
    assert normalized["readiness"]["deployment_ready"] is True
    assert normalized["readiness"]["issues"][0]["severity"] == "info"
    assert normalized["readiness"]["issues"][0]["deployment_blocking"] is False

    be_analysis = {
        "application_type": "backend",
        "readiness": {
            "blocking_count": 1,
            "deployment_ready": False,
            "issues": [
                {
                    "id": "DOCKERFILE_MISSING",
                    "severity": "error",
                    "deployment_blocking": True,
                }
            ],
        },
    }
    unchanged = _normalize_frontend_dockerfile_issue(be_analysis)
    assert unchanged["readiness"]["blocking_count"] == 1
    assert unchanged["readiness"]["issues"][0]["deployment_blocking"] is True


def test_dual_repo_clone_scan_and_cleanup():
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content or "{}") if request.content else {}
        calls.append((request.method, request.url.path, body))
        if request.url.path == "/workspaces":
            idx = sum(1 for m, p, _ in calls if p == "/workspaces")
            return httpx.Response(200, json={"sandbox_id": f"sbx-{idx}"})
        if request.url.path == "/analyze":
            if body.get("sandbox_id") == "sbx-1":
                return httpx.Response(
                    200,
                    json={
                        "application_type": "backend",
                        "components": [{"type": "backend", "root": ".", "port": 8000}],
                        "readiness": {"issues": [], "blocking_count": 0, "deployment_ready": True},
                    },
                )
            return httpx.Response(
                200,
                json={
                    "application_type": "frontend",
                    "components": [{"type": "frontend", "root": ".", "port": 3000}],
                    "readiness": {
                        "issues": [
                            {
                                "id": "DOCKERFILE_MISSING",
                                "severity": "error",
                                "deployment_blocking": True,
                            }
                        ],
                        "blocking_count": 1,
                        "deployment_ready": False,
                    },
                },
            )
        if request.url.path.startswith("/workspaces/") and request.method == "DELETE":
            return httpx.Response(200, json={"deleted": True})
        return httpx.Response(200, json={})

    client = DockerTesterClient("http://tester", "svc-token", transport=httpx.MockTransport(handler))

    async def tok(inst_id):
        return "tok"

    services = AgentCloudDeploymentServices(client, tok, require_llm=False)
    dep = Deployment(
        id="dep-dual-1",
        repository={
            "full_name": "org/backend",
            "clone_url": "https://github.com/org/backend.git",
            "frontend_repository": {
                "full_name": "org/frontend",
                "clone_url": "https://github.com/org/frontend.git",
                "branch": "main",
            },
        },
        installation_id=42,
        commit_sha="main",
    )

    ws = asyncio.run(services.clone(dep))
    assert ws["sandbox_id"] == "sbx-1"
    dep.sandbox_id = ws["sandbox_id"]

    analysis = asyncio.run(services.scan(dep))
    assert analysis["repository_type"] == "dual_repo"
    assert analysis["readiness"]["deployment_ready"] is True
    assert analysis["readiness"]["blocking_count"] == 0
    assert {c["_workspace"] for c in analysis["components"]} == {"backend", "frontend"}

    asyncio.run(services.cleanup(dep))
    deleted_paths = {path for method, path, _ in calls if method == "DELETE"}
    assert deleted_paths == {"/workspaces/sbx-1", "/workspaces/sbx-2"}

