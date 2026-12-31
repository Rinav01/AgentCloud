"""HTTP-level tests for the backend API with in-memory SQLite and a mocked docker-tester."""

from types import SimpleNamespace
from unittest.mock import MagicMock
from urllib.parse import parse_qs, urlparse

import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

import deployment_routes
import main
import repo_access
from config import settings
from db import Database
from dependencies import (
    get_deployment_store,
    get_docker_tester,
    get_remediation_store,
    get_secret_store,
    get_session_store,
)
from deployment import DeploymentState
from deployment_store_sql import PostgresDeploymentStore
from docker_tester_client import DockerTesterClient
from pipeline_queue import get_pipeline_queue
from rate_limit import RateLimiter, get_rate_limiter
from stores import SqlRemediationJobStore, SqlSecretStore, SqlSessionStore

S = DeploymentState
REPO = {
    "id": 101, "name": "demo", "full_name": "octo/demo", "private": True,
    "html_url": "https://github.com/octo/demo", "clone_url": "https://github.com/octo/demo.git", "default_branch": "main",
}


class FakeQueue:
    def __init__(self):
        self.runs = []

    def enqueue_run(self, deployment_id):
        self.runs.append(deployment_id)


@pytest.fixture
def api(monkeypatch):
    db = Database("sqlite://")
    db.create_all()
    ns = SimpleNamespace(
        db=db,
        store=PostgresDeploymentStore(db),
        sessions=SqlSessionStore(db),
        secrets=SqlSecretStore(db, Fernet.generate_key().decode()),
        jobs=SqlRemediationJobStore(db),
        queue=FakeQueue(),
        tester=MagicMock(spec=DockerTesterClient),
        limiter=RateLimiter(None),
    )
    ns.tester.base_url = "http://docker-tester:9999"
    overrides = {
        get_deployment_store: lambda: ns.store,
        get_session_store: lambda: ns.sessions,
        get_secret_store: lambda: ns.secrets,
        get_remediation_store: lambda: ns.jobs,
        get_pipeline_queue: lambda: ns.queue,
        get_docker_tester: lambda: ns.tester,
        get_rate_limiter: lambda: ns.limiter,
    }
    main.app.dependency_overrides.update(overrides)

    async def fake_repo(installation_id, repository_id):
        return REPO if repository_id == REPO["id"] else None

    async def may_read(*args):
        return True

    monkeypatch.setattr(deployment_routes, "get_installation_repository", fake_repo)
    monkeypatch.setattr(repo_access, "can_read", may_read)  # the check itself: test_repo_access.py
    monkeypatch.setattr(main, "get_database", lambda: db)
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    monkeypatch.setattr(settings, "GITHUB_CLIENT_ID", None)
    monkeypatch.setattr(settings, "GITHUB_CLIENT_SECRET", None)
    ns.client = TestClient(main.app, raise_server_exceptions=False)
    yield ns
    main.app.dependency_overrides.clear()


def login(ns, installation_id=7, user_id=1001):
    code, _ = ns.sessions.create(installation_id, user_id, f"user{user_id}")
    token, _ = ns.sessions.redeem_login_code(code)
    return {"Authorization": f"Bearer {token}"}


def make_deployment(ns, headers):
    resp = ns.client.post("/deployments", json={"repository_id": REPO["id"]}, headers=headers)
    assert resp.status_code == 202, resp.text
    return resp.json()["id"]


def advance(ns, deployment_id, *states, **data):
    for state in states:
        ns.store.transition(deployment_id, state, **data)


# -- auth ---------------------------------------------------------------------------

def test_health_endpoints(api):
    assert api.client.get("/healthz").json() == {"status": "ok"}
    assert api.client.get("/").status_code == 200


@pytest.mark.parametrize("method,path", [
    ("get", "/deployments"),
    ("post", "/deployments"),
    ("get", "/deployments/x"),
    ("get", "/remediate/x/status"),
    ("get", "/sandboxes/x"),
    ("get", "/github/repositories"),
])
def test_routes_require_bearer_session(api, method, path):
    assert getattr(api.client, method)(path).status_code == 401


def test_session_id_query_parameter_is_not_accepted(api):
    headers = login(api)
    token = headers["Authorization"].split()[1]
    assert api.client.get(f"/github/repositories?session_id={token}").status_code == 401


