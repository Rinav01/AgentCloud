"""Regressions found by the 2026-12-27 full review: broken features and access-control gaps."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

import dependencies
import main
import session_auth
import tasks
from config import settings
from db import Database
from dependencies import get_deployment_store, get_session_store
from deployment import DeploymentState, DeploymentStore
from deployment_store_sql import PostgresDeploymentStore
from stores import SqlSessionStore

try:
    from apps.backend.core.dependencies import get_current_user
    from apps.backend.db.session import get_db
    from apps.backend.models.github_connection import GitHubConnection
    from apps.backend.models.observability import AlertEvent, MetricSample
    from apps.backend.models.user import User
except ImportError:
    from core.dependencies import get_current_user
    from db.session import get_db
    from models.github_connection import GitHubConnection
    from models.observability import AlertEvent, MetricSample
    from models.user import User

from services import alerting

S = DeploymentState
REPO = {"id": 1, "name": "demo", "full_name": "o/demo", "clone_url": "https://github.com/o/demo.git"}


@pytest.fixture
def env(monkeypatch):
    db = Database("sqlite://")
    db.create_all()
    sessions, store = SqlSessionStore(db), PostgresDeploymentStore(db)
    main.app.dependency_overrides[get_session_store] = lambda: sessions
    main.app.dependency_overrides[get_deployment_store] = lambda: store
    monkeypatch.setattr(session_auth, "get_database", lambda: db)

    def user(name, **fields):
        uid = uuid.uuid4()
        with db.session() as s:
            s.add(User(id=uid, email=f"{name}@example.com", username=name, is_active=True, **fields))
            s.commit()
        owner = f"user:{uid}"
        role = "admin" if fields.get("is_superuser") else "user"
        token, record = sessions.create_direct(owner_key=owner, role=role)
        return SimpleNamespace(id=uid, owner=owner, token=token, record=record, headers={"Authorization": f"Bearer {token}"})

    yield SimpleNamespace(client=TestClient(main.app), db=db, sessions=sessions, store=store, user=user)
    main.app.dependency_overrides.clear()


# -- security -----------------------------------------------------------------------


def test_changing_email_clears_verification(env):
    account = User(
        id=uuid.uuid4(), email="mine@example.com", username="mallory", is_active=True, is_superuser=False,
        email_verified=True, created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc),
    )

    class FakeDb:
        def add(self, _): ...
        async def commit(self): ...
        async def refresh(self, _): ...
        async def execute(self, _):
            return SimpleNamespace(scalar_one_or_none=lambda: None)

    main.app.dependency_overrides[get_current_user] = lambda: account
    main.app.dependency_overrides[get_db] = lambda: FakeDb()
    resp = env.client.patch("/api/users/me", json={"email": "victim@example.com"})

    assert resp.status_code == 200, resp.text
    assert account.email == "victim@example.com"
    assert account.email_verified is False


@pytest.mark.parametrize("method,path", [
    ("get", "/memory/items"),
    ("get", "/memory/metrics"),
    ("post", "/memory/demo/run"),
    ("post", "/memory/demo/reset"),
])
def test_shared_memory_is_admin_only(env, method, path):
    assert getattr(env.client, method)(path, headers=env.user("alice").headers).status_code == 403


def test_owner_cannot_change_suspension(env):
    alice = env.user("alice")
    dep = env.store.create(REPO, owner_key=alice.owner)
    resp = env.client.post(f"/deployments/{dep.id}/suspend", json={"suspended": False}, headers=alice.headers)
    assert resp.status_code == 403


@pytest.mark.parametrize("apps,pipelines,message", [(1, 10, "limit reached"), (10, 1, "in progress")])
def test_orchestrate_enforces_the_same_limits(env, monkeypatch, apps, pipelines, message):
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
    monkeypatch.setattr(settings, "MAX_APPS_PER_USER", apps)
    monkeypatch.setattr(settings, "MAX_ACTIVE_PIPELINES_PER_USER", pipelines)
    alice = env.user("alice")
    dep = env.store.create(REPO, owner_key=alice.owner)
    env.store.transition(dep.id, S.CLONING)

    resp = env.client.post("/deployments/orchestrate", json={"repository": REPO, "access_token": ""}, headers=alice.headers)
    assert resp.status_code == 429
    assert message in resp.json()["detail"]


# -- features that silently did nothing ----------------------------------------------


class _Tester:
    """Same shape as docker-tester's app metrics samples."""

    def __init__(self, **sample):
        self.sample = {"cpu": 1.0, "mem_mb": 100.0, "mem_limit_mb": 1024.0, "pids": 3, **sample}

    def app_metrics_history(self, target_id, repo_name=None, limit=50):
        assert limit >= 50, "a small limit truncates the history users see"
        return [self.sample]


def _sweep(sample):
    db = Database("sqlite://")
    db.create_all()
    store = DeploymentStore()
    dep = store.create(REPO, owner_key="u")
    dep.state = S.LIVE
    alerting._last_alert_at.clear()
    with db.session() as s:
        s.add(MetricSample(target_id="old", recorded_at=datetime.now(timezone.utc) - timedelta(days=30)))
        s.commit()
    report = alerting.run_scheduled_alert_sweep(deployment_store=store, docker_tester=_Tester(**sample), database=db)
    alerting._last_alert_at.clear()
    with db.session() as s:
        return report, [a.resource for a in s.query(AlertEvent).all()], [m.target_id for m in s.query(MetricSample).all()]


