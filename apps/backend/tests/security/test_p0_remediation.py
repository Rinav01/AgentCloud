"""Regression tests for Phase 1 (P0) production security remediation."""

from __future__ import annotations

import asyncio
import hashlib
import inspect
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parents[4]
BACKEND_DIR = REPO_ROOT / "apps" / "backend"
DOCKER_TESTER_SRC = REPO_ROOT / "services" / "docker-tester" / "src"


def test_p0_1_orchestrate_rejects_unlinked_installation_id():
    from main import app
    from session_auth import get_current_session
    from stores import SessionRecord

    attacker_session = SessionRecord(
        id="sess-attacker",
        installation_id=0,
        github_login="attacker",
        owner_key_override=f"user:{uuid.uuid4()}",
        role="user",
    )

    app.dependency_overrides[get_current_session] = lambda: attacker_session
    try:
        with patch("deployment_routes.get_linked_installation_ids", return_value=set()), \
             patch("deployment_routes.get_installation_token", new_callable=AsyncMock) as mock_mint:
            client = TestClient(app)
            resp = client.post(
                "/deployments/orchestrate",
                json={
                    "repository": {
                        "id": 9999,
                        "name": "victim-private-repo",
                        "full_name": "victim-org/victim-private-repo",
                        "clone_url": "https://github.com/victim-org/victim-private-repo.git",
                        "installation_id": 777777,
                    },
                    "access_token": "dummy-token",
                },
            )
            assert resp.status_code == 403
            mock_mint.assert_not_called()
    finally:
        app.dependency_overrides.pop(get_current_session, None)


def test_p0_3_dockerfiles_copy_guardrails_and_agents_load_it():
    backend_df = (REPO_ROOT / "infrastructure" / "docker" / "backend.Dockerfile").read_text(encoding="utf-8")
    tester_df = (REPO_ROOT / "infrastructure" / "docker" / "docker-tester.Dockerfile").read_text(encoding="utf-8")

    assert "COPY guardrails guardrails" in backend_df
    assert "/app:" in backend_df
    assert "COPY guardrails guardrails" in tester_df
    assert "/app:" in tester_df

    repo_scanner = REPO_ROOT / "services" / "repo-scanner"
    if str(repo_scanner) not in sys.path:
        sys.path.insert(0, str(repo_scanner))
    if str(REPO_ROOT) not in sys.path:
        sys.path.insert(0, str(REPO_ROOT))

    from agent import remediation_agent
    assert remediation_agent.default_policy_engine is not None
    assert remediation_agent.default_redactor is not None


def test_p0_4_no_pickle_in_deployment_db_store():
    import deployment_db_store

    assert not hasattr(deployment_db_store, "migrate_legacy_pickle_to_sql")
    src = inspect.getsource(deployment_db_store)
    assert "pickle.load" not in src
    assert "import pickle" not in src


@pytest.mark.parametrize(
    "bad_url",
    [
        "file:///etc/passwd",
        "ext::sh -c id% >&2",
        "--upload-pack=touch /tmp/pwn",
        "https://evil.com/org/repo.git",
        "https://user:pass@github.com/org/repo.git",
        "https://github.com/org/../etc/passwd",
        "http://github.com/org/repo.git",
    ],
)
def test_p0_5_validate_clone_url_blocks_unsafe_urls(bad_url: str):
    from github_clone import validate_clone_url

    with pytest.raises(ValueError):
        validate_clone_url(bad_url)


def test_p0_5_validate_clone_url_allows_clean_github_https():
    from github_clone import validate_clone_url

    assert validate_clone_url("https://github.com/org/my-repo.git") == "https://github.com/org/my-repo.git"
    assert validate_clone_url("https://github.com/org/my-repo/") == "https://github.com/org/my-repo"


def test_p0_5_real_analyzer_blocks_traversal_and_flag_revision():
    from adapters.contracts import PermanentServiceError
    from adapters.service_adapters import RealAnalyzerAdapter

    adapter = RealAnalyzerAdapter(access_token="")

    with pytest.raises(PermanentServiceError):
        asyncio.run(
            adapter.scan_repository(
                {"name": "..", "clone_url": "https://github.com/org/repo.git"},
            )
        )

    with patch("adapters.service_adapters.clone_private_repo", return_value=Path("/tmp")):
        with pytest.raises(PermanentServiceError):
            asyncio.run(
                adapter.scan_repository(
                    {"name": "repo", "clone_url": "https://github.com/org/repo.git"},
                    target_revision="--upload-pack=id",
                )
            )


