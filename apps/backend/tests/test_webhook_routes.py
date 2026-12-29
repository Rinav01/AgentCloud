"""Tests for POST /github/webhook HMAC verification and push auto-deploy triggers."""

from __future__ import annotations

import hashlib
import hmac
import json
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

import main
from config import settings
from db import Database
from dependencies import get_deployment_store
from deployment import DeploymentState
from deployment_store_sql import PostgresDeploymentStore
from pipeline_queue import get_pipeline_queue


class _FakeQueue:
    def __init__(self):
        self.runs = []

    def enqueue_run(self, dep_id: str) -> None:
        self.runs.append(dep_id)


def _sign(secret: str, payload_bytes: bytes) -> str:
    return "sha256=" + hmac.new(secret.encode("utf-8"), payload_bytes, hashlib.sha256).hexdigest()


@pytest.fixture
def webhook_client(monkeypatch):
    db = Database("sqlite://")
    db.create_all()
    store = PostgresDeploymentStore(db)
    queue = _FakeQueue()
    main.app.dependency_overrides[get_deployment_store] = lambda: store
    main.app.dependency_overrides[get_pipeline_queue] = lambda: queue
    monkeypatch.setattr(settings, "GITHUB_WEBHOOK_SECRET", "whsec_test_123")
    client = TestClient(main.app)
    yield SimpleNamespace(client=client, store=store, queue=queue)
    main.app.dependency_overrides.clear()


def test_webhook_requires_valid_signature(webhook_client, monkeypatch):
    body = json.dumps({"zen": "keep calm"}).encode("utf-8")
    assert webhook_client.client.post(
        "/github/webhook",
        content=body,
        headers={"X-GitHub-Event": "ping"},
    ).status_code == 401

    assert webhook_client.client.post(
        "/github/webhook",
        content=body,
        headers={"X-GitHub-Event": "ping", "X-Hub-Signature-256": "sha256=deadbeef"},
    ).status_code == 401

    ok = webhook_client.client.post(
        "/github/webhook",
        content=body,
        headers={"X-GitHub-Event": "ping", "X-Hub-Signature-256": _sign("whsec_test_123", body)},
    )
    assert ok.status_code == 202
    assert ok.json() == {"status": "pong"}

    monkeypatch.setattr(settings, "GITHUB_WEBHOOK_SECRET", "")
    assert webhook_client.client.post(
        "/github/webhook",
        content=body,
        headers={"X-GitHub-Event": "ping", "X-Hub-Signature-256": "sha256=abc"},
    ).status_code == 503


def test_webhook_push_triggers_redeploy_on_default_branch(webhook_client):
    repo = {
        "id": 4242,
        "name": "demo",
        "full_name": "octo/demo",
        "clone_url": "https://github.com/octo/demo.git",
        "default_branch": "main",
    }
    dep = webhook_client.store.create(repo, owner_key="user:1", installation_id=7)
    S = DeploymentState
    for state in (S.CLONING, S.SCANNING, S.CONFIGURATION_READY, S.BUILDING, S.TESTING, S.PASSED, S.DEPLOYING, S.RUNNING):
        webhook_client.store.transition(dep.id, state)

    # Non-default branch is ignored
    feature_body = json.dumps({
        "ref": "refs/heads/feature/x",
        "after": "abcdef1234567890",
        "repository": repo,
    }).encode("utf-8")
    res_ignored = webhook_client.client.post(
        "/github/webhook",
        content=feature_body,
        headers={"X-GitHub-Event": "push", "X-Hub-Signature-256": _sign("whsec_test_123", feature_body)},
    )
    assert res_ignored.status_code == 202
    assert res_ignored.json()["status"] == "ignored"
    assert webhook_client.queue.runs == []

    # Default branch push triggers redeploy + updates commit SHA
    main_body = json.dumps({
        "ref": "refs/heads/main",
        "after": "newsha123456",
        "repository": repo,
    }).encode("utf-8")
    res_push = webhook_client.client.post(
        "/github/webhook",
        content=main_body,
        headers={"X-GitHub-Event": "push", "X-Hub-Signature-256": _sign("whsec_test_123", main_body)},
    )
    assert res_push.status_code == 202
    assert dep.id in res_push.json()["triggered_deployments"]
    assert webhook_client.queue.runs == [dep.id]
    assert webhook_client.store.get(dep.id).commit_sha == "newsha123456"



