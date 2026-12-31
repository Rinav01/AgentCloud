"""scripts/deploy-production.sh, run against a throwaway repository with fake server commands."""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from deployment import IN_FLIGHT_STATES

ROOT = Path(__file__).resolve().parents[3]
UNITS = ("agentcloud-backend.service", "agentcloud-frontend.service")
SHIPPED = [
    "scripts/deploy-production.sh", "scripts/lib/env-files.sh", "scripts/lib/node.sh", "scripts/lib/running-builds.sh", "shared/env_files.py", "scripts/notify.py",
    *(f"infrastructure/systemd/{u}" for u in UNITS),
]


class Server:
    """A production checkout, its GitHub origin, and a log of every fake command that ran."""

    def __init__(self, tmp: Path):
        self.home, self.bin = tmp / "home", tmp / "bin"
        self.source, self.prod, self.calls_file = tmp / "source", tmp / "prod", tmp / "calls"
        self.units = self.home / ".config/systemd/user"
        for folder in (self.units, self.bin, self.source):
            folder.mkdir(parents=True)
        self.calls_file.touch()
        self.env = {
            "PATH": f"{self.bin}:/usr/bin:/bin", "HOME": str(self.home), "BUILDS": "0",
            "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_SYSTEM": "/dev/null",
            **{f"GIT_{who}_{k}": v for who in ("AUTHOR", "COMMITTER") for k, v in (("NAME", "t"), ("EMAIL", "t@example.com"))},
        }
        self.fake("node", "echo v22.1.0")
        self.fake("npm")
        self.fake("systemctl")
        self.fake("sleep")
        self.fake("curl")
        self.fake("docker", 'case "$*" in *psql*) echo "$BUILDS";; *pg_dump*) head -c 4096 /dev/zero;; esac')

        self.git(self.source, "init", "-q", "-b", "main")
        for name in SHIPPED:
            (self.source / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(ROOT / name, self.source / name)
        self.write_script(self.source / "scripts/restart-edge.sh", "restart-edge")
        (self.source / "apps/web").mkdir(parents=True)
        (self.source / "apps/web/page.txt").write_text("v1")
        (self.source / ".gitignore").write_text(".env\n.venv/\n__pycache__/\n")
        self.first = self.commit()
        self.git(tmp, "clone", "-q", str(self.source), str(self.prod))
        (self.prod / ".env").write_text("POSTGRES_USER=u\nPOSTGRES_DB=d\nPOSTGRES_HOST=postgres\n")
        self.write_script(self.prod / ".venv/bin/alembic", "alembic host=$POSTGRES_HOST")
        python = self.prod / ".venv/bin/python"
        python.write_text(
            "#!/bin/bash\n"
            f'if [[ "$1" == *notify.py ]]; then echo "ALERT $2" >> "{self.calls_file}"; exit "${{ALERT_EXIT:-0}}"; fi\n'
            f'exec "{sys.executable}" "$@"\n'
        )
        python.chmod(0o755)
        for unit in UNITS:
            (self.units / unit).write_text("original\n")

    def write_script(self, path: Path, label: str, body: str = "") -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f'#!/bin/bash\necho "{label}" >> "{self.calls_file}"\n{body}\n')
        path.chmod(0o755)

    def fake(self, name: str, body: str = "") -> None:
        self.write_script(self.bin / name, f"{name} $*", body)

    def git(self, cwd: Path, *args: str) -> str:
        return subprocess.run(["git", *args], cwd=cwd, env=self.env, check=True, capture_output=True, text=True).stdout.strip()

    @property
    def alerts(self) -> list[str]:
        return [line.removeprefix("ALERT ") for line in self.calls.splitlines() if line.startswith("ALERT ")]

    def commit(self, **files: str) -> str:
        for name, text in files.items():
            path = self.source / name.replace("__", "/")
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)
        self.git(self.source, "add", "-A")
        self.git(self.source, "commit", "-q", "-m", "change")
        return self.git(self.source, "rev-parse", "HEAD")

    def deploy(self, *args: str, **env: str) -> subprocess.CompletedProcess:
        self.calls_file.write_text("")
        return subprocess.run(["bash", "scripts/deploy-production.sh", "--no-ci", *args], cwd=self.prod,
                              env={**self.env, **env}, capture_output=True, text=True, timeout=60)

    @property
    def calls(self) -> str:
        return self.calls_file.read_text()

    @property
    def head(self) -> str:
        return self.git(self.prod, "rev-parse", "HEAD")

    @property
    def branch(self) -> str:
        return self.git(self.prod, "branch", "--show-current")


@pytest.fixture
def server(tmp_path):
    return Server(tmp_path)


def test_deploys_main_and_migrates_the_database_the_backend_uses(server):
    new = server.commit(apps__web__page="v2")
    result = server.deploy()
    assert result.returncode == 0, result.stderr
    assert server.head == new
    assert "npm run build" in server.calls
    assert "alembic host=127.0.0.1" in server.calls
    assert "systemctl --user restart agentcloud-backend agentcloud-frontend" in server.calls
    assert "restart-edge" not in server.calls
    assert (server.units / UNITS[0]).read_text() == "original\n", "existing service files are left alone"


def test_check_changes_nothing(server):
    server.commit(apps__web__page="v2")
    (server.units / UNITS[1]).unlink()
    result = server.deploy("--check")
    assert "would deploy" in result.stdout and "restore agentcloud-frontend" in result.stdout
    assert server.head == server.first
    assert not (server.units / UNITS[1]).exists()
    assert not re.search(r"npm|systemctl|alembic|pg_dump", server.calls)


