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