def _push(client, repo, sha="newsha123456", delivery=None):
    body = json.dumps({"ref": "refs/heads/main", "after": sha, "repository": repo}).encode("utf-8")
    headers = {"X-GitHub-Event": "push", "X-Hub-Signature-256": _sign("whsec_test_123", body)}
    if delivery:
        headers["X-GitHub-Delivery"] = delivery
    return client.post("/github/webhook", content=body, headers=headers)


def _live_app(ns, repo):
    dep = ns.store.create(repo, owner_key="user:1", installation_id=7)
    S = DeploymentState
    for state in (S.CLONING, S.SCANNING, S.CONFIGURATION_READY, S.BUILDING, S.TESTING, S.PASSED, S.DEPLOYING, S.RUNNING):
        ns.store.transition(dep.id, state)
    return dep


REPO = {"id": 4243, "name": "twice", "full_name": "octo/twice", "clone_url": "https://github.com/octo/twice.git", "default_branch": "main"}


def test_a_repeated_delivery_deploys_once(webhook_client):
    dep = _live_app(webhook_client, REPO)
    assert _push(webhook_client.client, REPO, delivery="d-1").json()["triggered_deployments"] == [dep.id]
    for state in (DeploymentState.CLONING, DeploymentState.ERROR):
        webhook_client.store.transition(dep.id, state)
    repeat = _push(webhook_client.client, REPO, delivery="d-1")
    assert repeat.status_code == 202 and repeat.json()["reason"] == "already_handled"
    assert webhook_client.queue.runs == [dep.id]
    _push(webhook_client.client, REPO, sha="newer", delivery="d-2")
    assert webhook_client.queue.runs == [dep.id, dep.id]


def test_a_failed_delivery_can_be_repeated(webhook_client, monkeypatch):
    dep = _live_app(webhook_client, REPO)
    client = TestClient(main.app, raise_server_exceptions=False)
    with monkeypatch.context() as broken:
        broken.setattr(webhook_client.store, "list_by_state", MagicMock(side_effect=RuntimeError("db")))
        assert _push(client, REPO, delivery="d-3").status_code == 500
    assert _push(client, REPO, delivery="d-3").json()["triggered_deployments"] == [dep.id]


def test_an_unsigned_request_cannot_use_up_a_delivery(webhook_client):
    dep = _live_app(webhook_client, REPO)
    headers = {"X-GitHub-Event": "push", "X-GitHub-Delivery": "d-4", "X-Hub-Signature-256": "sha256=bad"}
    assert webhook_client.client.post("/github/webhook", content=b"{}", headers=headers).status_code == 401
    assert _push(webhook_client.client, REPO, delivery="d-4").json()["triggered_deployments"] == [dep.id]


def test_a_push_during_a_build_does_not_start_a_second_app(webhook_client, monkeypatch):
    """The durable store lists the same app. It must not be copied while the first is being built."""
    dep = webhook_client.store.create(REPO, owner_key="user:1", installation_id=7)
    durable = MagicMock()
    durable.list_all.return_value = [
        SimpleNamespace(id=dep.id, repository=REPO, owner_key="user:1", requires_manual_approval=False)
    ]
    monkeypatch.setattr("routers.webhook_routes.get_durable_deployment_store", lambda: durable)
    assert _push(webhook_client.client, REPO).json()["triggered_deployments"] == []
    durable.create.assert_not_called()


def test_list_for_owner_returns_only_that_owner(webhook_client):
    store = webhook_client.store
    mine = store.create(REPO, owner_key="user:1")
    store.create(REPO, owner_key="user:2")
    store.create(REPO, owner_key="user:11")
    assert [d.id for d in store.list_for_owner("user:1")] == [mine.id]
    assert store.list_for_owner("user:nobody") == []
