"""Unit and integration tests for env validation, CSPRNG secret bootstrap, AES-256-GCM masking, session lifecycle, and locked remediation."""

from __future__ import annotations

import asyncio
import base64
import os
import secrets
from pathlib import Path
from types import SimpleNamespace

import pytest
from cryptography.fernet import Fernet

from env_validation import ensure_runtime_platform_secrets, validate_runtime_env
from secret_catalog import (
    describe_secret,
    filter_user_required_secrets,
    generate_internal_secret_values,
    is_internal_auto_secret,
)
from session_lifecycle import SessionLifecycleManager
from stores import (
    InMemorySecretStore,
    InMemorySessionStore,
    SecretsUnavailableError,
    _Cipher,
    mask_secret_value,
)


def test_cipher_aes256_gcm_roundtrip_and_tamper_detection():
    key = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")
    cipher = _Cipher(key)
    ciphertext = cipher.encrypt("super-secret-db-password")
    assert ciphertext.startswith("gcm1:")
    assert "super-secret-db-password" not in ciphertext
    assert cipher.decrypt(ciphertext) == "super-secret-db-password"

    # Legacy Fernet ciphertext remains readable cleanly
    fernet_ct = Fernet(key.encode("ascii")).encrypt(b"legacy-value").decode("utf-8")
    assert cipher.decrypt(fernet_ct) == "legacy-value"

    # Tampered ciphertext fails integrity check
    parts = ciphertext.split(":")
    tampered = f"{parts[0]}:{parts[1]}:{parts[2][:-2]}AA"
    with pytest.raises(SecretsUnavailableError):
        cipher.decrypt(tampered)


def test_secret_store_masks_values_and_deletes_keys():
    key = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")
    store = InMemorySecretStore(key)
    store.set_many(
        "dep-sec-1",
        {
            "DATABASE_URL": "postgresql://prod:secret@db.internal:5432/cloud",
            "TINY": "abc",
        },
    )

    masked = {item["key"]: item for item in store.masked_entries("dep-sec-1")}
    assert masked["DATABASE_URL"]["masked_value"] == "••••loud"
    assert masked["TINY"]["masked_value"] == "••••••"
    assert "secret" not in str(masked)
    assert mask_secret_value("sk_live_9876543210") == "••••3210"

    assert store.delete_key("dep-sec-1", "TINY") is True
    assert store.delete_key("dep-sec-1", "NONEXISTENT") is False
    assert store.keys("dep-sec-1") == ["DATABASE_URL"]


def test_internal_secret_classification_and_guides():
    assert is_internal_auto_secret("SESSION_SECRET")
    assert is_internal_auto_secret("JWT_SECRET_KEY")
    assert is_internal_auto_secret("NEXTAUTH_SECRET")
    assert is_internal_auto_secret("WEBHOOK_SECRET")
    assert not is_internal_auto_secret("DATABASE_URL")
    assert not is_internal_auto_secret("OPENAI_API_KEY")

    user_req, auto_gen = filter_user_required_secrets(
        ["SESSION_SECRET", "DATABASE_URL", "JWT_SECRET_KEY", "STRIPE_SECRET_KEY"]
    )
    assert user_req == ["DATABASE_URL", "STRIPE_SECRET_KEY"]
    assert auto_gen == ["SESSION_SECRET", "JWT_SECRET_KEY"]

    generated = generate_internal_secret_values(auto_gen)
    assert set(generated.keys()) == {"SESSION_SECRET", "JWT_SECRET_KEY"}
    assert all(len(v) >= 24 for v in generated.values())

    guide = describe_secret("DATABASE_URL")
    assert "postgresql://" in guide["where_to_get"]
    assert len(guide["description"]) > 10