def test_p0_6_no_host_gateway_and_hardened_migrate():
    if str(DOCKER_TESTER_SRC) not in sys.path:
        sys.path.insert(0, str(DOCKER_TESTER_SRC))

    from app_runtime import DatabaseProvisioner, rewrite_container_urls
    from settings import TesterSettings

    env, rewrites, needs_gw = rewrite_container_urls(
        {"DATABASE_URL": "postgresql://u:p@127.0.0.1:5432/db", "REDIS_HOST": "localhost"},
        client=None,
    )
    assert needs_gw is False
    assert "host.docker.internal" not in env["DATABASE_URL"]
    assert env["REDIS_HOST"] == "localhost"
    assert rewrites == []

    fake_client = MagicMock()
    fake_cnt = MagicMock()
    fake_cnt.wait.return_value = {"StatusCode": 0}
    fake_cnt.logs.return_value = b"ok"
    fake_client.containers.run.return_value = fake_cnt

    prov = DatabaseProvisioner(lambda: fake_client, TesterSettings())

    # Rejects shell injection in seed_command
    with pytest.raises(ValueError):
        prov.migrate(
            deployment_id="dep-1",
            image="user-img:latest",
            database_url="postgresql://u:p@db:5432/app",
            seed_command="node seed.js; id",
        )

    # Rejects unallowed executable in seed_command
    with pytest.raises(ValueError):
        prov.migrate(
            deployment_id="dep-1",
            image="user-img:latest",
            database_url="postgresql://u:p@db:5432/app",
            seed_command="curl http://169.254.169.254",
        )

    # Hardened container kwargs applied & no extra_hosts
    prov.migrate(
        deployment_id="dep-1",
        image="user-img:latest",
        database_url="postgresql://u:p@db:5432/app",
        db_network="agc-db-1",
    )
    _, kwargs = fake_client.containers.run.call_args
    assert "extra_hosts" not in kwargs
    assert kwargs["cap_drop"] == ["ALL"]
    assert "no-new-privileges:true" in kwargs["security_opt"]
    assert kwargs["nano_cpus"] > 0
    assert kwargs.get("user")


def test_p0_7_environment_normalization_and_single_use_reset_token(monkeypatch):
    from config import Settings
    from core.security import create_access_token, hash_password
    from routers.auth_routes import forgot_password, reset_password
    from schemas.auth import ForgotPasswordRequest, ResetPasswordRequest

    s = Settings()
    s.ENVIRONMENT = " Production "
    assert s.is_production is True
    s.ENVIRONMENT = "staging"
    assert s.is_production is False

    # Fake async DB session with a user
    user_id = uuid.uuid4()
    initial_hash = hash_password("InitialPass123!")
    fake_user = SimpleNamespace(id=user_id, email="victim@example.com", hashed_password=initial_hash, is_active=True)

    fake_result = MagicMock()
    fake_result.scalar_one_or_none.return_value = fake_user
    fake_db = AsyncMock()
    fake_db.execute.return_value = fake_result

    # 1. forgot-password must NEVER return reset_token or reset_url (even in development)
    from fastapi import BackgroundTasks
    from config import settings

    monkeypatch.setattr(settings, "SMTP_HOST", "smtp.example.com")
    resp = asyncio.run(
        forgot_password(ForgotPasswordRequest(email="victim@example.com"), BackgroundTasks(), fake_db)
    )
    assert resp.reset_token is None
    assert resp.reset_url is None

    # 2. Single-use reset token bound to password hash fingerprint
    pwh = hashlib.sha256(initial_hash.encode("utf-8")).hexdigest()[:16]
    token = create_access_token(
        subject=str(user_id),
        extra_claims={"purpose": "password_reset", "email": "victim@example.com", "pwh": pwh},
    )

    ok = asyncio.run(reset_password(ResetPasswordRequest(token=token, new_password="NewPassword123!"), fake_db))
    assert "successfully reset" in ok.message.lower()

    # 3. Replaying the same reset token must fail with 400
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(reset_password(ResetPasswordRequest(token=token, new_password="AnotherPassword123!"), fake_db))
    assert exc_info.value.status_code == 400
