"""One bell-menu message when a deployment goes live, fails or waits for the user."""

import uuid

import pytest

from db import Database
from deployment import DeploymentState as S
from deployment_store_sql import PostgresDeploymentStore
from models.user import User
from notifications import list_notifications


@pytest.fixture
def started():
    db = Database("sqlite://")
    db.create_all()
    uid = uuid.uuid4()
    with db.session() as s:
        s.add(User(id=uid, email="a@example.com", username="asha"))
        s.commit()
    store = PostgresDeploymentStore(db)
    app = store.create({"name": "shop", "full_name": "asha/shop"}, owner_key=f"user:{uid}")
    return store, app.id, lambda: list_notifications(db, str(uid))["notifications"]


def _go(store, app_id, *states, error=None):
    for state in states:
        store.transition(app_id, state, error=error if state is states[-1] else None)


TO_BUILD = (S.CLONING, S.SCANNING, S.CONFIGURATION_READY, S.BUILDING)


def test_going_live_sends_one_message(started):
    store, app_id, messages = started
    _go(store, app_id, *TO_BUILD, S.DEPLOYING, S.HEALTH_CHECKING, S.RUNNING)
    (message,) = messages()
    assert message["title"] == "shop is live"
    assert message["href"] == f"/projects/{app_id}/live"


def test_stopping_and_starting_by_hand_is_not_a_new_deployment(started):
    store, app_id, messages = started
    _go(store, app_id, *TO_BUILD, S.DEPLOYING, S.RUNNING, S.STOPPED, S.RUNNING)
    assert len(messages()) == 1


def test_a_failure_says_why(started):
    store, app_id, messages = started
    _go(store, app_id, *TO_BUILD, S.FAILED, error="Missing module flask\nlong log")
    (message,) = messages()
    assert (message["kind"], message["title"], message["body"]) == (
        "error", "shop failed to deploy", "Missing module flask",
    )


@pytest.mark.parametrize("state, title", [(S.AWAITING_SECRETS, "shop needs settings"), (S.AWAITING_APPROVAL, "shop needs your approval")])
def test_waiting_for_the_user_sends_a_message(started, state, title):
    store, app_id, messages = started
    steps = (S.REMEDIATING, state) if state is S.AWAITING_APPROVAL else (state,)
    _go(store, app_id, S.CLONING, S.SCANNING, S.CONFIGURATION_READY, *steps)
    assert [m["title"] for m in messages()] == [title]


def test_cancelling_yourself_sends_nothing(started):
    store, app_id, messages = started
    _go(store, app_id, S.CLONING, S.ERROR, error="Deployment cancelled by user")
    assert messages() == []


def test_a_broken_notification_does_not_stop_the_deployment(started, monkeypatch):
    store, app_id, _ = started
    monkeypatch.setattr("notifications.create_notification", lambda *a, **k: 1 / 0)
    _go(store, app_id, S.CLONING, S.ERROR, error="boom")
    assert store.get(app_id).state == S.ERROR
