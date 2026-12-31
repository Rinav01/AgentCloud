"""Tests for Platform UX upgrade: DB preferences, in-app notifications, admin overview, and audited read-only support view."""

from __future__ import annotations

import uuid
from contextlib import contextmanager
from unittest.mock import patch

from fastapi.testclient import TestClient

from db import Database
from main import app
from models.project import Project
from models.user import User


class _SyncAsAsyncSession:
    """Adapter exposing async SQLAlchemy Session methods over a sync SQLite test Session."""

    def __init__(self, sync_session):
        self._s = sync_session

    async def execute(self, *args, **kwargs):
        return self._s.execute(*args, **kwargs)

    def add(self, obj):
        self._s.add(obj)

    async def commit(self):
        self._s.commit()

    async def refresh(self, obj):
        self._s.refresh(obj)

    async def rollback(self):
        self._s.rollback()


def _dep_set(attr: str) -> list:
    deps = []
    for mod_name in (
        "core.dependencies",
        "apps.backend.core.dependencies",
        "db.session",
        "apps.backend.db.session",
    ):
        try:
            mod = __import__(mod_name, fromlist=[attr])
            fn = getattr(mod, attr, None)
            if fn is not None and fn not in deps:
                deps.append(fn)
        except ImportError:
            pass
    return deps


@contextmanager
def _isolated_client(db: Database, *, current_user: User, is_admin: bool = False):
    user_deps = _dep_set("get_current_user")
    admin_deps = _dep_set("require_admin_user")
    db_deps = _dep_set("get_db")

    async def _get_test_db():
        with db.session() as s:
            yield _SyncAsAsyncSession(s)

    for d in db_deps:
        app.dependency_overrides[d] = _get_test_db
    for d in user_deps:
        app.dependency_overrides[d] = lambda: current_user
    if is_admin:
        for d in admin_deps:
            app.dependency_overrides[d] = lambda: current_user

    with patch("dependencies.get_database", return_value=db):
        patchers = []
        for target in (
            "routers.user_routes._get_notifications_db",
            "apps.backend.routers.user_routes._get_notifications_db",
            "routers.admin_routes.get_database",
            "apps.backend.routers.admin_routes.get_database",
        ):
            try:
                p = patch(target, return_value=db)
                p.start()
                patchers.append(p)
            except (ImportError, AttributeError):
                pass
        try:
            yield TestClient(app)
        finally:
            for p in patchers:
                p.stop()
            for d in db_deps + user_deps + admin_deps:
                app.dependency_overrides.pop(d, None)


def test_user_preferences_get_patch_merge_and_bounds():
    db = Database("sqlite://")
    db.create_all()
    uid = uuid.uuid4()
    with db.session() as s:
        user = User(id=uid, email="student@example.com", username="student1", is_active=True, is_superuser=False)
        s.add(user)
        s.commit()
        s.refresh(user)

    with _isolated_client(db, current_user=user) as client:
        r0 = client.get("/api/users/me/preferences")
        assert r0.status_code == 200
        assert r0.json()["onboarding_dismissed"] is False

        r1 = client.patch("/api/users/me/preferences", json={"onboarding_dismissed": True, "projects_sort": "name"})
        assert r1.status_code == 200
        assert r1.json()["onboarding_dismissed"] is True
        assert r1.json()["projects_sort"] == "name"

        # Bounded validation (>32 keys rejected with 400)
        too_many = {f"k{i}": i for i in range(35)}
        r_bad = client.patch("/api/users/me/preferences", json=too_many)
        assert r_bad.status_code == 400


