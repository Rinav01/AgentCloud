"""`make prod-up` must not replace a production stack that runs from another folder."""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]
SCRIPT = ROOT / "scripts" / "check-prod-target.sh"
PROD = f"{ROOT}/docker-compose.prod.yml"


@pytest.fixture
def check(tmp_path):
    """Run the guard with a fake ``docker`` that lists the given containers."""

    def run(lines: list[str], *, docker_exit: int = 0, **env: str) -> subprocess.CompletedProcess:
        (tmp_path / "ps.txt").write_text("".join(f"{line}\n" for line in lines))
        fake = tmp_path / "docker"
        fake.write_text(
            f'#!/bin/sh\necho "$@" >> "{tmp_path}/calls"\ncat "{tmp_path}/ps.txt"\nexit {docker_exit}\n'
        )
        fake.chmod(0o755)
        base = {k: v for k, v in os.environ.items() if k not in ("COMPOSE_PROJECT_NAME", "AGENTCLOUD_REPLACE_RUNNING")}
        full_env = {**base, "PATH": f"{tmp_path}:{os.environ['PATH']}", "COMPOSE_PROJECT_NAME": "agentcloud", **env}
        result = subprocess.run(["bash", str(SCRIPT)], env=full_env, capture_output=True, text=True, timeout=30)
        calls = (tmp_path / "calls").read_text().splitlines()
        assert all(call.startswith("ps ") for call in calls), "the guard must only read"
        return result

    return run


def test_allows_when_nothing_is_running(check):
    assert check([]).returncode == 0


def test_allows_the_same_folder_and_file(check):
    assert check([f"agentcloud-postgres-1|{ROOT}|{PROD}"]).returncode == 0


@pytest.mark.parametrize("folder,compose_file", [
    ("/srv/live/AgentCloud", "/srv/live/AgentCloud/docker-compose.yml"),
    (str(ROOT), f"{ROOT}/docker-compose.yml"),
])
def test_refuses_another_folder_or_compose_file(check, folder, compose_file):
    result = check([f"agentcloud-redis-1|{ROOT}|{PROD}", f"agentcloud-postgres-1|{folder}|{compose_file}"])
    assert result.returncode == 1
    assert "agentcloud-postgres-1" in result.stderr and compose_file in result.stderr
    assert "agentcloud-redis-1" not in result.stderr
    assert "Nothing was changed" in result.stderr


def test_ignores_build_sandboxes(check):
    """A sandbox has the project label from its image, but no folder: it must not block (or hide) anything."""
    sandbox = "sbx-cnt-sbx-1||"
    assert check([sandbox, f"agentcloud-postgres-1|{ROOT}|{PROD}"]).returncode == 0
    result = check([sandbox, "agentcloud-postgres-1|/srv/live|/srv/live/docker-compose.yml"])
    assert result.returncode == 1
    assert "agentcloud-postgres-1" in result.stderr and "sbx-cnt" not in result.stderr


def test_refuses_when_docker_cannot_be_checked(check):
    assert check([], docker_exit=1).returncode == 1


def test_planned_move_can_override(check):
    live = ["agentcloud-postgres-1|/srv/live|/srv/live/docker-compose.yml"]
    result = check(live, AGENTCLOUD_REPLACE_RUNNING="1")
    assert result.returncode == 0
    assert "STOP" in result.stderr


def test_make_checks_before_building_or_stopping_anything():
    for target in ("prod-up", "prod-down"):
        out = subprocess.run(["make", "-n", target], cwd=ROOT, capture_output=True, text=True, timeout=30)
        assert out.returncode == 0, out.stderr
        assert "scripts/check-prod-target.sh" in out.stdout.splitlines()[0]


def test_dev_make_targets_never_act_on_production():
    """Plain ``docker compose`` uses the project name "agentcloud", which is the live stack."""
    for target in ("up", "down", "logs", "ps"):
        out = subprocess.run(["make", "-n", target], cwd=ROOT, capture_output=True, text=True, timeout=30)
        assert out.returncode == 0, out.stderr
        assert "scripts/dev.sh" in out.stdout and "docker" not in out.stdout

    out = subprocess.run(["make", "-n", "sandbox-image"], cwd=ROOT, capture_output=True, text=True, timeout=30)
    assert "agentcloud-dev-analyzer-sandbox:latest" in out.stdout, "production's image tag must not be rebuilt"
