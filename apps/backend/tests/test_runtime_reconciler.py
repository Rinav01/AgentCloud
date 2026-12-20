from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import threading
import uuid
from unittest.mock import patch

import pytest

from db.database import Database
from db_models import DeploymentRow
from docker_tester_client import DockerTesterError
from models.project import Project
from services.runtime_reconciler import (
    reconcile_runtime_states_sync,
    reset_reconciler_throttle,
)


class _FakeDockerTester:
    def __init__(self, apps=None, *, exc: Exception | None = None):
        self._apps = apps or []
        self._exc = exc

    def list_apps(self):
        if self._exc is not None:
            raise self._exc
        return self._apps


@pytest.fixture()
def test_db():
    reset_reconciler_throttle()
    db = Database("sqlite:///:memory:")
    db.create_all()
    yield db
    reset_reconciler_throttle()


def _seed_project_and_deployment(
    db: Database,
    *,
    state: str = "LIVE",
    project_status: str = "ACTIVE",
    slug: str = "watchtower-111111",
    repo_full_name: str = "a34656/youth-watchtower-pact",
    updated_at: datetime | None = None,
) -> tuple[str, str]:
    proj_id = uuid.uuid4()
    dep_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc)
    upd = updated_at or (now - timedelta(minutes=10))
    with db.session() as s:
        s.add(
            Project(
                id=proj_id,
                name=slug,
                slug=slug,
                status=project_status,
                created_at=upd,
                updated_at=upd,
            )
        )
        s.add(
            DeploymentRow(
                id=dep_id,
                project_id=str(proj_id),
                slug=slug,
                repository={"full_name": repo_full_name},
                repository_info={},
                state=state,
                version=1,
                url=f"https://{slug}.example.com",
                created_at=upd,
                updated_at=upd,
            )
        )
        s.commit()
    return str(proj_id), dep_id


def test_exited_and_missing_containers_reconcile_to_stopped(test_db: Database):
    proj_exited, dep_exited = _seed_project_and_deployment(
        test_db, state="LIVE", slug="watchtower-exit"
    )
    proj_missing, dep_missing = _seed_project_and_deployment(
        test_db, state="RUNNING", slug="quartermaster-miss"
    )
    proj_running, dep_running = _seed_project_and_deployment(
        test_db, state="LIVE", slug="paypal-live"
    )

    dt = _FakeDockerTester(
        apps=[
            {"deployment_id": dep_exited, "slug": "watchtower-exit", "status": "exited"},
            {"deployment_id": dep_running, "slug": "paypal-live", "status": "running"},
        ]
    )

    summary = reconcile_runtime_states_sync(database=test_db, docker_tester=dt, force=True)
    assert summary == {"checked": 3, "stopped": 2, "restored": 0, "skipped": 0}

    with test_db.session() as s:
        assert s.get(DeploymentRow, dep_exited).state == "STOPPED"
        assert s.get(Project, uuid.UUID(proj_exited)).status == "STOPPED"

        assert s.get(DeploymentRow, dep_missing).state == "STOPPED"
        assert s.get(Project, uuid.UUID(proj_missing)).status == "STOPPED"

        assert s.get(DeploymentRow, dep_running).state == "LIVE"
        assert s.get(Project, uuid.UUID(proj_running)).status == "ACTIVE"


def test_recent_update_grace_window_prevents_premature_stopped(test_db: Database):
    fresh_time = datetime.now(timezone.utc) - timedelta(seconds=5)
    proj_id, dep_id = _seed_project_and_deployment(
        test_db, state="LIVE", slug="just-deployed", updated_at=fresh_time
    )

    dt = _FakeDockerTester(apps=[])
    summary = reconcile_runtime_states_sync(database=test_db, docker_tester=dt, force=True)
    assert summary["stopped"] == 0

    with test_db.session() as s:
        assert s.get(DeploymentRow, dep_id).state == "LIVE"
        assert s.get(Project, uuid.UUID(proj_id)).status == "ACTIVE"


