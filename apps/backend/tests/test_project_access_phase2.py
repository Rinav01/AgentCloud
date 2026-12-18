"""Phase 2 tests: Project-based access control, no creator bypass on installation projects, webhooks, and audit logs."""

from __future__ import annotations

import hashlib
import hmac
import json
import sys
import uuid
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from access_control import accessible_projects, can_access_project  # noqa: E402
from config import settings  # noqa: E402
from db import Base  # noqa: E402
from db_models import AuditLogRow  # noqa: E402
from deployment_store_sql import PostgresDeploymentStore  # noqa: E402
from github_linking import upsert_github_connections  # noqa: E402
from main import app  # noqa: E402
from models.github_connection import GitHubConnection  # noqa: E402
from models.project import Project  # noqa: E402
from models.repository import Repository  # noqa: E402
from models.user import User  # noqa: E402


class _TestDB:
    def __init__(self, tmp_path: Path):
        self.engine = create_engine(f"sqlite:///{tmp_path / 'phase2.db'}", connect_args={"check_same_thread": False})
        self._Session = sessionmaker(bind=self.engine, expire_on_commit=False)
        Base.metadata.create_all(self.engine)
        User.__table__.create(self.engine, checkfirst=True)
        GitHubConnection.__table__.create(self.engine, checkfirst=True)
        Project.__table__.create(self.engine, checkfirst=True)
        Repository.__table__.create(self.engine, checkfirst=True)

    def session(self):
        return self._Session()


def test_can_access_project_no_creator_bypass_for_installation_projects(tmp_path):
    db = _TestDB(tmp_path)
    u_creator = uuid.uuid4()
    u_teammate = uuid.uuid4()
    with db.session() as s:
        s.add_all([
            User(id=u_creator, email="c@org.com", email_verified=True, username="creator", hashed_password="h"),
            User(id=u_teammate, email="t@org.com", email_verified=True, username="teammate", hashed_password="h"),
        ])
        # Even if user_id happens to equal u_creator, github_installation_id is set so ONLY github_connections grants access
        inst_proj = Project(
            id=uuid.uuid4(),
            user_id=u_creator,
            github_installation_id=7001,
            github_repo_id=8001,
            name="org-app",
            slug="org-app",
            status="ACTIVE",
        )
        personal_proj = Project(
            id=uuid.uuid4(),
            user_id=u_creator,
            github_installation_id=None,
            github_repo_id=None,
            name="personal-app",
            slug="personal-app",
            status="ACTIVE",
        )
        s.add_all([inst_proj, personal_proj])
        s.commit()

        # u_creator has no github_connection for 7001 -> CANNOT access inst_proj, CAN access personal_proj
        assert can_access_project(u_creator, inst_proj, s) is False
        assert can_access_project(u_creator, personal_proj, s) is True
        assert [p.slug for p in accessible_projects(u_creator, s)] == ["personal-app"]

        # u_teammate connects to 7001 -> CAN access inst_proj, CANNOT access personal_proj
        upsert_github_connections(
            db,
            user_id=u_teammate,
            github_user_id=202,
            installations=[{"id": 7001, "account": {"id": 1, "login": "org", "type": "Organization"}}],
            user_token="tok",
        )
        assert can_access_project(u_teammate, inst_proj, s) is True
        assert can_access_project(u_teammate, personal_proj, s) is False
        assert [p.slug for p in accessible_projects(u_teammate, s)] == ["org-app"]


def test_deployment_create_sets_project_id_and_finds_or_creates_project(tmp_path):
    db = _TestDB(tmp_path)
    store = PostgresDeploymentStore(db)
    d1 = store.create(
        {"id": 9001, "name": "paypal", "full_name": "org/paypal"},
        owner_key="installation:163588437",
        installation_id=163588437,
    )
    d2 = store.create(
        {"id": 9001, "name": "paypal", "full_name": "org/paypal"},
        owner_key="installation:163588437",
        installation_id=163588437,
    )
    assert d1.project_id is not None
    assert d1.project_id == d2.project_id  # same Project reused for same (installation, repo)