def test_alert_sweep_reads_real_samples_and_purges_old_ones(monkeypatch):
    monkeypatch.setattr(settings, "ALERT_WEBHOOK_URL", "")
    monkeypatch.setattr(settings, "ALERT_EMAIL_TO", "")
    report, alerts, samples = _sweep({"cpu": 97.0, "mem_mb": 1000.0})
    assert report["errors"] == 0
    assert sorted(alerts) == ["cpu", "memory"]
    assert "old" not in samples

    # 600 MB is over the old hard-coded 512 MB limit but well within this app's real one.
    assert _sweep({"mem_mb": 600.0})[1] == []


def test_celery_alert_task_runs(monkeypatch):
    monkeypatch.setattr(tasks, "_acquire_redis_client", MagicMock(side_effect=ConnectionError))
    monkeypatch.setattr(alerting, "run_scheduled_alert_sweep", lambda: {"checked": 3})
    monkeypatch.setitem(__import__("sys").modules, "services.alerting", alerting)
    assert tasks.evaluate_runtime_alerts.run() == {"checked": 3}


def test_several_github_installations_use_the_newest_active_one(env):
    alice = env.user("alice")
    now = datetime.now(timezone.utc)
    with env.db.session() as s:
        for inst, age, active in ((11, 3, True), (22, 2, True), (33, 1, False)):
            s.add(GitHubConnection(
                id=uuid.uuid4(), user_id=alice.id, github_user_id=5, installation_id=inst, account_login=f"org{inst}",
                account_id=inst, account_type="Organization", is_active=active, created_at=now - timedelta(days=age),
            ))
        s.commit()
    session = session_auth._resolve_session_from_token(alice.token, env.sessions)
    assert session.installation_id == 22


# -- renaming ------------------------------------------------------------------------


def test_deployed_app_cannot_be_renamed(env):
    alice = env.user("alice")
    dep = env.store.create(REPO, owner_key=alice.owner)
    env.store.update(dep.id, url="https://demo.example.com")
    resp = env.client.patch(f"/deployments/{dep.id}/slug", json={"slug": "new-name-1"}, headers=alice.headers)
    assert resp.status_code == 409
    assert env.store.get(dep.id).slug == dep.slug


def test_reconciler_matches_containers_by_deployment_id(monkeypatch):
    store, client = DeploymentStore(), MagicMock()
    monkeypatch.setattr(dependencies, "get_deployment_store", lambda: store)
    monkeypatch.setattr(dependencies, "get_docker_tester", lambda: client)
    monkeypatch.setattr(dependencies, "get_session_store", lambda: MagicMock())
    renamed = store.create(REPO, owner_key="u")
    monorepo = store.create(REPO, owner_key="u")
    backend_only = store.create(REPO, owner_key="u")
    for dep in (renamed, monorepo, backend_only):
        dep.state = S.LIVE
    monorepo.deployment_result = {"backend_slug": "mono-api"}
    backend_only.deployment_result = {"backend_slug": "half-api"}
    client.list_apps.return_value = [
        {"slug": "old-name", "deployment_id": renamed.id, "status": "running"},
        {"slug": monorepo.slug, "deployment_id": monorepo.id, "status": "running"},
        {"slug": "mono-api", "deployment_id": monorepo.id, "status": "running"},
        {"slug": "half-api", "deployment_id": backend_only.id, "status": "running"},
        {"slug": "orphan", "deployment_id": "gone", "status": "running"},
    ]

    tasks.reconcile_apps.run()

    client.remove_app.assert_called_once_with("orphan")
    assert store.get(renamed.id).state == S.LIVE
    assert store.get(monorepo.id).state == S.LIVE
    # Its public container is missing even though the API container still runs.
    assert store.get(backend_only.id).state == S.STOPPED


def test_unreadable_secrets_are_listed_not_hidden(env):
    from cryptography.fernet import Fernet

    from dependencies import get_secret_store
    from stores import SqlSecretStore

    alice = env.user("alice")
    dep = env.store.create(REPO, owner_key=alice.owner)
    SqlSecretStore(env.db, Fernet.generate_key().decode()).set_many(dep.id, {"API_KEY": "old-key-value"})
    current = SqlSecretStore(env.db, Fernet.generate_key().decode())
    current.set_many(dep.id, {"MODEL": "readable-value"})
    main.app.dependency_overrides[get_secret_store] = lambda: current

    resp = env.client.get(f"/deployments/{dep.id}/secrets", headers=alice.headers)

    assert resp.status_code == 200, resp.text
    items = {item["key"]: item for item in resp.json()["items"]}
    assert items["API_KEY"]["unreadable"] is True
    assert items["MODEL"]["unreadable"] is False
    assert "old-key-value" not in resp.text and "readable-value" not in resp.text

    # Entering it again repairs it.
    current.set_many(dep.id, {"API_KEY": "new-value"})
    items = env.client.get(f"/deployments/{dep.id}/secrets", headers=alice.headers).json()["items"]
    assert not any(item["unreadable"] for item in items)
