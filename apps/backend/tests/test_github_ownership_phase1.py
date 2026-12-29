"""Phase 1 tests: OAuth state CSRF/replay, forged installation_id, verified-email linking, and org-level ownership."""

from __future__ import annotations

import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from config import settings  # noqa: E402
from db import Base  # noqa: E402
from db_models import DeploymentRow, OAuthStateRow  # noqa: E402
from github_linking import (  # noqa: E402
    consume_oauth_state,
    create_oauth_state,
    resolve_or_link_github_user,
    upsert_github_connections,
)
from main import app  # noqa: E402
from models.github_connection import GitHubConnection  # noqa: E402
from models.user import User  # noqa: E402
import repo_access  # noqa: E402
from tests.fake_github import FakeGitHub  # noqa: E402
from session_auth import accessible_owner_keys, owns_deployment  # noqa: E402
from deployment_store_sql import PostgresDeploymentStore  # noqa: E402
from stores import SessionRecord  # noqa: E402


class _TestDB:
    def __init__(self, tmp_path: Path):
        self.engine = create_engine(f"sqlite:///{tmp_path / 'phase1.db'}", connect_args={"check_same_thread": False})
        self._Session = sessionmaker(bind=self.engine, expire_on_commit=False)
        Base.metadata.create_all(self.engine)
        User.__table__.create(self.engine, checkfirst=True)
        GitHubConnection.__table__.create(self.engine, checkfirst=True)

    def session(self):
        return self._Session()


def test_oauth_state_single_use_and_mismatch_rejected(tmp_path):
    db = _TestDB(tmp_path)
    state = create_oauth_state(db, user_id="u-1")
    assert "." in state

    # Mismatch cookie vs query state -> rejected, does not consume
    ok_bad, _ = consume_oauth_state(db, state, "wrong.cookie")
    assert ok_bad is False

    # Valid state -> consumed once and returns bound user_id
    ok1, uid1 = consume_oauth_state(db, state, state)
    assert ok1 is True
    assert uid1 == "u-1"

    # Replay -> rejected
    ok2, _ = consume_oauth_state(db, state, state)
    assert ok2 is False


def test_unverified_email_no_auto_link_and_idempotent_github_signin(tmp_path):
    db = _TestDB(tmp_path)
    uid = uuid.uuid4()
    with db.session() as s:
        s.add(User(id=uid, email="alice@example.com", email_verified=False, username="alice", hashed_password="h"))
        s.commit()

    # Local user has email_verified=False -> must NOT auto-link
    user, needs_link = resolve_or_link_github_user(
        db,
        github_user_id=999001,
        github_login="alice-gh",
        github_verified_email="alice@example.com",
        bound_user_id=None,
    )
    assert user is None
    assert needs_link is True

    # GitHub-only sign-in (new user) keyed on numeric github_user_id -> no duplicates on repeat login
    u1, nl1 = resolve_or_link_github_user(
        db,
        github_user_id=888001,
        github_login="bob-gh",
        github_verified_email=None,
        bound_user_id=None,
    )
    u2, nl2 = resolve_or_link_github_user(
        db,
        github_user_id=888001,
        github_login="bob-gh",
        github_verified_email=None,
        bound_user_id=None,
    )
    assert nl1 is False and nl2 is False
    assert u1.id == u2.id


def test_forged_installation_id_rejected_by_callback(tmp_path, monkeypatch):
    db = _TestDB(tmp_path)
    monkeypatch.setattr(settings, "GITHUB_CLIENT_ID", "cid")
    monkeypatch.setattr(settings, "GITHUB_CLIENT_SECRET", "csec")

    state = create_oauth_state(db, user_id=None)

    with (
        patch("main.get_database", return_value=db),
        patch("main.exchange_oauth_code", new=AsyncMock(return_value="gho_fake_user_token")),
        patch("main.get_authenticated_user", new=AsyncMock(return_value={"id": 4242, "login": "mallory"})),
        patch("github_auth.get_verified_primary_email", new=AsyncMock(return_value=None)),
        patch(
            "github_auth.get_authenticated_user_installations",
            new=AsyncMock(return_value=[{"id": 1111, "account": {"id": 1, "login": "mallory", "type": "User"}}]),
        ),
    ):
        client = TestClient(app)
        client.cookies.set("agentcloud_oauth_state", state)
        resp = client.get(
            "/github/callback",
            params={"code": "oauth-code", "state": state, "installation_id": 999999},
            follow_redirects=False,
        )
        assert resp.status_code == 302
        assert "installation_not_accessible" in resp.headers["location"]

    with db.session() as s:
        rows = s.execute(select(GitHubConnection)).scalars().all()
        assert rows == []