def test_github_webhook_signature_and_installation_deleted_revokes_access(tmp_path, monkeypatch):
    db = _TestDB(tmp_path)
    uid = uuid.uuid4()
    with db.session() as s:
        s.add(User(id=uid, email="u@org.com", email_verified=True, username="u_org", hashed_password="h"))
        s.commit()

    upsert_github_connections(
        db,
        user_id=uid,
        github_user_id=303,
        installations=[{"id": 444555, "account": {"id": 9, "login": "org", "type": "Organization"}}],
        user_token="tok",
    )

    monkeypatch.setattr(settings, "GITHUB_WEBHOOK_SECRET", "whsec_test_123")
    client = TestClient(app)

    # 1. Unsigned webhook rejected with 401
    r_unsigned = client.post("/webhooks/github", content=b"{}", headers={"X-GitHub-Event": "installation"})
    assert r_unsigned.status_code == 401

    # 2. Signed installation.deleted webhook removes connection and records audit log
    body = json.dumps({"action": "deleted", "installation": {"id": 444555}}).encode("utf-8")
    sig = "sha256=" + hmac.new(b"whsec_test_123", body, hashlib.sha256).hexdigest()

    with patch("dependencies.get_database", return_value=db):
        r_ok = client.post(
            "/webhooks/github",
            content=body,
            headers={"X-GitHub-Event": "installation", "X-Hub-Signature-256": sig},
        )
        assert r_ok.status_code == 202
        assert r_ok.json()["status"] == "processed"

    with db.session() as s:
        assert s.execute(select(GitHubConnection)).scalars().all() == []
        audit = s.execute(select(AuditLogRow).where(AuditLogRow.event_type == "connection.removed")).scalar_one()
        assert audit.target_id == "444555"


def test_delete_project_tears_down_deployments_and_records(tmp_path):
    import asyncio
    from unittest.mock import AsyncMock, MagicMock
    from db_models import DeploymentRow
    from routers.project_routes import delete_project

    db = _TestDB(tmp_path)
    uid = uuid.uuid4()
    with db.session() as s:
        user = User(id=uid, email="owner@org.com", email_verified=True, username="owner_del", hashed_password="h")
        s.add(user)
        s.commit()

    store = PostgresDeploymentStore(db)
    dep = store.create(
        {"id": 999, "name": "paypal", "full_name": "org/paypal"},
        owner_key=f"user:{uid}",
    )
    proj_id = uuid.UUID(str(dep.project_id))

    destroyed: list[str] = []

    class _FakeOrch:
        store = MagicMock()
        services = MagicMock()

        async def destroy(self, dep_id: str) -> None:
            destroyed.append(dep_id)

    _FakeOrch.store.get.return_value = None
    _FakeOrch.services.remove_app = AsyncMock()

    class _AsyncSessionShim:
        def __init__(self, sync_s):
            self._s = sync_s

        async def execute(self, stmt, params=None):
            return self._s.execute(stmt, params or {})

        async def delete(self, obj):
            self._s.delete(obj)

        async def commit(self):
            self._s.commit()

        def begin_nested(self):
            return self._s.begin_nested()

    with db.session() as s:
        u_obj = s.get(User, uid)
        with patch("dependencies.build_orchestrator", return_value=_FakeOrch()), patch(
            "deployment_routes.deployment_store", MagicMock()
        ):
            resp = asyncio.run(delete_project(proj_id, u_obj, _AsyncSessionShim(s)))
            assert resp.status_code == 204

    assert destroyed == [dep.id]
    with db.session() as s:
        assert s.get(Project, proj_id) is None
        assert s.execute(select(DeploymentRow)).scalars().all() == []


def test_http_delete_project_removes_demo_project_and_deployment():
    from fastapi.testclient import TestClient
    from main import app

    client = TestClient(app)
    suffix = uuid.uuid4().hex[:8]
    email = f"del_e2e_{suffix}@example.com"
    password = "DemoPassword123!"

    reg = client.post(
        "/api/auth/register",
        json={"email": email, "username": f"del_{suffix}", "password": password},
    )
    assert reg.status_code in (200, 201), reg.text

    login = client.post("/api/auth/login", json={"email": email, "password": password})
    assert login.status_code == 200, login.text
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    orch = client.post(
        "/deployments/orchestrate",
        headers=headers,
        json={
            "repository": {"full_name": "agentcloud/demo-fastapi"},
            "access_token": "dummy-token",
            "target_revision": "main",
            "require_manual_approval": False,
        },
    )
    assert orch.status_code == 202, orch.text
    dep_id = orch.json()["deployment_id"]

    listed = client.get("/api/projects", headers=headers)
    assert listed.status_code == 200
    assert len(listed.json()) == 1
    proj_id = listed.json()[0]["id"]

    deleted = client.delete(f"/api/projects/{proj_id}", headers=headers)
    assert deleted.status_code == 204, deleted.text

    listed_after = client.get("/api/projects", headers=headers)
    assert listed_after.status_code == 200
    assert listed_after.json() == []

    dep_after = client.get(f"/deployments/{dep_id}", headers=headers)
    assert dep_after.status_code == 404
