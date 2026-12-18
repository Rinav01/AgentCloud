from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock

import dependencies
import tasks
from deployment import DeploymentState, DeploymentStore

S = DeploymentState
REPO = {"id": 1, "name": "demo", "full_name": "o/demo", "clone_url": "https://github.com/o/demo.git"}


def _setup(monkeypatch, apps):
    store = DeploymentStore()
    client = MagicMock()
    client.list_apps.return_value = apps
    sessions = MagicMock()
    monkeypatch.setattr(dependencies, "get_deployment_store", lambda: store)
    monkeypatch.setattr(dependencies, "get_docker_tester", lambda: client)
    monkeypatch.setattr(dependencies, "get_session_store", lambda: sessions)
    return store, client


def _to_running(store, d, target=S.RUNNING):
    for state in (S.CLONING, S.SCANNING, S.CONFIGURATION_READY, S.BUILDING, S.TESTING, S.PASSED, S.DEPLOYING, target):
        store.transition(d.id, state)


def test_reconcile_removes_orphans_and_flags_missing_containers(monkeypatch):
    store, client = _setup(monkeypatch, [{"slug": "orphan-1", "status": "running"}])
    healthy = store.create(REPO, owner_key="u")
    gone = store.create(REPO, owner_key="u")
    gone_live = store.create(REPO, owner_key="u")
    healthy_live = store.create(REPO, owner_key="u")
    _to_running(store, healthy)
    _to_running(store, gone)
    _to_running(store, gone_live, S.LIVE)
    _to_running(store, healthy_live, S.LIVE)
    client.list_apps.return_value.extend([
        {"slug": healthy.slug, "status": "running"},
        {"slug": healthy_live.slug, "status": "running"},
    ])

    report = tasks.reconcile_apps.run()

    client.remove_app.assert_called_once_with("orphan-1")
    assert store.get(healthy.id).state == S.RUNNING
    assert store.get(healthy_live.id).state == S.LIVE
    assert store.get(gone.id).state == S.STOPPED
    assert store.get(gone_live.id).state == S.STOPPED
    assert set(report["marked_stopped"]) == {gone.id, gone_live.id}


def test_reconcile_expires_stale_waiting_and_stuck_pipelines(monkeypatch):
    store, client = _setup(monkeypatch, [])
    waiting = store.create(REPO, owner_key="u")
    for state in (S.CLONING, S.SCANNING, S.CONFIGURATION_READY, S.AWAITING_SECRETS):
        store.transition(waiting.id, state)
    store.update(waiting.id, sandbox_id="sbx-old")
    stuck = store.create(REPO, owner_key="u")
    store.transition(stuck.id, S.CLONING)
    fresh = store.create(REPO, owner_key="u")
    store.transition(fresh.id, S.CLONING)

    old = datetime.now(timezone.utc) - timedelta(days=2)
    store.get(waiting.id).updated_at = old
    store.get(stuck.id).updated_at = old

    tasks.reconcile_apps.run()

    assert store.get(waiting.id).state == S.ERROR
    assert store.get(waiting.id).sandbox_id is None
    client.delete_workspace.assert_called_once_with("sbx-old")
    assert store.get(stuck.id).state == S.ERROR
    assert store.get(fresh.id).state == S.CLONING
