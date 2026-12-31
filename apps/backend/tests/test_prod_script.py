"""scripts/prod.sh acts on the live site only from the live folder. Uses fake server commands throughout."""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]
CHANGES = (["deploy"], ["restart"], ["backup", "on"], ["backup", "now"], ["restart-router"], ["auto-deploy", "on"])
READS = (["check"], ["logs"], ["status"], ["auto-deploy", "off"], ["alert-test"], ["backup", "list"])


@pytest.fixture
def prod(tmp_path):
    repo, fakes, calls = tmp_path / "repo", tmp_path / "bin", tmp_path / "calls"
    for name in ("scripts/prod.sh", "scripts/check-prod-target.sh", "scripts/lib/env-files.sh", "scripts/lib/running-builds.sh", "shared/env_files.py"):
        (repo / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(ROOT / name, repo / name)
    (repo / ".env").write_text("")

    def script(path: Path, body: str) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f"#!/bin/bash\n{body}\n")
        path.chmod(0o755)

    for name in ("deploy-production", "restart-edge", "install-deploy-timer"):
        script(repo / f"scripts/{name}.sh", f'echo "{name} $*" >> "{calls}"')
    script(repo / "scripts/backup.sh", f'[ "$1" = age ] || echo "backup $*" >> "{calls}"')
    script(repo / ".venv/bin/python", f'[[ "$1" != *notify.py ]] || {{ echo "notify $2" >> "{calls}"; exit; }}\n'
                                      f'exec "{sys.executable}" "$@"')
    for name in ("curl", "sleep", "git", "ss"):
        script(fakes / name, "")
    script(fakes / "journalctl", f'echo "journalctl $*" >> "{calls}"')

    def run(*args: str, service: Path | str = repo, containers: Path | str = repo, docker_exit: int = 0, builds: str = "0", **env: str):
        calls.write_text("")
        script(fakes / "systemctl", f'case "$*" in *WorkingDirectory*) echo "{service}";; *is-active*) echo active;; '
                                    f'*) echo "systemctl $*" >> "{calls}";; esac')
        # $builds: one answer per question about running builds; "?" is a database that doesn't answer.
        (tmp_path / "builds").write_text("\n".join(builds.split()) + "\n")
        script(fakes / "docker", f'if [[ "$*" == *psql* ]]; then answer=$(head -n 1 "{tmp_path}/builds"); '
                                 f'sed -i 1d "{tmp_path}/builds"; [ "$answer" != "?" ] || exit 1; echo "$answer"; exit; fi\n'
                                 f'echo "agentcloud-app-router-1|{containers}|{containers}/docker-compose.yml"; exit {docker_exit}')
        result = subprocess.run(["bash", str(repo / "scripts/prod.sh"), *args], capture_output=True, text=True, timeout=30,
                                env={"PATH": f"{fakes}:/usr/bin:/bin", "HOME": str(tmp_path), **env})
        return result, calls.read_text()

    return run


@pytest.mark.parametrize("args", CHANGES + READS, ids=" ".join)
def test_refuses_outside_the_live_folder(prod, args):
    # Same account as production (the service is visible), then another account (only containers are).
    for service in ("/srv/live", ""):
        result, calls = prod(*args, service=service, containers="/srv/live")
        assert result.returncode == 1 and "not the live folder" in result.stderr
        assert calls == ""


@pytest.mark.parametrize("args", CHANGES, ids=" ".join)
def test_changes_need_matching_containers_and_no_override(prod, args):
    for options in ({"containers": "/srv/live", "AGENTCLOUD_REPLACE_RUNNING": "1"}, {"docker_exit": 1}, {"AGENTCLOUD_MODE": "dev"}):
        result, calls = prod(*args, **options)
        assert result.returncode == 1
        assert calls == ""


@pytest.mark.parametrize("args, expected", [
    (["check"], "deploy-production --check"),
    (["deploy", "--no-wait"], "deploy-production --no-wait"),
    (["status"], "restart-edge --verify"),
    (["logs", "website"], "journalctl --user -u agentcloud-frontend -n 100 -f"),
    (["restart", "backend"], "systemctl --user restart agentcloud-backend"),
    (["restart"], "systemctl --user restart agentcloud-backend agentcloud-frontend"),
    (["restart", "backend", "--now"], "systemctl --user restart agentcloud-backend"),
    (["backup", "on"], "backup on"),
    (["backup", "test"], "backup test"),
    (["restart-router"], "restart-edge"),
    (["auto-deploy", "on"], "install-deploy-timer"),
    (["auto-deploy", "off"], "install-deploy-timer --remove"),
    (["alert-test"], "notify --test"),
], ids=lambda value: " ".join(value) if isinstance(value, list) else "")
def test_runs_the_right_command_in_the_live_folder(prod, args, expected):
    result, calls = prod(*args)
    assert result.returncode == 0, result.stderr
    assert calls.strip() == expected


def test_restart_waits_for_running_builds(prod):
    result, calls = prod("restart", builds="2 1 0")
    assert result.returncode == 0, result.stderr
    assert result.stdout.count("waiting:") == 2
    assert "systemctl --user restart" in calls


def test_restart_gives_up_when_builds_never_finish(prod):
    result, calls = prod("restart", "backend", builds="1 " * 180)
    assert result.returncode == 1 and "Nothing was restarted" in result.stderr
    assert calls == ""


@pytest.mark.parametrize("args, builds", [(["restart", "--now"], "1"), (["restart", "website"], "1"), (["restart"], "?")], ids=str)
def test_restart_does_not_wait_when_it_should_not(prod, args, builds):
    result, calls = prod(*args, builds=builds)
    assert result.returncode == 0, result.stderr
    assert "waiting:" not in result.stdout and "systemctl --user restart" in calls


@pytest.mark.parametrize("address, warns", [("127.0.0.1:3000", False), ("0.0.0.0:3000", True), ("*:8000", True), ("0.0.0.0:22", False)])
def test_status_warns_when_cloudflare_can_be_bypassed(prod, tmp_path, address, warns):
    (tmp_path / "bin/ss").write_text(f"#!/bin/bash\necho 'LISTEN 0 511 {address} 0.0.0.0:*'\n")
    result, _ = prod("status")
    assert ("WARNING" in result.stdout) is warns


def test_status_and_logs_work_when_docker_is_down(prod):
    for args in (["status"], ["logs"]):
        assert prod(*args, docker_exit=1)[0].returncode == 0


def test_unknown_commands_change_nothing(prod):
    for args in ([], ["nonsense"], ["restart", "postgres"], ["restart", "backend", "website"], ["auto-deploy"], ["backup"], ["backup", "nightly"]):
        result, calls = prod(*args)
        assert result.returncode != 0 and calls == ""
