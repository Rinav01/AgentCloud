"""Tests for Skip Database (db_mode='none') and GitHub Repo URL normalization / public clone fixes."""

from __future__ import annotations

import uuid
from unittest.mock import patch

from fastapi.testclient import TestClient


def test_normalize_github_repo_dict_handles_all_common_formats():
    from deployment_routes import _normalize_github_repo_dict

    repo1, br1 = _normalize_github_repo_dict({"full_name": "https://github.com/org/my-app/"})
    assert repo1["full_name"] == "org/my-app"
    assert repo1["clone_url"] == "https://github.com/org/my-app.git"
    assert repo1["name"] == "my-app"
    assert br1 is None

    repo2, br2 = _normalize_github_repo_dict({"full_name": "https://github.com/org/my-app/tree/develop"})
    assert repo2["full_name"] == "org/my-app"
    assert repo2["clone_url"] == "https://github.com/org/my-app.git"
    assert br2 == "develop"

    repo3, br3 = _normalize_github_repo_dict({"full_name": "git@github.com:org/ssh-app.git"})
    assert repo3["full_name"] == "org/ssh-app"
    assert repo3["clone_url"] == "https://github.com/org/ssh-app.git"
    assert br3 is None

    repo4, _ = _normalize_github_repo_dict({"full_name": "https://www.github.com/org/web-app?tab=readme-ov-file#top"})
    assert repo4["full_name"] == "org/web-app"
    assert repo4["clone_url"] == "https://github.com/org/web-app.git"


def test_reconcile_analysis_with_secrets_db_mode_none_clears_database_blockers():
    from deployment_services import reconcile_analysis_with_secrets

    analysis = {
        "database": {"detected": True, "engine": "postgres"},
        "environment": {
            "required_variables": [{"key": "DATABASE_URL", "provided": False}],
            "missing_secrets": ["DATABASE_URL"],
        },
        "readiness": {
            "deployment_ready": False,
            "blocking_count": 2,
            "warning_count": 0,
            "issues": [
                {"id": "DATABASE_URL_MISSING", "deployment_blocking": True, "severity": "error"},
                {"id": "SECRET_MISSING_DATABASE_URL", "deployment_blocking": True, "severity": "error"},
                {"id": "LOCALHOST_URL_DATABASE_URL", "deployment_blocking": False, "severity": "warning"},
            ],
        },
    }

    reconciled = reconcile_analysis_with_secrets(analysis, provided_keys=[], db_mode="none")
    assert reconciled["database"]["detected"] is False
    assert reconciled["database"]["skipped"] is True
    assert reconciled["environment"]["missing_secrets"] == []
    assert reconciled["readiness"]["blocking_count"] == 0
    assert reconciled["readiness"]["deployment_ready"] is True


def test_configure_database_mode_none_resumes_awaiting_secrets():
    from dependencies import get_deployment_store, get_orchestrator, get_secret_store, get_session_store
    from deployment import DeploymentOrchestrator, DeploymentState, DeploymentStore
    from main import app
    from pipeline_queue import get_pipeline_queue
    from stores import InMemorySecretStore, SessionRecord

    owner_key = f"user:{uuid.uuid4()}"
    session = SessionRecord(
        id="sess-skip-db",
        installation_id=0,
        github_login="dev",
        owner_key_override=owner_key,
        role="user",
    )

    class _FakeSessionStore:
        def get(self, _token: str):
            return session

    store = DeploymentStore()
    secrets = InMemorySecretStore()
    dep = store.create(repository={"name": "stateless-app", "full_name": "org/stateless-app"}, owner_key=owner_key)
    dep = store.update(
        dep.id,
        state=DeploymentState.AWAITING_SECRETS,
        analysis={
            "database": {"detected": True},
            "environment": {"missing_secrets": ["DATABASE_URL"]},
            "readiness": {
                "blocking_count": 1,
                "issues": [{"id": "DATABASE_URL_MISSING", "deployment_blocking": True, "severity": "error"}],
            },
        },
    )

    class _NoopServices:
        pass

    orch = DeploymentOrchestrator(store=store, secrets=secrets, services=_NoopServices())  # type: ignore[arg-type]

    class _NoopQueue:
        def __init__(self) -> None:
            self.enqueued: list[str] = []

        def enqueue_run(self, dep_id: str) -> None:
            self.enqueued.append(dep_id)

    q = _NoopQueue()

    app.dependency_overrides[get_session_store] = lambda: _FakeSessionStore()
    app.dependency_overrides[get_deployment_store] = lambda: store
    app.dependency_overrides[get_secret_store] = lambda: secrets
    app.dependency_overrides[get_orchestrator] = lambda: orch
    app.dependency_overrides[get_pipeline_queue] = lambda: q
    try:
        client = TestClient(app)
        resp = client.post(
            f"/deployments/{dep.id}/database",
            headers={"Authorization": "Bearer dummy"},
            json={"mode": "none"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["db_mode"] == "none"
        assert body["state"] == DeploymentState.CONFIGURATION_READY.value
        assert body["blocking_count"] == 0
        assert dep.id in q.enqueued
    finally:
        for k in (get_session_store, get_deployment_store, get_secret_store, get_orchestrator, get_pipeline_queue):
            app.dependency_overrides.pop(k, None)