def test_waits_for_a_running_build(server):
    new = server.commit(apps__web__page="v2")
    result = server.deploy(BUILDS="1")
    assert result.returncode == 0 and "1 user build(s) running" in result.stderr
    assert server.head == server.first and "systemctl" not in server.calls
    assert server.deploy("--no-wait", BUILDS="1").returncode == 0
    assert server.head == new


def test_build_states_match_the_backend():
    script = (ROOT / "scripts/lib/running-builds.sh").read_text()
    listed = re.search(r'^IN_FLIGHT="(.*)"$', script, re.M).group(1)
    assert set(re.findall(r"'(\w+)'", listed)) == {state.value for state in IN_FLIGHT_STATES}


def test_pinned_checkout_goes_back_on_main(server):
    server.git(server.prod, "switch", "-q", "--detach", server.first)
    new = server.commit(apps__web__page="v2")
    assert server.deploy().returncode == 0
    assert (server.branch, server.head) == ("main", new)


def test_refuses_a_pinned_commit_that_main_lacks(server):
    server.git(server.prod, "switch", "-q", "--detach", server.first)
    server.git(server.prod, "commit", "-q", "--allow-empty", "-m", "only here")
    pinned = server.head
    server.commit(apps__web__page="v2")
    result = server.deploy()
    assert result.returncode == 1 and "not in main yet" in result.stderr
    assert server.head == pinned and server.calls.strip() == "ALERT Deploy blocked"


def test_restores_missing_service_files(server):
    server.commit(apps__web__page="v2")
    for unit in UNITS:
        (server.units / unit).unlink()
    assert server.deploy().returncode == 0
    frontend = (server.units / UNITS[1]).read_text()
    assert f"ExecStart={server.bin}/npm run start" in frontend
    assert f"WorkingDirectory={server.prod}" in (server.units / UNITS[0]).read_text()
    assert "enable --quiet agentcloud-backend agentcloud-frontend" in server.calls


def test_finds_a_newer_node_than_the_one_on_path(server):
    server.fake("node", "echo v18.19.1")
    server.commit(apps__web__page="v2")
    refused = server.deploy()
    assert refused.returncode == 1 and "20.9.0 or newer" in refused.stderr
    assert server.head == server.first

    newer = server.home / ".nvm/versions/node/v22.23.3/bin"
    server.write_script(newer / "node", "nvm-node", "echo v22.23.3")
    server.write_script(newer / "npm", "nvm-npm $*")
    assert server.deploy().returncode == 0
    assert "nvm-npm run build" in server.calls


@pytest.mark.parametrize("path", [
    "services/app-router/src/main.py", "services/repo-scanner/analyzer/scan.py", "guardrails/policy_engine.py",
    "shared/new.py", "infrastructure/docker/app-router.Dockerfile", "Dockerfile.sandbox",
])
def test_rebuilds_the_edge_when_its_images_change(server, path):
    server.commit(**{path.replace("/", "__"): "changed"})
    assert server.deploy().returncode == 0
    assert "restart-edge" in server.calls


def test_unhealthy_release_is_rolled_back(server):
    server.commit(apps__web__page="v2")
    # The website is down only while the new code is checked out.
    server.fake("curl", f'[ "$(git -C {server.prod} rev-parse HEAD)" = {server.first} ]')
    result = server.deploy()
    assert result.returncode == 1 and "rollback finished" in result.stderr
    assert server.head == server.first


def test_restart_edge_builds_every_image_before_replacing_containers():
    script = (ROOT / "scripts/restart-edge.sh").read_text()
    build = script.index("docker compose build sandbox-image docker-tester app-router || exit 1")
    assert build < script.index("docker compose up")


def test_reports_a_finished_deploy(server):
    new = server.commit(apps__web__page="v2")
    assert server.deploy().returncode == 0
    assert server.alerts == [f"Deployed {new[:12]}"]


def test_a_failing_alert_does_not_fail_the_deploy(server):
    new = server.commit(apps__web__page="v2")
    assert server.deploy(ALERT_EXIT="1").returncode == 0
    assert server.head == new


def test_reports_a_rollback_and_a_failed_rollback(server):
    server.commit(apps__web__page="v2")
    server.fake("curl", f'[ "$(git -C {server.prod} rev-parse HEAD)" = {server.first} ]')
    server.deploy()
    assert server.alerts == ["Deploy failed, old version restored"]

    server.commit(apps__web__page="v3")
    server.fake("curl", "exit 1")
    server.deploy()
    assert len(server.alerts) == 1 and server.alerts[0].startswith("SITE MAY BE DOWN")


def test_a_blocked_deploy_is_reported_once_until_it_is_fixed(server):
    page = server.prod / "apps/web/page.txt"
    page.write_text("edited on the server")
    assert server.deploy().returncode == 1
    assert server.alerts == ["Deploy blocked"]
    assert server.deploy().returncode == 1
    assert server.alerts == [], "the timer runs every five minutes"

    page.write_text("v1")
    assert server.deploy().returncode == 0
    page.write_text("edited again")
    server.deploy()
    assert server.alerts == ["Deploy blocked"]


def test_quiet_when_there_is_nothing_to_do_or_github_is_unreachable(server):
    assert server.deploy().returncode == 0 and server.alerts == []
    server.git(server.prod, "remote", "set-url", "origin", str(server.home / "gone"))
    assert server.deploy().returncode == 0 and server.alerts == []