def test_env_validation_and_csprng_bootstrap(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.delenv("JWT_SECRET_KEY", raising=False)
    monkeypatch.delenv("SESSION_SECRET", raising=False)
    monkeypatch.delenv("SECRETS_ENCRYPTION_KEY", raising=False)

    dev_secrets = ensure_runtime_platform_secrets("development", secrets_file=tmp_path / "sec.json")
    assert len(dev_secrets["JWT_SECRET_KEY"]) >= 32
    assert len(dev_secrets["SESSION_SECRET"]) >= 32
    assert len(base64.urlsafe_b64decode(dev_secrets["SECRETS_ENCRYPTION_KEY"].encode())) == 32

    # Valid config passes
    valid_settings = SimpleNamespace(
        ENVIRONMENT="development",
        DATABASE_URL="sqlite:///./test.db",
        BACKEND_URL="http://localhost:8000",
        FRONTEND_URL="http://localhost:3000",
        DOCKER_TESTER_URL="http://localhost:8002",
        **dev_secrets,
        SESSION_TTL_HOURS=24,
    )
    validated = validate_runtime_env(valid_settings)
    assert validated.ENVIRONMENT == "development"

    # Production without keys fails clearly with human-readable fix instructions
    prod_bad = SimpleNamespace(
        ENVIRONMENT="production",
        DATABASE_URL="postgresql://localhost/db",
        BACKEND_URL="not-a-url",
        FRONTEND_URL="https://app.example.com",
        DOCKER_TESTER_URL="https://tester.example.com",
        JWT_SECRET_KEY="",
        SESSION_SECRET="",
        SECRETS_ENCRYPTION_KEY="",
        SESSION_TTL_HOURS=24,
    )
    with pytest.raises(RuntimeError) as exc_info:
        validate_runtime_env(prod_bad)
    assert "BACKEND_URL" in str(exc_info.value)


def test_new_session_closes_prior_session_only():
    mgr = SessionLifecycleManager()
    sess_store = InMemorySessionStore()

    code1, rec1 = sess_store.create(installation_id=42, github_user_id=7, github_login="alice")
    sess_store.redeem_login_code(code1)
    mgr.register_new_session(rec1.owner_key, sid=rec1.id, session_store=sess_store)

    code2, rec2 = sess_store.create(installation_id=42, github_user_id=7, github_login="alice")
    tok2, _ = sess_store.redeem_login_code(code2)
    summary = mgr.register_new_session(rec2.owner_key, sid=rec2.id, session_store=sess_store)

    assert summary["closed_previous_sid"] == rec1.id
    assert mgr.is_sid_active(rec1.owner_key, rec1.id) is False
    assert mgr.is_sid_active(rec2.owner_key, rec2.id) is True
    assert sess_store.get(tok2) is not None  # new session active


def test_session_changes_never_touch_deployments_or_databases(monkeypatch):
    """Signing in again used to cancel builds and delete the databases of live apps."""
    import docker_tester_client

    def _forbidden(self, *args, **kwargs):
        raise AssertionError("a session event called docker-tester")

    monkeypatch.setattr(docker_tester_client.DockerTesterClient, "_request", _forbidden)
    mgr = SessionLifecycleManager()
    mgr.register_new_session("user:1", sid="first")
    mgr.register_new_session("user:1", sid="second")
    mgr.close_sid("second", "user:1")

    import inspect
    import session_lifecycle as module

    source = inspect.getsource(module)
    for forbidden in ("DockerTesterClient", "cleanup_database", "transition(", "clear_transient_history"):
        assert forbidden not in source


def test_event_broker_records_and_replays_threadsafe_logs():
    import threading
    from deployment_events import DeploymentEventBroker

    broker = DeploymentEventBroker()
    dep_id = "dep-log-replay-1"

    async def _run():
        # Capture loop by publishing a harmless initial event
        await broker.publish(dep_id, "LOG", {"level": "INFO", "message": "[INIT] starting"})

        def _worker():
            broker.record_log(dep_id, "[SANDBOX] $ npm run build\n[SANDBOX] Compiled successfully")
            broker.record_log(dep_id, "[BUILD] Step 2/5 failed", level="ERROR")

        t = threading.Thread(target=_worker)
        t.start()
        t.join()

        entries = broker.get_logs(dep_id)
        messages = [e["message"] for e in entries]
        assert "[INIT] starting" in messages
        assert "[SANDBOX] $ npm run build" in messages
        assert "[SANDBOX] Compiled successfully" in messages
        assert "[BUILD] Step 2/5 failed" in messages
        assert entries[-1]["level"] == "ERROR"

        text = broker.get_logs_text(dep_id)
        assert "[SANDBOX] $ npm run build" in text

        replayed = []
        async for ev in broker.subscribe(dep_id, replay_logs=True, tail=50):
            replayed.append(ev["data"]["message"])
            if len(replayed) >= 4:
                break
        assert replayed == messages

    asyncio.run(_run())


def test_clone_auto_reaps_and_retries_on_sandbox_limit_429():
    from deployment import Deployment, DeploymentState
    from deployment_services import AgentCloudDeploymentServices
    from docker_tester_client import DockerTesterError

    calls = {"create": 0, "deleted": [], "reaped": 0}

    class FakeClient:
        base_url = "http://fake-dt:9999"

        def create_workspace(self, full_name, clone_url, ref, token):
            calls["create"] += 1
            if calls["create"] == 1:
                raise DockerTesterError("concurrent sandbox limit reached (8/8)", status_code=429)
            return {"sandbox_id": "sbx-fresh-1", "commit_sha": "abc1234"}

        def list_workspaces(self):
            return [{"sandbox_id": "sbx-orphan-1", "idle_seconds": 600}]

        def delete_workspace(self, sandbox_id):
            calls["deleted"].append(sandbox_id)
            return {"status": "deleted"}

        def reap_workspaces(self, idle_seconds=300):
            calls["reaped"] += 1
            return {"cleaned": ["sbx-orphan-2"], "active_sandboxes": 0}

    async def _tok(_inst_id: int) -> str:
        return "ghs_test"

    async def _run():
        dep = Deployment(
            id="dep-429-retry",
            repository={"full_name": "a34656/paypal", "clone_url": "https://github.com/a34656/paypal.git"},
            state=DeploymentState.CLONING,
            installation_id=1,
        )
        svc = AgentCloudDeploymentServices(FakeClient(), token_provider=_tok, require_llm=False)
        res = await svc.clone(dep)
        assert res["sandbox_id"] == "sbx-fresh-1"
        assert calls["create"] == 2
        assert "sbx-orphan-1" in calls["deleted"]
        assert calls["reaped"] == 1

    asyncio.run(_run())


def test_submit_secrets_emits_logs_and_transitions_from_awaiting_secrets(monkeypatch):
    import base64
    import deployment_routes
    from deployment import Deployment, DeploymentOrchestrator, DeploymentState
    from deployment_events import event_broker
    from deployment_routes import SecretsRequest
    from stores import InMemorySecretStore

    class MemStore:
        def __init__(self):
            self._d = {}

        def get(self, dep_id):
            return self._d.get(dep_id)

        def create(self, dep):
            self._d[dep.id] = dep
            return dep

        def update(self, dep_id, **data):
            d = self._d[dep_id]
            for k, v in data.items():
                setattr(d, k, v)
            return d

        def transition(self, dep_id, target, *, error=None, **data):
            d = self._d[dep_id]
            d.state = target
            for k, v in data.items():
                setattr(d, k, v)
            return d

    class DummyQueue:
        def enqueue_run(self, dep_id):
            pass

    async def _noop_bg(*_args, **_kwargs):
        return None

    async def _run():
        dep_id = "dep-secrets-log-1"
        event_broker.clear_logs(dep_id)
        store = MemStore()
        sec = InMemorySecretStore(encryption_key=base64.urlsafe_b64encode(b"a" * 32).decode())
        dep = Deployment(
            id=dep_id,
            repository={"full_name": "a34656/paypal", "clone_url": "https://github.com/a34656/paypal.git"},
            state=DeploymentState.AWAITING_SECRETS,
            analysis={"environment": {"missing_secrets": ["STRIPE_KEY"]}},
        )
        store.create(dep)

        class DummyServices:
            pass

        orch = DeploymentOrchestrator(store=store, services=DummyServices(), secrets=sec)
        monkeypatch.setattr(deployment_routes, "_run_pipeline_background", _noop_bg)
        monkeypatch.setattr(deployment_routes.settings, "USE_CELERY", True)

        res = await deployment_routes.submit_secrets(
            body=SecretsRequest(values={"STRIPE_KEY": "sk_test_123456"}),
            deployment=dep,
            secrets=sec,
            orchestrator=orch,
            queue=DummyQueue(),
        )

        assert res["state"] == "CONFIGURATION_READY"
        assert res["missing"] == []
        assert "STRIPE_KEY" in res["keys"]

        logs_text = event_broker.get_logs_text(dep_id)
        assert "[SECRETS] Encrypted & saved 1 environment variable(s): STRIPE_KEY" in logs_text
        assert "[PIPELINE] All required secrets configured" in logs_text
        assert "sk_test_123456" not in logs_text

    asyncio.run(_run())


def test_default_dockerfile_handles_prisma_and_nextjs_production_start():
    from deployment_services import _build_default_dockerfile

    df = _build_default_dockerfile(
        {"framework": "nextjs", "port": 3000},
        is_node=True,
        start_command="next dev",
        port=3000,
        extra_env={"NEXT_PUBLIC_PAYPAL_CLIENT_ID": "pub_client_123"},
        has_nextjs=True,
        build_env_keys=["DATABASE_URL", "SESSION_SECRET", "PAYPAL_CLIENT_SECRET"],
    )
    assert "FROM node:22-slim" in df
    assert 'ENV NEXT_PUBLIC_PAYPAL_CLIENT_ID="pub_client_123"' in df
    assert 'ENV DATABASE_URL=' not in df
    assert 'DATABASE_URL="postgresql://build:build@localhost:5432/build"' in df
    assert 'npm run build' in df
    assert '"npm run start"' in df
    assert '"next dev"' not in df


def test_remediation_orchestrator_preserves_patch_on_build_heal_with_remaining_secret_ast_issues():
    from agent.remediation_agent import RemediationOrchestrator, RemediationResult, RemediationStatus

    orch = RemediationOrchestrator("sbx-test", tools=object(), require_llm=False)

    attempts_seen = []

    class FakeAgent:
        def __init__(self, *args, **kwargs):
            pass

        def run(self, issues, analysis, attempt=1, test_failure_summary=None, previous_files_changed=None, **kwargs):
            attempts_seen.append(attempt)
            return RemediationResult(
                sandbox_id="sbx-test",
                status=RemediationStatus.RUNNING,
                attempt=attempt,
                issues_resolved=["DOCKER_BUILD_FAILED"],
                files_changed=["Dockerfile", "package.json"] if attempt == 1 else [],
                post_analysis={"readiness": {"blocking_count": 4, "issues": [{"id": "SECRET_MISSING_GEMINI_API_KEY"}]}},
            )

    import agent.remediation_agent as rem_mod
    orig_cls = rem_mod.RemediationAgent
    rem_mod.RemediationAgent = FakeAgent
    try:
        res = orch.remediate(
            issues=[{"id": "DOCKER_BUILD_FAILED", "resolution": {"agent_allowed": True}}],
            analysis={},
            test_failure_summary="PrismaConfigEnvError: DATABASE_URL",
        )
    finally:
        rem_mod.RemediationAgent = orig_cls

    assert attempts_seen == [1]
    assert res.status == RemediationStatus.COMPLETED
    assert res.files_changed == ["Dockerfile", "package.json"]


def test_sandbox_agent_blocked_from_deleting_lockfiles_or_writing_node_modules():
    from unittest.mock import MagicMock
    from agent.run_agent import RunAgent
    from agent.sandbox_tools import SandboxToolError, SandboxTools

    fake_http = MagicMock()
    tools = SandboxTools("sbx-guard", client=fake_http)

    for target in ("package-lock.json", "package.json", "yarn.lock", "pnpm-lock.yaml", "requirements.txt", "node_modules/pkg/index.js"):
        with pytest.raises(SandboxToolError):
            tools.delete_file(target)
        with pytest.raises(SandboxToolError):
            tools.write_file(target, "corrupt")

    # No DELETE or PUT HTTP calls should ever be sent to docker-tester
    fake_http.request.assert_not_called()

    # In inspection_only mode, RunAgent disables mutating and shell tools completely
    ro_tools = SandboxTools("sbx-guard", client=fake_http, read_only=True)
    agent = RunAgent("sbx-guard", tools=ro_tools, inspection_only=True)
    msg, ok = agent._dispatch("delete_file", {"path": "package-lock.json"})
    assert ok is False
    assert "inspection-only" in msg.lower()
    msg2, ok2 = agent._dispatch("write_file", {"path": "node_modules/x.js", "content": "x"})
    assert ok2 is False
    assert "inspection-only" in msg2.lower()


def test_dockerignore_merges_existing_and_handles_dist():
    from deployment_services import merge_dockerignore

    existing = "# custom keep\n*.tmp\nbuild_artifacts/\n"
    merged = merge_dockerignore(existing, dockerfile_content="FROM node:22-alpine\nCOPY . .\nRUN npm run build\n")
    assert "*.tmp" in merged
    assert "build_artifacts/" in merged
    for req in ("node_modules", ".next", ".git", ".env", "*.log", "dist", "__pycache__", ".venv"):
        assert req in merged

    # When Dockerfile explicitly copies prebuilt host dist/ with no internal build step, omit dist from .dockerignore
    host_dist_merged = merge_dockerignore("", dockerfile_content="FROM nginx:alpine\nCOPY ./dist /usr/share/nginx/html\n")
    assert "\ndist\n" not in host_dist_merged
    assert "node_modules" in host_dist_merged


def test_localhost_database_url_warning_masks_password_and_verify_skips_offline_install():
    from deployment import Deployment, DeploymentState
    from deployment_events import event_broker
    from deployment_services import AgentCloudDeploymentServices
    from secret_catalog import detect_localhost_url_issues

    raw_db = "postgres://postgres:super_secret_pw@localhost:5433/appdb"
    warnings = detect_localhost_url_issues({"DATABASE_URL": raw_db})
    assert len(warnings) == 1
    assert warnings[0]["id"] == "LOCALHOST_URL_DATABASE_URL"
    assert "localhost:5433" in warnings[0]["message"]
    assert "host.docker.internal" in warnings[0]["message"]
    assert "super_secret_pw" not in warnings[0]["message"]
    assert "super_secret_pw" not in warnings[0]["masked_url"]
    assert "***" in warnings[0]["masked_url"]

    # Verify inspection_only=True skips offline installs & leaves lockfile identical
    import httpx
    written_files = {}

    def fake_handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/diff"):
            return httpx.Response(200, json={"diff": "", "status": "", "files": []})
        if path.endswith("/analyze"):
            return httpx.Response(200, json={
                "application_type": "frontend",
                "components": [{"type": "frontend", "framework": "nextjs", "package_manager": "npm", "port": 3000}],
                "readiness": {"blocking_count": 0, "issues": []},
                "environment": {"required_variables": [{"key": "DATABASE_URL"}], "missing_secrets": []},
            })
        if path.endswith("/exec"):
            return httpx.Response(200, json={"exit_code": 0, "stdout": "package.json\npackage-lock.json\n", "stderr": "", "timed_out": False})
        if path.endswith("/files") and request.method == "GET":
            f = request.url.params.get("path")
            if f == "Dockerfile":
                return httpx.Response(404, json={"detail": "missing"})
            if f == ".dockerignore":
                return httpx.Response(200, json={"path": f, "content": "*.bak\n", "truncated": False})
            if f == "package.json":
                return httpx.Response(200, json={"path": f, "content": '{"dependencies":{"next":"16.0.0"},"scripts":{"start":"next start","build":"next build"}}', "truncated": False})
            if f == "package-lock.json":
                return httpx.Response(200, json={"path": f, "content": '{"lockfileVersion":3}', "truncated": False})
            return httpx.Response(404, json={"detail": "not found"})
        if path.endswith("/files") and request.method == "PUT":
            payload = __import__("json").loads(request.content.decode())
            written_files[payload["path"]] = payload["content"]
            return httpx.Response(200, json={"path": payload["path"], "bytes": len(payload["content"])})
        raise AssertionError(f"Unexpected call: {request.method} {path}")

    import agent.sandbox_tools as st_mod
    orig_client_cls = st_mod.httpx.Client

    class PatchedHttpxClient(orig_client_cls):
        def __init__(self, *args, **kwargs):
            kwargs["transport"] = httpx.MockTransport(fake_handler)
            super().__init__(*args, **kwargs)

    class FakeClient:
        base_url = "http://fake-dt:9999"

        def diff(self, sbx):
            return {"diff": "", "status": "", "files": []}

        def analyze(self, sbx):
            return {
                "application_type": "frontend",
                "components": [{"type": "frontend", "framework": "nextjs", "package_manager": "npm", "port": 3000}],
                "readiness": {"blocking_count": 0, "issues": []},
                "environment": {"required_variables": [{"key": "DATABASE_URL"}], "missing_secrets": []},
            }

    st_mod.httpx.Client = PatchedHttpxClient
    try:
        async def _run():
            dep = Deployment(
                id="dep-inspect-1",
                repository={"full_name": "a34656/paypal", "clone_url": "https://github.com/a34656/paypal.git"},
                state=DeploymentState.INSTALLING,
                sandbox_id="sbx-1",
                analysis={
                    "application_type": "frontend",
                    "components": [{"type": "frontend", "framework": "nextjs", "package_manager": "npm", "port": 3000}],
                },
            )
            event_broker.clear_logs("dep-inspect-1")
            svc = AgentCloudDeploymentServices(FakeClient(), require_llm=False)
            await svc.verify_in_sandbox(dep, {"DATABASE_URL": raw_db})
            logs_txt = event_broker.get_logs_text("dep-inspect-1")
            assert "Skipped (installed during build)" in logs_txt
            assert "super_secret_pw" not in logs_txt
            assert "*.bak" in written_files[".dockerignore"]
            assert "node_modules" in written_files[".dockerignore"]
            assert "package-lock.json" not in written_files

        asyncio.run(_run())
    finally:
        st_mod.httpx.Client = orig_client_cls