def test_notifications_are_isolated_per_user():
    from notifications import create_notification

    db = Database("sqlite://")
    db.create_all()
    uid_a = uuid.uuid4()
    uid_b = uuid.uuid4()
    with db.session() as s:
        user_a = User(id=uid_a, email="a@example.com", username="user_a", is_active=True)
        user_b = User(id=uid_b, email="b@example.com", username="user_b", is_active=True)
        s.add_all([user_a, user_b])
        s.commit()
        s.refresh(user_a)
        s.refresh(user_b)

    create_notification(db, user_id=str(uid_a), kind="info", title="For A", body="hello a")
    create_notification(db, user_id=str(uid_b), kind="warning", title="For B", body="hello b")

    with _isolated_client(db, current_user=user_a) as client_a:
        res_a = client_a.get("/api/users/me/notifications")
        assert res_a.status_code == 200
        data_a = res_a.json()
        assert data_a["unread_count"] == 1
        assert len(data_a["notifications"]) == 1
        assert data_a["notifications"][0]["title"] == "For A"

        mark = client_a.post("/api/users/me/notifications/read-all")
        assert mark.status_code == 200
        assert mark.json()["marked_read"] == 1
        assert client_a.get("/api/users/me/notifications").json()["unread_count"] == 0

    # User B's notification remains unread
    with _isolated_client(db, current_user=user_b) as client_b:
        assert client_b.get("/api/users/me/notifications").json()["unread_count"] == 1


def test_admin_overview_and_audited_readonly_impersonate_view():
    from notifications import list_notifications

    db = Database("sqlite://")
    db.create_all()
    admin_id = uuid.uuid4()
    student_id = uuid.uuid4()
    with db.session() as s:
        admin = User(id=admin_id, email="admin@example.com", username="admin1", is_active=True, is_superuser=True)
        student = User(id=student_id, email="stu@example.com", username="stu1", is_active=True, is_superuser=False)
        s.add_all([admin, student])
        s.add(Project(id=uuid.uuid4(), user_id=student_id, name="capstone-api", slug="capstone-api", status="ACTIVE"))
        s.commit()
        s.refresh(admin)
        s.refresh(student)

    # Non-admin rejected on overview & impersonate
    with _isolated_client(db, current_user=student, is_admin=False) as student_client:
        assert student_client.get("/api/admin/overview").status_code == 403
        assert student_client.post("/api/admin/impersonate/start", json={"user_id": str(admin_id)}).status_code == 403

    with _isolated_client(db, current_user=admin, is_admin=True) as admin_client:
        ov = admin_client.get("/api/admin/overview")
        assert ov.status_code == 200
        ov_data = ov.json()
        assert ov_data["counts"]["users"] == 2
        assert ov_data["counts"]["projects"] == 1
        assert any(svc["name"] == "PostgreSQL" for svc in ov_data["services"])

        start = admin_client.post("/api/admin/impersonate/start", json={"user_id": str(student_id), "reason": "help"})
        assert start.status_code == 200
        assert start.json()["read_only"] is True

        # Student was notified
        stu_notifs = list_notifications(db, str(student_id))
        assert stu_notifs["unread_count"] == 1
        assert "support view" in stu_notifs["notifications"][0]["title"].lower()

        # Read-only project inspection works
        projs = admin_client.get(f"/api/admin/users/{student_id}/projects")
        assert projs.status_code == 200
        assert len(projs.json()["projects"]) == 1
        assert projs.json()["projects"][0]["name"] == "capstone-api"

        # Any mutating request with X-AgentCloud-Impersonate-ReadOnly: 1 is blocked (403), except /impersonate/stop
        blocked = admin_client.patch(
            "/api/users/me/preferences",
            json={"projects_sort": "name"},
            headers={"X-AgentCloud-Impersonate-ReadOnly": "1"},
        )
        assert blocked.status_code == 403
        assert "read-only" in blocked.json()["detail"].lower()

        stop = admin_client.post(
            "/api/admin/impersonate/stop",
            json={"user_id": str(student_id)},
            headers={"X-AgentCloud-Impersonate-ReadOnly": "1"},
        )
        assert stop.status_code == 200
        assert stop.json()["stopped"] is True

        # Audit events recorded for start, view_projects, and stop
        audit = admin_client.get("/api/admin/security-audit")
        assert audit.status_code == 200
        actions = [e["action"] for e in audit.json()["events"]]
        assert "admin.impersonate.start" in actions
        assert "admin.impersonate.view_projects" in actions
        assert "admin.impersonate.stop" in actions
