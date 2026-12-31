from datetime import timedelta

import pytest
from cryptography.fernet import Fernet

import stores
from db import Database
from deployment import DeploymentState, InvalidStateTransition
from deployment_store_sql import PostgresDeploymentStore
from stores import SecretsUnavailableError, SqlRemediationJobStore, SqlSecretStore, SqlSessionStore

S = DeploymentState
REPO = {"id": 9, "name": "demo", "full_name": "o/demo", "clone_url": "https://github.com/o/demo.git"}


@pytest.fixture
def db():
    database = Database("sqlite://")
    database.create_all()
    return database


def test_sql_deployment_store_persists_transitions_and_events(db):
    store = PostgresDeploymentStore(db)
    created = store.create(REPO, owner_key="user:1", installation_id=7)
    store.transition(created.id, S.CLONING)
    store.transition(created.id, S.SCANNING, sandbox_id="sbx-1", commit_sha="abc")

    # A second store instance (another replica / a restarted worker) sees the same record.
    reloaded = PostgresDeploymentStore(db).get(created.id)
    assert reloaded.state == S.SCANNING
    assert reloaded.sandbox_id == "sbx-1"
    assert [e["state"] for e in reloaded.events] == [S.REPOSITORIES_UPLOADED, S.CLONING, S.SCANNING]
    assert reloaded.created_at.tzinfo is not None


def test_sql_store_enforces_state_machine_and_fields(db):
    store = PostgresDeploymentStore(db)
    created = store.create(REPO, owner_key="user:1")
    with pytest.raises(InvalidStateTransition):
        store.transition(created.id, S.RUNNING)
    with pytest.raises(ValueError):
        store.update(created.id, owner_key="user:2")


def test_sql_store_lists_by_owner_and_state_and_deletes(db):
    store = PostgresDeploymentStore(db)
    a = store.create(REPO, owner_key="user:1")
    store.create(REPO, owner_key="user:2")
    assert [d.id for d in store.list_for_owner("user:1")] == [a.id]
    assert len(store.list_by_state({S.REPOSITORIES_UPLOADED})) == 2
    store.delete(a.id)
    assert store.get(a.id) is None


def test_sessions_use_one_time_login_codes_and_expire(db, monkeypatch):
    sessions = SqlSessionStore(db, ttl_hours=24)
    code, record = sessions.create(42, github_user_id=1001, github_login="octo")
    assert record.owner_key == "user:1001"

    token, redeemed = sessions.redeem_login_code(code)
    assert redeemed.installation_id == 42
    assert sessions.get(token).github_login == "octo"
    assert sessions.redeem_login_code(code) is None  # single use

    later = stores.utcnow() + timedelta(hours=25)
    monkeypatch.setattr(stores, "utcnow", lambda: later)
    assert sessions.get(token) is None


def test_expired_login_code_is_rejected(db, monkeypatch):
    sessions = SqlSessionStore(db)
    code, _ = sessions.create(1)
    later = stores.utcnow() + timedelta(minutes=5)
    monkeypatch.setattr(stores, "utcnow", lambda: later)
    assert sessions.redeem_login_code(code) is None


def test_installation_only_session_owner_key(db):
    _, record = SqlSessionStore(db).create(77)
    assert record.owner_key == "installation:77"


def test_secrets_are_encrypted_at_rest(db):
    store = PostgresDeploymentStore(db)
    deployment = store.create(REPO, owner_key="user:1")
    secrets = SqlSecretStore(db, Fernet.generate_key().decode())
    assert secrets.set_many(deployment.id, {"API_KEY": "plain-value", "DB_URL": "postgres://x"}) == ["API_KEY", "DB_URL"]
    assert secrets.get_all(deployment.id)["API_KEY"] == "plain-value"

    from db_models import AppSecretRow

    with db.session() as s:
        stored = [r.value_encrypted for r in s.query(AppSecretRow)]
    assert all("plain-value" not in v for v in stored)


def test_secrets_require_key_and_valid_names(db):
    with pytest.raises(SecretsUnavailableError):
        SqlSecretStore(db, None).set_many("d", {"A": "b"})
    with pytest.raises(ValueError):
        SqlSecretStore(db, Fernet.generate_key().decode()).set_many("d", {"bad-name": "x"})


def test_remediation_jobs_latest(db):
    store = PostgresDeploymentStore(db)
    deployment = store.create(REPO, owner_key="user:1")
    jobs = SqlRemediationJobStore(db)
    jobs.save(deployment.id, "sbx-1", "failed", None, "boom")
    jobs.save(deployment.id, "sbx-1", "completed", {"git_diff": "x"})
    latest = jobs.latest(deployment.id)
    assert latest.status == "completed"
    assert latest.result == {"git_diff": "x"}
