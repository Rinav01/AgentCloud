"""Idle sleep: a sleeping app stays live, raises no alerts, and only its owner changes the setting."""

from __future__ import annotations

from unittest.mock import MagicMock

import tasks
from db import Database
from deployment import DeploymentState, DeploymentStore
from dependencies import get_docker_tester
from main import app
from services import alerting

from test_review_phase1_regressions import REPO, env  # noqa: F401  (fixture)
from test_tasks import _setup, _to_running


def test_reconcile_leaves_a_sleeping_app_live(monkeypatch):
    store, client = _setup(monkeypatch, [])
    dep = store.create(REPO, owner_key="u")
    _to_running(store, dep)
    client.list_apps.return_value = [{"slug": dep.slug, "deployment_id": dep.id, "status": "sleeping"}]

    assert tasks.reconcile_apps.run()["marked_stopped"] == []
    assert store.get(dep.id).state == DeploymentState.RUNNING


def test_alert_sweep_skips_a_sleeping_app():
    db = Database("sqlite://")
    db.create_all()
    store, client = DeploymentStore(), MagicMock()
    dep = store.create(REPO, owner_key="u")
    dep.state = DeploymentState.LIVE
    client.list_apps.return_value = [{"deployment_id": dep.id, "status": "sleeping"}]

    alerting.run_scheduled_alert_sweep(deployment_store=store, docker_tester=client, database=db)
    client.app_metrics_history.assert_not_called()


def test_idle_policy_applies_to_the_owners_app_and_its_backend(env):  # noqa: F811
    alice, mallory = env.user("alice"), env.user("mallory")
    dep = env.store.create(REPO, owner_key=alice.owner)
    env.store.update(dep.id, deployment_result={"backend_slug": "demo-api"})
    client = MagicMock()
    client.list_apps.return_value = [{"slug": dep.slug, "status": "running"}, {"slug": "demo-api", "status": "running"}]
    app.dependency_overrides[get_docker_tester] = lambda: client

    url = f"/deployments/{dep.id}/idle-policy"
    assert env.client.put(url, json={"sleep_when_idle": True}, headers=mallory.headers).status_code in (403, 404)
    client.set_idle_policy.assert_not_called()

    resp = env.client.put(url, json={"sleep_when_idle": True}, headers=alice.headers)
    assert resp.status_code == 200, resp.text
    assert [c.args for c in client.set_idle_policy.call_args_list] == [(dep.slug, True), ("demo-api", True)]
    assert env.client.get(url, headers=alice.headers).json() == {
        "available": True, "sleep_when_idle": False, "sleeping": False,
    }