def test_logout_revokes_session(api):
    headers = login(api)
    assert api.client.get("/auth/me", headers=headers).status_code == 200
    assert api.client.post("/auth/logout", headers=headers).status_code == 204
    assert api.client.get("/auth/me", headers=headers).status_code == 401


# -- deployments ----------------------------------------------------------------------

def test_create_deployment_enqueues_pipeline_without_token(api):
    headers = login(api)
    resp = api.client.post("/deployments", json={"repository_id": REPO["id"]}, headers=headers)
    assert resp.status_code == 202
    body = resp.json()
    assert body["state"] == S.REPOSITORIES_UPLOADED
    assert api.queue.runs == [body["id"]]
    assert api.client.get("/deployments", headers=headers).json()["deployments"][0]["id"] == body["id"]


def test_unknown_repository_is_404(api):
    resp = api.client.post("/deployments", json={"repository_id": 999}, headers=login(api))
    assert resp.status_code == 404


def test_other_users_cannot_see_or_act_on_deployment(api):
    owner, intruder = login(api, user_id=1), login(api, user_id=2)
    deployment_id = make_deployment(api, owner)
    for method, path in [
        ("get", f"/deployments/{deployment_id}"),
        ("post", f"/deployments/{deployment_id}/approve"),
        ("post", f"/deployments/{deployment_id}/secrets"),
        ("delete", f"/deployments/{deployment_id}"),
        ("get", f"/remediate/{deployment_id}/status"),
        ("get", f"/sandboxes/{deployment_id}"),
    ]:
        kwargs = {"json": {"values": {"A": "b"}}} if path.endswith("secrets") else {}
        assert getattr(api.client, method)(path, headers=intruder, **kwargs).status_code == 404, path
    assert api.client.get("/deployments", headers=intruder).json()["deployments"] == []


def test_approve_and_reject_require_awaiting_approval(api):
    headers = login(api)
    deployment_id = make_deployment(api, headers)
    assert api.client.post(f"/deployments/{deployment_id}/approve", headers=headers).status_code == 409

    advance(api, deployment_id, S.CLONING, S.SCANNING, S.CONFIGURATION_READY, S.REMEDIATING, S.AWAITING_APPROVAL)
    resp = api.client.post(f"/deployments/{deployment_id}/approve", headers=headers)
    assert resp.status_code == 200
    assert resp.json()["state"] == S.CONFIGURATION_READY
    assert resp.json()["remediation_status"] == "approved"
    assert api.queue.runs[-1] == deployment_id


def test_reject_goes_to_error_and_destroys_workspace(api):
    headers = login(api)
    deployment_id = make_deployment(api, headers)
    advance(api, deployment_id, S.CLONING)
    advance(api, deployment_id, S.SCANNING, sandbox_id="sbx-7")
    advance(api, deployment_id, S.CONFIGURATION_READY, S.REMEDIATING, S.AWAITING_APPROVAL)
    resp = api.client.post(f"/deployments/{deployment_id}/reject", headers=headers)
    assert resp.json()["state"] == S.ERROR
    api.tester.delete_workspace.assert_called_once_with("sbx-7")


def test_secrets_are_stored_encrypted_and_never_returned(api):
    headers = login(api)
    deployment_id = make_deployment(api, headers)
    advance(api, deployment_id, S.CLONING, S.SCANNING)
    advance(api, deployment_id, S.CONFIGURATION_READY, analysis={"environment": {"missing_secrets": ["API_KEY", "DB_PASS"]}})
    advance(api, deployment_id, S.AWAITING_SECRETS)

    resp = api.client.post(f"/deployments/{deployment_id}/secrets", headers=headers, json={"values": {"API_KEY": "top-secret"}})
    assert resp.status_code == 200
    assert resp.json() == {"keys": ["API_KEY"], "missing": ["DB_PASS"], "state": S.AWAITING_SECRETS}
    assert api.queue.runs == [deployment_id]  # only the initial run

    resp = api.client.post(f"/deployments/{deployment_id}/secrets", headers=headers, json={"values": {"DB_PASS": "pw"}})
    assert resp.json()["state"] == S.CONFIGURATION_READY
    assert api.queue.runs[-1] == deployment_id

    everything = api.client.get(f"/deployments/{deployment_id}", headers=headers).text
    everything += api.client.get(f"/deployments/{deployment_id}/secrets", headers=headers).text
    assert "top-secret" not in everything
    assert api.secrets.get_all(deployment_id)["API_KEY"] == "top-secret"


