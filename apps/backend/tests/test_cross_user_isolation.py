from __future__ import annotations

import uuid
from fastapi.testclient import TestClient

from dependencies import get_database, get_session_store
from main import app


def _register_user(client: TestClient, email: str, password: str = "DemoPass123!") -> str:
    res = client.post(
        "/api/auth/register",
        json={"email": email, "username": email.split("@")[0], "password": password},
    )
    assert res.status_code in (200, 201), res.text
    login = client.post("/api/auth/login", json={"email": email, "password": password})
    assert login.status_code == 200, login.text
    return login.json()["access_token"]


def test_demo_deployment_is_isolated_between_users():
    client = TestClient(app)
    suffix = uuid.uuid4().hex[:8]
    token_a = _register_user(client, f"iso_a_{suffix}@example.com")
    token_b = _register_user(client, f"iso_b_{suffix}@example.com")

    # User A orchestrates a demo repo
    orch = client.post(
        "/deployments/orchestrate",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "repository": {"full_name": "agentcloud/demo-fastapi"},
            "access_token": "dummy-token",
            "target_revision": "main",
            "require_manual_approval": False,
        },
    )
    assert orch.status_code == 202, orch.text
    dep_id = orch.json()["deployment_id"]

    # User A can see their own deployment
    list_a = client.get("/deployments", headers={"Authorization": f"Bearer {token_a}"})
    assert list_a.status_code == 200
    ids_a = [d["id"] for d in list_a.json()["deployments"]]
    assert dep_id in ids_a

    get_a = client.get(f"/deployments/{dep_id}", headers={"Authorization": f"Bearer {token_a}"})
    assert get_a.status_code == 200

    # User B must NOT see User A's deployment in list or direct fetch
    list_b = client.get("/deployments", headers={"Authorization": f"Bearer {token_b}"})
    assert list_b.status_code == 200
    ids_b = [d["id"] for d in list_b.json()["deployments"]]
    assert dep_id not in ids_b

    for path in (
        f"/deployments/{dep_id}",
        f"/deployments/{dep_id}/secrets",
        f"/remediate/{dep_id}/result",
    ):
        resp = client.get(path, headers={"Authorization": f"Bearer {token_b}"})
        assert resp.status_code == 404, f"Expected 404 for {path}, got {resp.status_code}"

    # User C with an active GitHubConnection (166511117) must also NOT see User A's demo deployment
    token_c = _register_user(client, f"iso_c_{suffix}@example.com")
    from models.github_connection import GitHubConnection
    from models.user import User
    from sqlalchemy import select

    db = get_database()
    with db.session() as s:
        user_c = s.execute(select(User).where(User.email == f"iso_c_{suffix}@example.com")).scalar_one()
        s.add(
            GitHubConnection(
                id=uuid.uuid4(),
                user_id=user_c.id,
                github_user_id=999000 + int(suffix[:4], 16),
                installation_id=166511117,
                account_login="gh-user-c",
                account_id=888000 + int(suffix[:4], 16),
                account_type="User",
                is_active=True,
            )
        )
        s.commit()

    list_c = client.get(
        "/deployments",
        headers={"Authorization": f"Bearer {token_c}"},
    )
    assert list_c.status_code == 200
    ids_c = [d["id"] for d in list_c.json()["deployments"]]
    assert dep_id not in ids_c

    get_c = client.get(
        f"/deployments/{dep_id}",
        headers={"Authorization": f"Bearer {token_c}"},
    )
    assert get_c.status_code == 404


def test_secret_test_connection_blocks_ssrf_targets():
    client = TestClient(app)
    suffix = uuid.uuid4().hex[:8]
    token = _register_user(client, f"ssrf_{suffix}@example.com")

    orch = client.post(
        "/deployments/orchestrate",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "repository": {"full_name": "agentcloud/demo-fastapi"},
            "access_token": "dummy-token",
            "target_revision": "main",
            "require_manual_approval": False,
        },
    )
    assert orch.status_code == 202, orch.text
    dep_id = orch.json()["deployment_id"]

    for target_url in (
        "postgresql://user:pass@127.0.0.1:5432/db",
        "postgresql://user:pass@localhost:6379/db",
        "postgresql://user:pass@169.254.169.254:80/latest",
        "redis://10.0.0.1:6379/0",
    ):
        resp = client.post(
            f"/deployments/{dep_id}/secrets/test-connection",
            headers={"Authorization": f"Bearer {token}"},
            json={"key": "DATABASE_URL", "value": target_url},
        )
        assert resp.status_code == 400, f"Expected 400 for {target_url}, got {resp.status_code}: {resp.text}"
        assert "not allowed" in resp.json().get("detail", "").lower()
