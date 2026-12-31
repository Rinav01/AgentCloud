"""Downloading and deleting an account. A shared app must survive, and nothing may be left behind."""

import json
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

import dependencies
from core.security import hash_password
from db import Database
from db_models import DeploymentRow, NotificationRow, SessionRow
from deployment import DeploymentOrchestrator
from deployment_services import AgentCloudDeploymentServices
from deployment_store_sql import PostgresDeploymentStore
from docker_tester_client import DockerTesterError
from main import app
from models.github_connection import GitHubConnection
from models.observability import AlertEvent, MetricSample
from models.project import Project
from models.user import User
from notifications import create_notification
from services.alerting import _purge_old_records
from stores import SqlRemediationJobStore, SqlSecretStore, SqlSessionStore

PASSWORD = "correct horse"


class FakeDocker:
    """Stands in for docker-tester and remembers what was removed."""

    def __init__(self):
        self.removed, self.databases = [], []
        self.app_error = None
        self.app_answer = {"removed": True}
        self.database_answer = {"failed": []}

    def delete_workspace(self, sandbox_id):
        return {}

    def remove_app(self, slug):
        if self.app_error:
            raise self.app_error
        self.removed.append(slug)
        return self.app_answer

    def cleanup_database(self, deployment_id):
        self.databases.append(deployment_id)
        return self.database_answer


class World:
    def __init__(self, monkeypatch):
        self.db = Database("sqlite://")
        self.db.create_all()
        self.docker = FakeDocker()
        self.store = PostgresDeploymentStore(self.db)
        self.sessions = SqlSessionStore(self.db)
        self.secrets = SqlSecretStore(self.db, "k" * 32)
        monkeypatch.setattr(dependencies, "get_database", lambda: self.db)
        monkeypatch.setattr("services.alerting.get_database", lambda: self.db)
        monkeypatch.setattr(dependencies, "get_session_store", lambda: self.sessions)
        monkeypatch.setattr(
            dependencies,
            "build_orchestrator",
            lambda: DeploymentOrchestrator(
                self.store,
                AgentCloudDeploymentServices(self.docker),
                secrets=self.secrets,
                remediation_jobs=SqlRemediationJobStore(self.db),
            ),
        )

    def user(self, name, *, password=PASSWORD, admin=False):
        with self.db.session() as s:
            user = User(
                id=uuid.uuid4(), email=f"{name}@example.com", username=name, is_superuser=admin,
                hashed_password=hash_password(password) if password else None,
            )
            s.add(user)
            s.commit()
            return user

    def app(self, user, name, *, installation=None, state="RUNNING", repo_id=1):
        repository = {"name": name, "full_name": f"org/{name}", "id": repo_id}
        app = self.store.create(repository, owner_key=f"user:{user.id}", installation_id=installation)
        with self.db.session() as s:
            row = s.get(DeploymentRow, app.id)
            row.state = state
            s.commit()
        return app

    def connect(self, user, installation):
        with self.db.session() as s:
            s.add(GitHubConnection(
                id=uuid.uuid4(), user_id=user.id, github_user_id=int(user.id.int % 10**9), installation_id=installation,
                account_login="org", account_id=1, account_type="Organization", is_active=True,
                access_token="hidden-github-token",
            ))
            s.commit()

    def client(self, user):
        token, _ = self.sessions.create_direct(owner_key=f"user:{user.id}", role="user", github_login=user.username)
        client = TestClient(app, headers={"Authorization": f"Bearer {token}"})
        return client

    def exists(self, model, key):
        with self.db.session() as s:
            return s.get(model, key) is not None

    def count(self, model):
        with self.db.session() as s:
            return len(s.scalars(select(model)).all())


@pytest.fixture
def world(monkeypatch):
    import db.session as plain_session
    import apps.backend.db.session as full_session
    import core.dependencies as plain_deps
    import apps.backend.core.dependencies as full_deps
    from tests.test_platform_ux_phase import _SyncAsAsyncSession

    w = World(monkeypatch)

    async def get_test_db():
        with w.db.session() as s:
            yield _SyncAsAsyncSession(s)

    keys = {plain_session.get_db, full_session.get_db}
    session_keys = {plain_deps.get_session_store, full_deps.get_session_store}
    for key in keys:
        app.dependency_overrides[key] = get_test_db
    for key in session_keys:
        app.dependency_overrides[key] = lambda: w.sessions
    yield w
    for key in keys | session_keys:
        app.dependency_overrides.pop(key, None)


def _delete(client, **body):
    preview = client.get("/api/users/me/deletion-preview").json()
    body = {"password": PASSWORD, "app_ids": [a["id"] for a in preview["apps"]], **body}
    return client.post("/api/users/me/delete", json=body)