def test_invalid_secret_name_is_rejected(api):
    headers = login(api)
    deployment_id = make_deployment(api, headers)
    resp = api.client.post(f"/deployments/{deployment_id}/secrets", headers=headers, json={"values": {"bad name": "x"}})
    assert resp.status_code == 400


def test_rate_limit_on_deployments(api, monkeypatch):
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(settings, "RATE_LIMIT_DEPLOYMENTS_PER_HOUR", 1)
    monkeypatch.setattr(settings, "MAX_ACTIVE_PIPELINES_PER_USER", 10)
    headers = login(api)
    make_deployment(api, headers)
    resp = api.client.post("/deployments", json={"repository_id": REPO["id"]}, headers=headers)
    assert resp.status_code == 429
    assert "Retry-After" in resp.headers
    assert "Rate limit" in resp.json()["detail"]


def test_per_user_concurrent_pipeline_cap(api, monkeypatch):
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(settings, "MAX_ACTIVE_PIPELINES_PER_USER", 1)
    headers = login(api)
    make_deployment(api, headers)
    resp = api.client.post("/deployments", json={"repository_id": REPO["id"]}, headers=headers)
    assert resp.status_code == 429
    assert "in progress" in resp.json()["detail"]


def test_rate_limit_disabled_in_development_mode(api, monkeypatch):
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", False)
    monkeypatch.setattr(settings, "RATE_LIMIT_DEPLOYMENTS_PER_HOUR", 1)
    monkeypatch.setattr(settings, "MAX_ACTIVE_PIPELINES_PER_USER", 1)
    headers = login(api)
    make_deployment(api, headers)
    second = api.client.post("/deployments", json={"repository_id": REPO["id"]}, headers=headers)
    assert second.status_code == 202


def test_auth_ip_rate_limit_only_active_in_production(api, monkeypatch):
    monkeypatch.setattr(settings, "RATE_LIMIT_AUTH_PER_MINUTE", 1)

    # Development mode: unthrottled
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", False)
    assert api.client.post("/auth/session", json={"login_code": "bad-1"}).status_code == 401
    assert api.client.post("/auth/session", json={"login_code": "bad-2"}).status_code == 401

    # Production mode: enforced with Retry-After header
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    assert api.client.post("/auth/session", json={"login_code": "bad-3"}).status_code == 401
    blocked = api.client.post("/auth/session", json={"login_code": "bad-4"})
    assert blocked.status_code == 429
    assert blocked.headers.get("Retry-After") == "60"


def test_stop_and_delete_running_deployment(api):
    headers = login(api)
    deployment_id = make_deployment(api, headers)
    advance(api, deployment_id, S.CLONING, S.SCANNING, S.CONFIGURATION_READY, S.BUILDING, S.TESTING, S.PASSED, S.DEPLOYING, S.RUNNING)
    api.tester.stop_app.return_value = {"status": "stopped"}
    assert api.client.post(f"/deployments/{deployment_id}/stop", headers=headers).json()["state"] == S.STOPPED

    assert api.client.delete(f"/deployments/{deployment_id}", headers=headers).status_code == 204
    api.tester.remove_app.assert_called_once()
    assert api.client.get(f"/deployments/{deployment_id}", headers=headers).status_code == 404


def test_redeploy_resets_and_enqueues(api):
    headers = login(api)
    deployment_id = make_deployment(api, headers)
    advance(api, deployment_id, S.ERROR)
    resp = api.client.post(f"/deployments/{deployment_id}/redeploy", headers=headers)
    assert resp.status_code == 202
    assert resp.json()["state"] == S.REPOSITORIES_UPLOADED
    assert api.queue.runs.count(deployment_id) == 2


def test_open_pr_disabled_by_default(api, monkeypatch):
    monkeypatch.setattr(settings, "ENABLE_OPEN_PR", False)
    write_call = MagicMock(side_effect=AssertionError("GitHub write attempted with ENABLE_OPEN_PR=false"))
    monkeypatch.setattr(deployment_routes, "open_pull_request", write_call)
    headers = login(api)
    deployment_id = make_deployment(api, headers)
    assert api.client.post(f"/deployments/{deployment_id}/open-pr", headers=headers).status_code == 404
    assert api.client.post(f"/deployments/{deployment_id}/fix-lockfile-pr", headers=headers).status_code == 404
    write_call.assert_not_called()


