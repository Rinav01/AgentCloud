"""scripts/backup.sh with a fake Docker: what is backed up, what is refused, and what is deleted."""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]
MAIN = "agentcloud-postgres-1"


class Backups:
    def __init__(self, tmp: Path):
        self.repo, self.fakes, self.home, self.calls = tmp / "repo", tmp / "bin", tmp / "home", tmp / "calls"
        self.folder = self.home / "agentcloud-backups/nightly"
        for name in ("scripts/backup.sh", "scripts/lib/env-files.sh", "shared/env_files.py",
                     "infrastructure/systemd/agentcloud-backup.service", "infrastructure/systemd/agentcloud-backup.timer"):
            (self.repo / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(ROOT / name, self.repo / name)
        self.home.mkdir()
        self.calls.touch()
        self.script(self.repo / "scripts/check-prod-target.sh", "exit ${WRONG_FOLDER:-0}")
        self.script(self.repo / ".venv/bin/python", f'[[ "$1" != *notify.py ]] || {{ echo "ALERT $2" >> "{self.calls}"; exit; }}\n'
                                                     f'exec "{sys.executable}" "$@"')
        self.script(self.fakes / "systemctl", f'echo "systemctl $*" >> "{self.calls}"; echo active')
        # APP_DBS: lines "name|instance|state". BROKEN: a container that can't be dumped. CUT: one whose dump is cut off.
        self.script(self.fakes / "docker", """case "$*" in
  *agentcloud.kind=db*) printf '%s\\n' "$APP_DBS";;
  "ps -a"*) printf '%s\\n' "$APP_DBS" | cut -d'|' -f1; echo agentcloud-postgres-1; echo extra-db;;
  *pg_dump*) [ "$2" != "$BROKEN" ] || exit 1; echo "dump of $2";;
  *pg_restore*) cat > /dev/null; [ "$3" != "$CUT" ];;
esac""")
        self.settings()

    def settings(self, text: str = "") -> None:
        (self.repo / ".env").write_text("A=1\n" + text)

    @staticmethod
    def script(path: Path, body: str) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f"#!/bin/bash\n{body}\n")
        path.chmod(0o755)

    def run(self, *args: str, **env: str) -> subprocess.CompletedProcess:
        base = {"PATH": f"{self.fakes}:/usr/bin:/bin", "HOME": str(self.home), "APP_DBS": "", "BROKEN": "", "CUT": ""}
        return subprocess.run(["bash", str(self.repo / "scripts/backup.sh"), *args], env={**base, **env},
                              capture_output=True, text=True, timeout=30)

    def old(self, name: str, days: int) -> Path:
        self.folder.mkdir(parents=True, exist_ok=True)
        path = self.folder / f"{name}-20200101-031500.dump"
        path.write_text("old")
        os.utime(path, (time.time() - days * 86400,) * 2)
        return path

    def saved(self) -> set[str]:
        return {p.name.rsplit("-", 2)[0] for p in self.folder.glob("*.dump") if "2020" not in p.name}


@pytest.fixture
def backups(tmp_path):
    return Backups(tmp_path)


def test_saves_every_live_database_but_not_the_test_copys(backups):
    backups.settings("BACKUP_EXTRA_CONTAINERS=extra-db\n")
    apps = "agentcloud-db-1||running\ndev-agentcloud-db-2|dev|running\nagentcloud-db-3||exited"
    result = backups.run("now", APP_DBS=apps)
    assert result.returncode == 0, result.stderr
    assert backups.saved() == {MAIN, "agentcloud-db-1", "extra-db"}
    assert "skipped agentcloud-db-3" in result.stdout
    assert {oct(p.stat().st_mode & 0o777) for p in backups.folder.glob("*.dump")} == {"0o600"}
    assert backups.folder.stat().st_mode & 0o777 == 0o700


@pytest.mark.parametrize("problem", ["BROKEN", "CUT"])
def test_a_bad_dump_is_an_error_and_older_backups_stay(backups, problem):
    old_app, old_main = backups.old("agentcloud-db-1", 30), backups.old(MAIN, 30)
    result = backups.run("now", APP_DBS="agentcloud-db-1||running", **{problem: "agentcloud-db-1"})
    assert result.returncode == 1 and "not backed up: agentcloud-db-1" in result.stderr
    assert old_app.exists() and not old_main.exists()
    assert backups.saved() == {MAIN} and not list(backups.folder.glob("*.partial"))


def test_old_backups_expire(backups):
    recent, expired, gone, stopped = (
        backups.old("agentcloud-db-1", 13), backups.old(MAIN, 16), backups.old("agentcloud-db-9", 16), backups.old("agentcloud-db-3", 90))
    assert backups.run("now", APP_DBS="agentcloud-db-1||running\nagentcloud-db-3||exited").returncode == 0
    assert recent.exists() and stopped.exists()
    assert not expired.exists() and not gone.exists()


def test_refuses_outside_the_live_folder_and_odd_settings(backups):
    assert backups.run("now", WRONG_FOLDER="1").returncode == 1
    backups.settings("BACKUP_KEEP_DAYS=0\n")
    assert backups.run("now").returncode == 1
    assert not backups.folder.exists()
    backups.settings("BACKUP_EXTRA_CONTAINERS=--privileged\n")
    result = backups.run("now")
    assert result.returncode == 1 and backups.saved() == {MAIN}


def test_a_nightly_failure_sends_an_alert(backups):
    assert backups.run("nightly").returncode == 0
    assert "ALERT" not in backups.calls.read_text()
    assert backups.run("nightly", BROKEN=MAIN).returncode == 1
    assert "ALERT Nightly backup failed" in backups.calls.read_text()


def test_on_and_off(backups):
    assert backups.run("on").returncode == 0
    unit = backups.home / ".config/systemd/user/agentcloud-backup.service"
    assert f"ExecStart={backups.repo}/scripts/backup.sh nightly" in unit.read_text()
    kept = backups.old(MAIN, 1)
    assert backups.run("off").returncode == 0
    assert not unit.exists() and kept.exists()


def test_age(backups):
    assert "none yet" in backups.run("age").stdout
    backups.old(MAIN, 3)
    assert "WARNING" in backups.run("age").stdout
    assert backups.run("now").returncode == 0
    assert "0 hours ago (nightly: on)" in backups.run("age").stdout