def test_deleting_removes_apps_databases_sessions_and_records(world):
    asha, ravi = world.user("asha"), world.user("ravi")
    mine, theirs = world.app(asha, "shop"), world.app(ravi, "blog", repo_id=2)
    world.secrets.set_many(mine.id, {"API_KEY": "s3cret"})
    create_notification(world.db, user_id=str(asha.id), title="hello")
    with world.db.session() as s:
        s.add(MetricSample(target_id=mine.id))
        s.commit()
    client = world.client(asha)

    answer = _delete(client)

    assert answer.status_code == 200, answer.text
    assert answer.json() == {"deleted": True, "apps_removed": 1}
    assert world.docker.removed == [mine.slug] and world.docker.databases == [mine.id]
    assert not world.exists(User, asha.id) and not world.exists(DeploymentRow, mine.id)
    assert [world.count(m) for m in (NotificationRow, SessionRow, MetricSample)] == [0, 0, 0]
    # The other person keeps everything.
    assert world.exists(User, ravi.id) and world.exists(DeploymentRow, theirs.id)
    assert world.count(Project) == 1
    # The old session must not bring an empty account back.
    assert client.get("/api/users/me").status_code == 401
    assert not world.exists(User, asha.id)


def test_an_app_a_teammate_still_uses_is_kept(world):
    asha, ravi = world.user("asha"), world.user("ravi")
    for person in (asha, ravi):
        world.connect(person, 77)
    shared = world.app(asha, "team-app", installation=77)
    client = world.client(asha)

    preview = client.get("/api/users/me/deletion-preview").json()
    assert preview["apps"] == [] and [a["id"] for a in preview["shared_apps"]] == [shared.id]
    assert _delete(client).status_code == 200
    assert world.docker.removed == []
    with world.db.session() as s:
        row = s.get(DeploymentRow, shared.id)
        assert row.triggered_by_user_id is None
        assert s.get(Project, uuid.UUID(str(row.project_id))) is not None
        assert s.scalars(select(GitHubConnection.user_id)).all() == [ravi.id]


def test_an_app_of_an_installation_nobody_else_uses_is_removed(world):
    asha = world.user("asha")
    world.connect(asha, 77)
    world.app(asha, "solo", installation=77)
    assert _delete(world.client(asha)).status_code == 200
    assert world.count(DeploymentRow) == world.count(Project) == world.count(GitHubConnection) == 0


@pytest.mark.parametrize("break_docker", [
    lambda d: setattr(d, "app_error", DockerTesterError("down", 503)),
    lambda d: setattr(d, "app_answer", {"failed": True}),
    lambda d: setattr(d, "database_answer", {"failed": ["volume"]}),
])
def test_a_failed_removal_keeps_the_account_and_the_app(world, break_docker):
    asha = world.user("asha")
    mine = world.app(asha, "shop")
    break_docker(world.docker)
    client = world.client(asha)

    answer = _delete(client)

    assert answer.status_code == 502 and "account was kept" in answer.json()["detail"]
    assert world.exists(User, asha.id) and world.exists(DeploymentRow, mine.id)
    assert client.get("/api/users/me").status_code == 200


def test_a_leftover_network_does_not_block_deletion(world):
    asha = world.user("asha")
    world.app(asha, "shop")
    world.docker.database_answer = {"failed": ["network"]}
    assert _delete(world.client(asha)).status_code == 200


def test_the_password_is_required(world):
    asha = world.user("asha")
    client = world.client(asha)
    assert _delete(client, password="wrong").status_code == 400
    assert _delete(client, password="", username="asha").status_code == 400
    assert world.exists(User, asha.id)


def test_github_only_accounts_type_their_username(world):
    asha = world.user("asha", password=None)
    client = world.client(asha)
    assert client.get("/api/users/me/deletion-preview").json()["confirm_with"] == "username"
    assert _delete(client, username="someone").status_code == 400
    assert _delete(client, username="asha").status_code == 200


def test_the_last_administrator_cannot_leave(world):
    root = world.user("root", admin=True)
    client = world.client(root)
    assert _delete(client).status_code == 409
    world.user("root2", admin=True)
    assert _delete(client).status_code == 200


def test_a_running_build_blocks_deletion(world):
    asha = world.user("asha")
    world.app(asha, "shop", state="BUILDING")
    answer = _delete(world.client(asha))
    assert answer.status_code == 409 and "shop" in answer.json()["detail"]
    assert world.docker.removed == []


def test_an_app_that_was_not_shown_is_never_deleted(world):
    asha = world.user("asha")
    world.app(asha, "shop")
    assert _delete(world.client(asha), app_ids=[]).status_code == 409
    assert world.docker.removed == []


def test_the_download_has_the_data_but_no_secrets(world):
    asha, ravi = world.user("asha"), world.user("ravi")
    mine = world.app(asha, "shop")
    world.app(ravi, "private-blog", repo_id=2)
    world.connect(asha, 77)
    world.secrets.set_many(mine.id, {"API_KEY": "s3cret-value"})

    answer = world.client(asha).get("/api/users/me/export")

    data = answer.json()
    assert "attachment" in answer.headers["content-disposition"]
    assert data["profile"]["email"] == "asha@example.com"
    assert data["apps"][0]["secret_names"] == ["API_KEY"]
    text = json.dumps(data)
    for hidden in ("s3cret-value", "hidden-github-token", asha.hashed_password, "private-blog"):
        assert hidden not in text


def test_old_alerts_and_samples_are_really_deleted(world):
    now = datetime.now(timezone.utc)
    with world.db.session() as s:
        for age in (1, 8):
            at = now - timedelta(days=age)
            s.add(AlertEvent(target_id="a", resource="cpu", message="high", created_at=at))
            s.add(MetricSample(target_id="a", recorded_at=at))
        s.commit()
    _purge_old_records(world.db)
    assert world.count(AlertEvent) == world.count(MetricSample) == 1