def test_durable_sync_runs_after_commit_and_overlapping_calls_skip(test_db: Database):
    proj_id, dep_id = _seed_project_and_deployment(
        test_db, state="LIVE", slug="lock-order-check"
    )
    dt = _FakeDockerTester(
        apps=[{"deployment_id": dep_id, "slug": "lock-order-check", "status": "exited"}]
    )

    events: list[str] = []
    orig_session = test_db.session

    @contextmanager
    def _tracked_session():
        with orig_session() as s:
            orig_commit = s.commit

            def _commit():
                events.append("commit")
                return orig_commit()

            s.commit = _commit
            yield s
            events.append("session_closed")

    test_db.session = _tracked_session  # type: ignore[method-assign]

    def _fake_sync(d_id: str, state: str):
        events.append(f"sync:{d_id}:{state}")

    with patch("services.runtime_reconciler._sync_durable_state", side_effect=_fake_sync):
        summary = reconcile_runtime_states_sync(database=test_db, docker_tester=dt, force=True)

    assert summary["stopped"] == 1
    assert events == ["commit", "session_closed", f"sync:{dep_id}:STOPPED"]

    # Overlapping call while lock is held skips immediately
    from services import runtime_reconciler

    assert runtime_reconciler._reconcile_lock.acquire(blocking=False)
    try:
        skipped = reconcile_runtime_states_sync(database=test_db, docker_tester=dt, force=True)
        assert skipped == {"checked": 0, "stopped": 0, "restored": 0, "skipped": 1}
    finally:
        runtime_reconciler._reconcile_lock.release()


def test_stopped_deployment_restores_to_live_when_container_running(test_db: Database):
    proj_id, dep_id = _seed_project_and_deployment(
        test_db, state="STOPPED", project_status="STOPPED", slug="watchtower-restarted"
    )
    dt = _FakeDockerTester(
        apps=[{"deployment_id": dep_id, "slug": "watchtower-restarted", "status": "running"}]
    )

    summary = reconcile_runtime_states_sync(database=test_db, docker_tester=dt, force=True)
    assert summary == {"checked": 1, "stopped": 0, "restored": 1, "skipped": 0}

    with test_db.session() as s:
        assert s.get(DeploymentRow, dep_id).state == "LIVE"
        assert s.get(Project, uuid.UUID(proj_id)).status == "ACTIVE"


def test_durable_sync_runs_after_commit_and_overlapping_calls_skip(test_db: Database):
    proj_id, dep_id = _seed_project_and_deployment(
        test_db, state="LIVE", slug="lock-order-check"
    )
    dt = _FakeDockerTester(
        apps=[{"deployment_id": dep_id, "slug": "lock-order-check", "status": "exited"}]
    )

    events: list[str] = []
    orig_session = test_db.session

    @contextmanager
    def _tracked_session():
        with orig_session() as s:
            orig_commit = s.commit

            def _commit():
                events.append("commit")
                return orig_commit()

            s.commit = _commit
            yield s
            events.append("session_closed")

    test_db.session = _tracked_session  # type: ignore[method-assign]

    def _fake_sync(d_id: str, state: str):
        events.append(f"sync:{d_id}:{state}")

    with patch("services.runtime_reconciler._sync_durable_state", side_effect=_fake_sync):
        summary = reconcile_runtime_states_sync(database=test_db, docker_tester=dt, force=True)

    assert summary["stopped"] == 1
    assert events == ["commit", "session_closed", f"sync:{dep_id}:STOPPED"]

    # Overlapping call while lock is held skips immediately
    from services import runtime_reconciler

    assert runtime_reconciler._reconcile_lock.acquire(blocking=False)
    try:
        skipped = reconcile_runtime_states_sync(database=test_db, docker_tester=dt, force=True)
        assert skipped == {"checked": 0, "stopped": 0, "restored": 0, "skipped": 1}
    finally:
        runtime_reconciler._reconcile_lock.release()


def test_docker_tester_unreachable_fails_safe_without_mutating_db(test_db: Database):
    proj_id, dep_id = _seed_project_and_deployment(
        test_db, state="LIVE", slug="paypal-safe"
    )
    dt = _FakeDockerTester(exc=DockerTesterError("Connection refused", 503))

    summary = reconcile_runtime_states_sync(database=test_db, docker_tester=dt, force=True)
    assert summary == {"checked": 0, "stopped": 0, "restored": 0, "skipped": 1}

    with test_db.session() as s:
        assert s.get(DeploymentRow, dep_id).state == "LIVE"
        assert s.get(Project, uuid.UUID(proj_id)).status == "ACTIVE"