def test_org_multi_user_shared_installation_and_cross_user_isolation(tmp_path, monkeypatch):
    fake = FakeGitHub()  # both colleagues may read the private repository
    fake.repos[163588437] = [fake.repo(5001, "acme-org/paypal")]
    fake.users = {101: "alice", 102: "bob"}
    fake.permissions = {("acme-org/paypal", "alice"): "admin", ("acme-org/paypal", "bob"): "read"}
    monkeypatch.setattr("github_auth._call", fake.call)
    monkeypatch.setattr("github_auth.fetch_installation_token", fake.sync_token)
    repo_access.clear_cache()
    db = _TestDB(tmp_path)
    u_alice = uuid.uuid4()
    u_bob = uuid.uuid4()
    u_eve = uuid.uuid4()
    with db.session() as s:
        s.add_all([
            User(id=u_alice, email="alice@org.com", email_verified=True, username="alice_org", hashed_password="h"),
            User(id=u_bob, email="bob@org.com", email_verified=True, username="bob_org", hashed_password="h"),
            User(id=u_eve, email="eve@other.com", email_verified=True, username="eve_other", hashed_password="h"),
        ])
        s.commit()

    inst_payload = [{"id": 163588437, "account": {"id": 500, "login": "acme-org", "type": "Organization"}, "permissions": {}}]
    upsert_github_connections(db, user_id=u_alice, github_user_id=101, installations=inst_payload, user_token="tok-a")
    upsert_github_connections(db, user_id=u_bob, github_user_id=102, installations=inst_payload, user_token="tok-b")
    # Repeat upsert is idempotent
    upsert_github_connections(db, user_id=u_bob, github_user_id=102, installations=inst_payload, user_token="tok-b2")

    with db.session() as s:
        conns = s.execute(select(GitHubConnection)).scalars().all()
        assert len(conns) == 2

    from models.project import Project
    Project.__table__.create(db.engine, checkfirst=True)
    store = PostgresDeploymentStore(db)
    created = store.create(
        {"id": 5001, "name": "paypal", "full_name": "acme-org/paypal"},
        owner_key="installation:163588437",
        installation_id=163588437,
    )
    dep = store.get(created.id)
    assert dep is not None
    assert dep.owner_key == "installation:163588437"  # preserved, never rewritten

    sess_alice = SessionRecord(id="s-a", installation_id=0, github_login="alice", owner_key_override=f"user:{u_alice}")
    sess_bob = SessionRecord(id="s-b", installation_id=0, github_login="bob", owner_key_override=f"user:{u_bob}")
    sess_eve = SessionRecord(id="s-e", installation_id=0, github_login="eve", owner_key_override=f"user:{u_eve}")

    assert "installation:163588437" in accessible_owner_keys(sess_alice, db=db)
    assert "installation:163588437" in accessible_owner_keys(sess_bob, db=db)
    assert "installation:163588437" not in accessible_owner_keys(sess_eve, db=db)

    assert owns_deployment(sess_alice, dep, db=db) is True
    assert owns_deployment(sess_bob, dep, db=db) is True
    assert owns_deployment(sess_eve, dep, db=db) is False


def test_link_on_connect_callback_creates_connection_and_session(tmp_path, monkeypatch):
    db = _TestDB(tmp_path)
    uid = uuid.uuid4()
    with db.session() as s:
        s.add(User(id=uid, email="dev@example.com", email_verified=False, username="dev_local", hashed_password="h"))
        s.commit()

    monkeypatch.setattr(settings, "GITHUB_CLIENT_ID", "cid")
    monkeypatch.setattr(settings, "GITHUB_CLIENT_SECRET", "csec")

    state = create_oauth_state(db, user_id=str(uid))

    with (
        patch("main.get_database", return_value=db),
        patch("main.exchange_oauth_code", new=AsyncMock(return_value="gho_good_token")),
        patch("main.get_authenticated_user", new=AsyncMock(return_value={"id": 777111, "login": "dev-gh"})),
        patch("main.get_installation_token", new=AsyncMock(return_value={"token": "ghs_inst"})),
        patch("github_auth.get_verified_primary_email", new=AsyncMock(return_value="dev@example.com")),
        patch(
            "github_auth.get_authenticated_user_installations",
            new=AsyncMock(return_value=[{"id": 555222, "account": {"id": 10, "login": "dev-gh", "type": "User"}}]),
        ),
    ):
        client = TestClient(app)
        client.cookies.set("agentcloud_oauth_state", state)
        resp = client.get(
            "/github/callback",
            params={"code": "oauth-code", "state": state, "installation_id": 555222},
            follow_redirects=False,
        )
        assert resp.status_code == 302
        assert "github_connected=true" in resp.headers["location"]

    with db.session() as s:
        conn = s.execute(select(GitHubConnection)).scalar_one()
        assert conn.user_id == uid
        assert conn.installation_id == 555222
        assert conn.verified_at is not None
        u = s.execute(select(User).where(User.id == uid)).scalar_one()
        assert u.github_user_id == 777111