# -- remediation & sandbox proxy ----------------------------------------------------

def test_remediation_changes_manifest(api):
    headers = login(api)
    deployment_id = make_deployment(api, headers)
    diff = (
        "diff --git a/Dockerfile b/Dockerfile\nnew file mode 100644\n--- /dev/null\n+++ b/Dockerfile\n+FROM python:3.11-slim\n+CMD [\"uvicorn\"]\n"
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n-print(1)\n+print(2)\n"
    )
    api.jobs.save(deployment_id, "sbx-1", "completed", {"files_changed": ["Dockerfile", "app.py"], "git_diff": diff, "user_actions": []})

    body = api.client.get(f"/remediate/{deployment_id}/changes", headers=headers).json()
    by_path = {c["file_path"]: c for c in body["changes"]}
    assert by_path["Dockerfile"]["change_type"] == "added"
    assert by_path["Dockerfile"]["insertions"] == 2
    assert by_path["app.py"]["change_type"] == "modified"
    assert body["summary"]["files_added"] == 1 and body["summary"]["files_modified"] == 1

    status = api.client.get(f"/remediate/{deployment_id}/status", headers=headers).json()
    assert status["status"] == "completed" and status["result_available"]


def test_sandbox_routes_proxy_by_deployment(api):
    headers = login(api)
    deployment_id = make_deployment(api, headers)
    assert api.client.get(f"/sandboxes/{deployment_id}", headers=headers).status_code == 404  # no sandbox yet

    advance(api, deployment_id, S.CLONING)
    advance(api, deployment_id, S.SCANNING, sandbox_id="sbx-42")
    api.tester.sandbox_get.return_value = {"sandbox_id": "sbx-42", "state": "RUNNING"}
    resp = api.client.get(f"/sandboxes/{deployment_id}/logs?limit=5", headers=headers)
    assert resp.status_code == 200
    api.tester.sandbox_get.assert_called_with("sbx-42", "/logs", {"limit": 5, "offset": 0})


# -- GitHub connection ----------------------------------------------------------------

def _redirect_params(resp):
    return parse_qs(urlparse(resp.headers["location"]).query)


def test_dev_setup_issues_login_code_exchanged_for_bearer(api, monkeypatch):
    # Without OAuth configured, /github/setup refuses raw installation_id query strings.
    resp = api.client.get("/github/setup?installation_id=55&setup_action=install", follow_redirects=False)
    params = _redirect_params(resp)
    assert params["github_connected"] == ["false"]
    assert params["reason"] == ["oauth_not_configured"]

    # Login codes minted by the session store exchange once for a bearer token.
    login_code, _ = api.sessions.create(55)
    session = api.client.post("/auth/session", json={"login_code": login_code}).json()
    me = api.client.get("/auth/me", headers={"Authorization": f"Bearer {session['session_token']}"}).json()
    assert me["installation_id"] == 55 and me["verified_user"] is False
    # Login codes are single use.
    assert api.client.post("/auth/session", json={"login_code": login_code}).status_code == 401


def test_production_requires_oauth(api, monkeypatch):
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    resp = api.client.get("/github/setup?installation_id=55", follow_redirects=False)
    assert _redirect_params(resp)["github_connected"] == ["false"]


@pytest.fixture
def oauth(api, monkeypatch):
    import github_auth

    monkeypatch.setattr(settings, "GITHUB_CLIENT_ID", "cid")
    monkeypatch.setattr(settings, "GITHUB_CLIENT_SECRET", "csecret")

    async def exchange(code):
        assert code == "good-code"
        return "ghu_usertoken"

    async def user(token):
        return {"id": 1001, "login": "octo"}

    async def installs(token):
        return [{"id": 55, "account": {"id": 1001, "login": "octo", "type": "User"}}]

    async def verified_email(token):
        return None

    async def ok_token(installation_id):
        return {"token": "ghs_x"}

    monkeypatch.setattr(main, "exchange_oauth_code", exchange)
    monkeypatch.setattr(main, "get_authenticated_user", user)
    monkeypatch.setattr(github_auth, "get_authenticated_user_installations", installs)
    monkeypatch.setattr(github_auth, "get_verified_primary_email", verified_email)
    monkeypatch.setattr(main, "get_installation_token", ok_token)
    return api


