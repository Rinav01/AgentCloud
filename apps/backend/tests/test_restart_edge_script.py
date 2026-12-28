"""scripts/restart-edge.sh must never replace live containers that belong to another folder."""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]


@pytest.fixture
def edge(tmp_path):
    """Run the script from a throwaway checkout, with a fake ``docker`` that says where the live stack runs."""
    repo, fakes, calls = tmp_path / "repo", tmp_path / "bin", tmp_path / "calls"
    for name in ("scripts/restart-edge.sh", "scripts/check-prod-target.sh", "scripts/lib/env-files.sh", "shared/env_files.py"):
        (repo / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(ROOT / name, repo / name)
    (repo / ".env").write_text("APPS_DOMAIN=apps.example.com\nAPPS_SCHEME=https\n")

    def script(path: Path, body: str) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f"#!/bin/bash\n{body}\n")
        path.chmod(0o755)

    script(repo / ".venv/bin/python", f'exec "{sys.executable}" "$@"')
    script(fakes / "curl", "echo 000")
    script(fakes / "sleep", "")

    def run(live_folder: Path | str, *args: str, **env: str) -> tuple[subprocess.CompletedProcess, str]:
        calls.write_text("")
        live = f"agentcloud-app-router-1|{live_folder}|{live_folder}/docker-compose.yml"
        script(fakes / "docker", f'''echo "$*" >> "{calls}"
case "$*" in "ps --filter label=com.docker.compose.project=agentcloud "*) echo "{live}";; esac''')
        result = subprocess.run(
            ["bash", str(repo / "scripts/restart-edge.sh"), *args], capture_output=True, text=True, timeout=30,
            env={"PATH": f"{fakes}:/usr/bin:/bin", "HOME": str(tmp_path), **env},
        )
        return result, calls.read_text()

    run.repo = repo
    return run


def test_refuses_when_the_live_stack_runs_from_another_folder(edge):
    result, calls = edge("/srv/live")
    assert result.returncode == 1
    assert "STOP" in result.stderr and "/srv/live/docker-compose.yml" in result.stderr
    assert "compose" not in calls.replace("com.docker.compose", ""), "nothing may be built or replaced"


def test_runs_in_the_folder_the_live_stack_belongs_to(edge):
    _, calls = edge(edge.repo)
    assert "compose build sandbox-image docker-tester app-router" in calls
    assert "compose up -d --force-recreate app-router traefik" in calls


def test_planned_move_and_verify_are_not_blocked(edge):
    _, calls = edge("/srv/live", AGENTCLOUD_REPLACE_RUNNING="1")
    assert "compose up -d --force-recreate docker-tester" in calls

    result, calls = edge("/srv/live", "--verify")
    assert "== verification" in result.stdout and "STOP" not in result.stderr
    assert "compose up" not in calls