def test_durable_sync_runs_after_commit_and_overlapping_calls_skip(test_db: Database):
    proj_id, dep_id = _seed_project_and_deployment(
        test_db, state="LIVE", slug="lock-order-check"
    )
    dt = _FakeDockerTester(
        apps=[{"deployment_id": dep_id, "slug": "lock-order-check", "status": "exited"}]
    )

    events: list[str] = []
    orig_session = test_db.session

    @contextmanager
    def _tracked_session():
        with orig_session() as s:
            orig_commit = s.commit

            def _commit():
                events.append("commit")
                return orig_commit()

            s.commit = _commit
            yield s
            events.append("session_closed")

    test_db.session = _tracked_session  # type: ignore[method-assign]

    def _fake_sync(d_id: str, state: str):
        events.append(f"sync:{d_id}:{state}")

    with patch("services.runtime_reconciler._sync_durable_state", side_effect=_fake_sync):
        summary = reconcile_runtime_states_sync(database=test_db, docker_tester=dt, force=True)

    assert summary["stopped"] == 1
    assert events == ["commit", "session_closed", f"sync:{dep_id}:STOPPED"]

    # Overlapping call while lock is held skips immediately
    from services import runtime_reconciler

    assert runtime_reconciler._reconcile_lock.acquire(blocking=False)
    try:
        skipped = reconcile_runtime_states_sync(database=test_db, docker_tester=dt, force=True)
        assert skipped == {"checked": 0, "stopped": 0, "restored": 0, "skipped": 1}
    finally:
        runtime_reconciler._reconcile_lock.release()


def test_recover_interrupted_in_flight_deployments_marks_orphaned_remediating_as_error():
    from deployment import DeploymentState, DeploymentStore
    from deployment_routes import DurableDeploymentStore
    from services.runtime_reconciler import recover_interrupted_in_flight_deployments_sync

    sql_store = DeploymentStore()
    durable = DurableDeploymentStore()
    repo = {"name": "watchtower", "full_name": "org/watchtower", "clone_url": "https://github.com/org/watchtower.git"}

    stuck = sql_store.create(repo, owner_key="user:1", installation_id=1)
    sql_store.transition(stuck.id, DeploymentState.CLONING, sandbox_id="sbx-orphan-1")
    sql_store.transition(stuck.id, DeploymentState.SCANNING)
    sql_store.transition(stuck.id, DeploymentState.CONFIGURATION_READY)
    sql_store.transition(stuck.id, DeploymentState.BUILDING)
    sql_store.transition(stuck.id, DeploymentState.REMEDIATING)
    durable.create(repo, owner_key="user:1", deployment_id=stuck.id)
    durable.update_fields(stuck.id, state="REMEDIATING", sandbox_id="sbx-orphan-1")

    healthy = sql_store.create(repo, owner_key="user:1", installation_id=1)
    sql_store.transition(healthy.id, DeploymentState.CLONING)
    sql_store.transition(healthy.id, DeploymentState.SCANNING)
    sql_store.transition(healthy.id, DeploymentState.CONFIGURATION_READY)
    sql_store.transition(healthy.id, DeploymentState.BUILDING)
    sql_store.transition(healthy.id, DeploymentState.TESTING)
    sql_store.transition(healthy.id, DeploymentState.PASSED)
    sql_store.transition(healthy.id, DeploymentState.DEPLOYING)
    sql_store.transition(healthy.id, DeploymentState.RUNNING, url="https://watchtower.example")

    cleaned_sandboxes: list[str] = []
    res = recover_interrupted_in_flight_deployments_sync(
        sql_store=sql_store,
        durable_store=durable,
        cleanup_sandbox_fn=lambda sbx: cleaned_sandboxes.append(sbx) or True,
    )

    assert res == {"recovered": 1, "sandboxes_cleaned": 1}
    assert cleaned_sandboxes == ["sbx-orphan-1"]
    assert sql_store.get(stuck.id).state == DeploymentState.ERROR
    assert sql_store.get(stuck.id).sandbox_id is None
    assert "interrupted by a backend restart" in (sql_store.get(stuck.id).error or "")
    assert durable.get(stuck.id).state == "ERROR"
    assert sql_store.get(healthy.id).state == DeploymentState.RUNNING