def test_oauth_setup_rejects_state_mismatch(oauth):
    oauth.client.cookies.set(main.STATE_COOKIE, "expected")
    resp = oauth.client.get("/github/callback?installation_id=55&code=good-code&state=forged", follow_redirects=False)
    assert _redirect_params(resp) == {"github_connected": ["false"], "reason": ["state_mismatch"]}


def test_oauth_setup_rejects_foreign_installation(oauth):
    from github_linking import create_oauth_state

    s1 = create_oauth_state(oauth.db)
    oauth.client.cookies.set(main.STATE_COOKIE, s1)
    resp = oauth.client.get(f"/github/callback?installation_id=999&code=good-code&state={s1}", follow_redirects=False)
    assert _redirect_params(resp)["reason"] == ["installation_not_accessible"]


def test_oauth_setup_creates_user_scoped_session(oauth):
    from github_linking import create_oauth_state

    install = oauth.client.get("/github/install", follow_redirects=False) if settings.GITHUB_APP_INSTALL_URL else None
    s1 = create_oauth_state(oauth.db)
    oauth.client.cookies.set(main.STATE_COOKIE, s1)
    resp = oauth.client.get(f"/github/callback?installation_id=55&code=good-code&state={s1}", follow_redirects=False)
    params = _redirect_params(resp)
    assert params["github_connected"] == ["true"]
    token = oauth.client.post("/auth/session", json={"login_code": params["login_code"][0]}).json()["session_token"]
    me = oauth.client.get("/auth/me", headers={"Authorization": f"Bearer {token}"}).json()
    assert me == {**me, "github_login": "octo", "installation_id": 55, "verified_user": True}
    assert install is None or install.status_code == 302


def test_unexpected_errors_return_generic_message(api, monkeypatch):
    def boom(owner_key):
        raise RuntimeError("database password is hunter2")

    monkeypatch.setattr(api.store, "list_for_owner", boom)
    resp = api.client.get("/deployments", headers=login(api))
    assert resp.status_code == 500
    assert "hunter2" not in resp.text
    assert resp.json()["detail"] == "Internal server error"


@pytest.mark.parametrize("method,path", [
    ("get", "/observability/server"),
    ("get", "/observability/components/backend/processes"),
    ("get", "/deployments/x/status"),
    ("get", "/deployments/x/stream"),
    ("post", "/deployments/x/cancel"),
    ("post", "/deployments/x/approve"),
    ("post", "/deployments/orchestrate"),
    ("get", "/sandboxes/x/metrics"),
    ("get", "/sandboxes/ctr-abc/logs"),
    ("get", "/api/repositories"),
    ("get", "/api/projects/00000000-0000-0000-0000-000000000001"),
])
def test_protected_routes_reject_unauthenticated_callers(api, method, path):
    kwargs = {"json": {"repository": {"name": "r"}, "access_token": "t"}} if path.endswith("/orchestrate") else {}
    assert getattr(api.client, method)(path, **kwargs).status_code == 401


def test_password_reset_token_rejected_for_api_auth(api):
    from core.security import create_access_token

    reset_jwt = create_access_token(
        subject="00000000-0000-0000-0000-000000000001",
        extra_claims={"purpose": "password_reset"},
    )
    headers = {"Authorization": f"Bearer {reset_jwt}"}
    assert api.client.get("/api/auth/me", headers=headers).status_code == 401
    assert api.client.get("/deployments", headers=headers).status_code == 401


def test_observability_routes_require_admin_role(api):
    user_headers = login(api, user_id=2001)
    assert api.client.get("/observability/server", headers=user_headers).status_code == 403
    assert api.client.get("/observability/components/backend/processes", headers=user_headers).status_code == 403

    # Grant admin role on session and mock docker-tester responses
    code, rec = api.sessions.create(7, 2002, "admin")
    admin_token, session_rec = api.sessions.redeem_login_code(code)
    session_rec.role = "admin"
    api.sessions.get = lambda t: session_rec if t == admin_token else None
    admin_headers = {"Authorization": f"Bearer {admin_token}"}
    api.tester.server_metrics.return_value = {"host": {"cpu_percent": 5.0}, "components": []}
    api.tester.component_processes.return_value = {"processes": []}

    assert api.client.get("/observability/server", headers=admin_headers).status_code == 200
    assert api.client.get("/observability/components/backend/processes", headers=admin_headers).status_code == 200


