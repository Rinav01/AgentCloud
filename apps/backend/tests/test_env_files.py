"""Layered env files (shared/env_files.py): .env, then .env.<AGENTCLOUD_MODE>, shell wins."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from shared import env_files  # noqa: E402


@pytest.fixture
def root(tmp_path: Path) -> Path:
    (tmp_path / ".env").write_text("SHARED=base\nURL=http://base\nONLY_BASE=1\n")
    (tmp_path / ".env.dev").write_text("URL=http://localhost:3100  # dev\nONLY_DEV=1\n")
    (tmp_path / ".env.prod").write_text("URL=https://prod.example.com\n")
    return tmp_path


def test_no_mode_reads_only_base(root):
    env: dict[str, str] = {}
    files = env_files.load_layered_env(root, env)
    assert files == [root / ".env"]
    assert env["URL"] == "http://base"
    assert "ONLY_DEV" not in env


@pytest.mark.parametrize("mode,url", [("dev", "http://localhost:3100"), ("prod", "https://prod.example.com")])
def test_overlay_wins_over_base(root, mode, url):
    env = {"AGENTCLOUD_MODE": mode}
    files = env_files.load_layered_env(root, env)
    assert files == [root / ".env", root / f".env.{mode}"]
    assert env["URL"] == url
    assert env["SHARED"] == "base"


def test_shell_wins_over_both(root):
    env = {"AGENTCLOUD_MODE": "dev", "URL": "http://from-shell"}
    env_files.load_layered_env(root, env)
    assert env["URL"] == "http://from-shell"


def test_missing_overlay_falls_back_to_base(root):
    (root / ".env.prod").unlink()
    env = {"AGENTCLOUD_MODE": "prod"}
    assert env_files.load_layered_env(root, env) == [root / ".env"]
    assert env["URL"] == "http://base"


def test_unknown_mode_is_an_error(root):
    with pytest.raises(ValueError, match="AGENTCLOUD_MODE"):
        env_files.load_layered_env(root, {"AGENTCLOUD_MODE": "production"})


def test_mode_is_case_insensitive(root):
    env = {"AGENTCLOUD_MODE": " DEV "}
    env_files.load_layered_env(root, env)
    assert env["URL"] == "http://localhost:3100"


def test_custom_base_file_uses_overlay_next_to_it(tmp_path):
    (tmp_path / "custom.env").write_text("URL=http://custom\n")
    (tmp_path / "custom.env.dev").write_text("URL=http://custom-dev\n")
    env = {"AGENTCLOUD_MODE": "dev", "AGENTCLOUD_ENV_FILE": str(tmp_path / "custom.env")}
    assert env_files.load_layered_env(tmp_path / "unused", env) == [
        tmp_path / "custom.env",
        tmp_path / "custom.env.dev",
    ]
    assert env["URL"] == "http://custom-dev"


def _cli(root: Path, *args: str, **extra: str) -> str:
    env = {k: v for k, v in os.environ.items() if k not in {"AGENTCLOUD_MODE", "URL", "SHARED"}}
    env.update({"AGENTCLOUD_ENV_FILE": str(root / ".env"), **extra})
    out = subprocess.run(
        [sys.executable, str(REPO_ROOT / "shared" / "env_files.py"), *args],
        env=env, capture_output=True, text=True, check=True,
    )
    return out.stdout.strip()


def test_cli_compose_files_and_get(root):
    assert _cli(root, "compose-files", AGENTCLOUD_MODE="dev") == f"{root / '.env'},{root / '.env.dev'}"
    assert _cli(root, "get", "URL", AGENTCLOUD_MODE="prod") == "https://prod.example.com"
    assert _cli(root, "get", "URL") == "http://base"


def test_cli_exports_are_shell_safe_and_skip_shell_values(root):
    (root / ".env.dev").write_text("TRICKY=it's $HOME; rm\n")
    out = _cli(root, "exports", AGENTCLOUD_MODE="dev", SHARED="from-shell")
    assert "export TRICKY='it'\"'\"'s $HOME; rm'" in out
    assert "SHARED" not in out


def test_repo_templates_split_cleanly():
    """No key may appear in both the shared template and an overlay, and the overlays carry the
    values that must differ per environment."""
    from dotenv import dotenv_values

    shared = set(dotenv_values(REPO_ROOT / ".env.example"))
    dev = set(dotenv_values(REPO_ROOT / ".env.dev.example"))
    prod = set(dotenv_values(REPO_ROOT / ".env.prod.example"))
    assert not shared & dev, f"keys in both .env.example and .env.dev.example: {sorted(shared & dev)}"
    assert not shared & prod, f"keys in both .env.example and .env.prod.example: {sorted(shared & prod)}"
    per_env = {
        "ENVIRONMENT", "FRONTEND_URL", "BACKEND_URL", "APPS_DOMAIN", "GITHUB_APP_ID", "GITHUB_CLIENT_SECRET",
        "GITHUB_LOGIN_CLIENT_ID", "POSTGRES_PASSWORD", "POSTGRES_DB", "DOCKER_TESTER_TOKEN",
        "SECRETS_ENCRYPTION_KEY", "SANDBOX_IMAGE", "HINDSIGHT_BANK_ID",
    }
    assert per_env <= dev and per_env <= prod


@pytest.mark.parametrize("template", [".env.example", ".env.dev.example", ".env.prod.example"])
def test_templates_have_no_comment_parsed_as_value(template):
    """python-dotenv reads `KEY=   # note` as the value "# note": comments must sit on their own line."""
    from dotenv import dotenv_values

    bad = [k for k, v in dotenv_values(REPO_ROOT / template).items() if v and v.lstrip().startswith("#")]
    assert not bad, f"{template}: move the trailing comment above {bad}"