def test_callback_without_code_chains_to_oauth_authorize(tmp_path, monkeypatch):
    db = _TestDB(tmp_path)
    monkeypatch.setattr(settings, "GITHUB_CLIENT_ID", "cid")
    monkeypatch.setattr(settings, "GITHUB_CLIENT_SECRET", "csec")
    state = create_oauth_state(db, user_id=None)

    with patch("main.get_database", return_value=db):
        client = TestClient(app)
        client.cookies.set("agentcloud_oauth_state", state)
        resp = client.get(
            "/github/callback",
            params={"state": state, "installation_id": 163588437, "setup_action": "update"},
            follow_redirects=False,
        )
        assert resp.status_code == 302
        loc = resp.headers["location"]
        assert "/login/oauth/authorize" in loc
        assert "redirect_uri" not in loc
        assert resp.cookies.get("agentcloud_oauth_retry") == "1"


def test_reclaim_github_link_from_inactive_and_explicit_active(tmp_path):
    import pytest
    from github_linking import is_reclaim_state, unlink_github_for_user

    db = _TestDB(tmp_path)
    old_uid = uuid.uuid4()
    new_uid = uuid.uuid4()
    shadow_uid = uuid.uuid4()

    with db.session() as s:
        s.add(User(id=old_uid, email="old@example.com", username="old_user", github_user_id=990011, is_active=True))
        s.add(User(id=new_uid, email="new@example.com", username="new_user", is_active=True))
        s.add(User(id=shadow_uid, email="abc@session.agentcloud.local", username="shadow", github_user_id=990022, is_active=True))
        s.add(
            GitHubConnection(
                id=uuid.uuid4(),
                user_id=old_uid,
                github_user_id=990011,
                installation_id=444555,
                account_login="octo",
                account_id=990011,
                account_type="User",
                is_active=True,
            )
        )
        s.commit()

    # 1. Active other user without allow_reclaim -> raises ValueError
    with pytest.raises(ValueError, match="already linked"):
        resolve_or_link_github_user(
            db,
            github_user_id=990011,
            github_login="octo",
            github_verified_email=None,
            bound_user_id=str(new_uid),
            allow_reclaim=False,
        )

    # 2. Explicit reclaim=True -> transfers link cleanly and removes old user's connection
    linked, needs_pw = resolve_or_link_github_user(
        db,
        github_user_id=990011,
        github_login="octo",
        github_verified_email=None,
        bound_user_id=str(new_uid),
        allow_reclaim=True,
    )
    assert needs_pw is False
    assert linked is not None and linked.id == new_uid
    with db.session() as s:
        assert s.execute(select(User).where(User.id == old_uid)).scalar_one().github_user_id is None
        assert s.execute(select(User).where(User.id == new_uid)).scalar_one().github_user_id == 990011
        assert s.execute(select(GitHubConnection).where(GitHubConnection.user_id == old_uid)).scalar_one_or_none() is None

    # 3. Unlink helper clears github_user_id and connections
    res = unlink_github_for_user(db, new_uid)
    assert res["unlinked"] is True
    assert res["previous_github_user_id"] == 990011
    with db.session() as s:
        assert s.execute(select(User).where(User.id == new_uid)).scalar_one().github_user_id is None

    # 4. Synthetic @session.agentcloud.local user is auto-reclaimed even with allow_reclaim=False
    linked2, _ = resolve_or_link_github_user(
        db,
        github_user_id=990022,
        github_login="shadowgh",
        github_verified_email=None,
        bound_user_id=str(new_uid),
        allow_reclaim=False,
    )
    assert linked2 is not None and linked2.id == new_uid

    # 5. Reclaim flag is bound to signed single-use OAuth state
    reclaim_state = create_oauth_state(db, user_id=str(new_uid), reclaim=True)
    normal_state = create_oauth_state(db, user_id=str(new_uid), reclaim=False)
    assert is_reclaim_state(reclaim_state) is True
    assert is_reclaim_state(normal_state) is False
    ok, bound = consume_oauth_state(db, reclaim_state, reclaim_state)
    assert ok is True and bound == str(new_uid)