def test_production_secrets_validation_fails_without_keys(monkeypatch):
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(settings, "JWT_SECRET_KEY", "")
    monkeypatch.setattr(settings, "SECRETS_ENCRYPTION_KEY", "")
    with pytest.raises(RuntimeError, match="Missing required production secrets"):
        settings.validate_production_secrets()


# -- approval fingerprints (approve exactly what was reviewed) ------------------------

FIX_DIFF = "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n-print(1)\n+print(2)\n"


def _awaiting_repair_approval(api, headers, diff=FIX_DIFF):
    deployment_id = make_deployment(api, headers)
    api.jobs.save(deployment_id, "sbx-1", "completed", {"files_changed": ["app.py"], "git_diff": diff, "user_actions": []})
    advance(api, deployment_id, S.CLONING, S.SCANNING, S.CONFIGURATION_READY, S.REMEDIATING, S.AWAITING_APPROVAL)
    return deployment_id


def test_changes_manifest_carries_fingerprint_of_the_diff(api):
    import hashlib

    headers = login(api)
    deployment_id = _awaiting_repair_approval(api, headers)
    body = api.client.get(f"/remediate/{deployment_id}/changes", headers=headers).json()
    assert body["fingerprint"] == "sha256:" + hashlib.sha256(FIX_DIFF.encode()).hexdigest()


def test_approve_with_matching_repairs_fingerprint(api):
    headers = login(api)
    deployment_id = _awaiting_repair_approval(api, headers)
    fp = api.client.get(f"/remediate/{deployment_id}/changes", headers=headers).json()["fingerprint"]

    resp = api.client.post(
        f"/deployments/{deployment_id}/approve",
        headers=headers,
        json={"approver": "Web User", "repairs_fingerprint": fp},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["state"] == S.CONFIGURATION_READY


def test_approve_refused_when_repairs_changed_after_review(api):
    headers = login(api)
    deployment_id = _awaiting_repair_approval(api, headers)
    reviewed = api.client.get(f"/remediate/{deployment_id}/changes", headers=headers).json()["fingerprint"]

    # The agent produces a different diff after the user looked.
    api.jobs.save(deployment_id, "sbx-1", "completed", {
        "files_changed": ["app.py"], "git_diff": FIX_DIFF.replace("print(2)", "print(3)"), "user_actions": [],
    })

    resp = api.client.post(
        f"/deployments/{deployment_id}/approve",
        headers=headers,
        json={"approver": "Web User", "repairs_fingerprint": reviewed},
    )
    assert resp.status_code == 409
    assert "changed after you reviewed" in resp.json()["detail"]
    assert api.store.get(deployment_id).state == S.AWAITING_APPROVAL
    assert deployment_id not in api.queue.runs[1:]


def test_approve_without_fingerprint_is_accepted_but_logged(api, caplog):
    headers = login(api)
    deployment_id = _awaiting_repair_approval(api, headers)

    with caplog.at_level("WARNING", logger="agentcloud.backend.deployment_routes"):
        resp = api.client.post(f"/deployments/{deployment_id}/approve", headers=headers, json={"approver": "script"})

    assert resp.status_code == 200
    assert any("approval.unbound kind=repairs" in r.getMessage() and deployment_id in r.getMessage() for r in caplog.records)


def test_enforcement_refuses_approval_without_fingerprint(api, monkeypatch):
    monkeypatch.setattr(settings, "APPROVAL_PROOF_ENFORCED", True)
    headers = login(api)
    deployment_id = _awaiting_repair_approval(api, headers)

    resp = api.client.post(f"/deployments/{deployment_id}/approve", headers=headers, json={"approver": "script"})
    assert resp.status_code == 409
    assert "isn't tied to what you reviewed" in resp.json()["detail"]
    assert api.store.get(deployment_id).state == S.AWAITING_APPROVAL

    fp = api.client.get(f"/remediate/{deployment_id}/changes", headers=headers).json()["fingerprint"]
    resp = api.client.post(
        f"/deployments/{deployment_id}/approve",
        headers=headers,
        json={"approver": "Web User", "repairs_fingerprint": fp},
    )
    assert resp.status_code == 200


def test_enforcement_is_off_by_default():
    assert settings.APPROVAL_PROOF_ENFORCED is False
