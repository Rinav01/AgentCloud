"""Phase 2 data layer & Alembic consolidation tests."""

from __future__ import annotations

import subprocess
import sys
import uuid
from pathlib import Path

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

import db
import db_models
from db import Database
from db.base import FlexibleUUID
from deployment_db_store import SqlDurableDeploymentStore
from deployment_store_sql import PostgresDeploymentStore
from main import app
from models.deployment import Deployment, DeploymentEvent
from stores import SqlRemediationJobStore, SqlSecretStore, SqlSessionStore


def test_single_declarative_base_and_unified_models():
    assert db.Base is db.ModelBase
    assert db_models.DeploymentRow is Deployment
    assert db_models.DeploymentEventRow is DeploymentEvent

    expected_tables = {
        "users",
        "projects",
        "repositories",
        "github_connections",
        "deployments",
        "deployment_events",
        "remediation_attempts",
        "remediation_jobs",
        "app_secrets",
        "sessions",
        "oauth_states",
        "audit_logs",
        "security_audit_events",
        "notifications",
        "metric_samples",
        "llm_usage_logs",
        "alert_events",
    }
    assert expected_tables.issubset(set(db.Base.metadata.tables.keys()))

    assert isinstance(db_models.RemediationJobRow.__table__.c.deployment_id.type, FlexibleUUID)
    assert isinstance(db_models.AppSecretRow.__table__.c.deployment_id.type, FlexibleUUID)
    assert any(
        fk.column.table.name == "deployments"
        for fk in db_models.RemediationJobRow.__table__.c.deployment_id.foreign_keys
    )
    assert any(
        fk.column.table.name == "deployments"
        for fk in db_models.AppSecretRow.__table__.c.deployment_id.foreign_keys
    )


def test_single_canonical_alembic_tree():
    repo_root = Path(__file__).resolve().parents[3]
    assert not (repo_root / "apps" / "backend" / "alembic").exists()
    assert not (repo_root / "apps" / "backend" / "alembic.ini").exists()
    assert not (repo_root / "apps" / "backend" / "migrations").exists()
    assert (repo_root / "alembic" / "versions" / "011_phase2_schema_consolidation.py").exists()
    assert (repo_root / "alembic" / "versions" / "012_schema_parity.py").exists()

    proc = subprocess.run(
        [sys.executable, "-m", "alembic", "-c", "alembic.ini", "heads"],
        cwd=str(repo_root),
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr
    heads = [ln.strip() for ln in proc.stdout.splitlines() if ln.strip()]
    assert len(heads) == 1
    assert heads[0].startswith("012_schema_parity")


def test_unified_stores_interoperate_with_uuid_and_str_ids():
    database = Database("sqlite://")
    database.create_all()

    pg_store = PostgresDeploymentStore(database)
    durable_store = SqlDurableDeploymentStore(database)
    secrets = SqlSecretStore(database, Fernet.generate_key().decode())
    jobs = SqlRemediationJobStore(database)

    dep = pg_store.create({"name": "unified-app", "full_name": "org/unified-app"}, owner_key="user:1")
    loaded_pg = pg_store.get(dep.id)
    assert loaded_pg is not None
    assert loaded_pg.id == dep.id
    assert len(pg_store.list_all()) == 1

    loaded_durable = durable_store.get(dep.id)
    assert loaded_durable is not None
    assert loaded_durable.id == dep.id

    secrets.set_many(dep.id, {"API_KEY": "secret-123"})
    assert secrets.get_all(dep.id) == {"API_KEY": "secret-123"}

    jobs.save(dep.id, "sbx-1", "completed", {"git_diff": "+ok"})
    latest = jobs.latest(dep.id)
    assert latest is not None
    assert latest.status == "completed"


def test_patch_deployment_slug_persists_through_postgres_store():
    from dependencies import get_deployment_store, get_session_store
    from models.user import User

    database = Database("sqlite://")
    database.create_all()
    pg_store = PostgresDeploymentStore(database)
    sessions = SqlSessionStore(database)

    uid = uuid.uuid4()
    with database.session() as s:
        s.add(User(id=uid, email=f"slug_{uid.hex[:8]}@example.com", username=f"slug_{uid.hex[:8]}", is_active=True))
        s.commit()

    owner_key = f"user:{uid}"
    token, _ = sessions.create_direct(owner_key=owner_key, role="user")
    dep = pg_store.create({"name": "slug-app", "full_name": "org/slug-app"}, owner_key=owner_key)

    app.dependency_overrides[get_deployment_store] = lambda: pg_store
    app.dependency_overrides[get_session_store] = lambda: sessions
    try:
        client = TestClient(app)
        new_slug = f"custom-{uuid.uuid4().hex[:8]}"
        resp = client.patch(
            f"/deployments/{dep.id}/slug",
            json={"slug": new_slug},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["slug"] == new_slug
        reloaded = pg_store.get(dep.id)
        assert reloaded is not None
        assert reloaded.slug == new_slug
    finally:
        app.dependency_overrides.clear()
