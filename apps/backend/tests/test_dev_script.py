"""scripts/dev.sh: picks a usable Node.js first, and never writes settings files into the live folder."""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]


@pytest.fixture
def dev(tmp_path):
    repo, fakes, home, calls = (tmp_path / n for n in ("repo", "bin", "home", "calls"))
    for name in ("scripts/dev.sh", "scripts/lib/env-guard.sh", "scripts/lib/env-files.sh", "scripts/lib/node.sh",
                 "shared/env_files.py", ".env.example", ".env.dev.example"):
        (repo / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(ROOT / name, repo / name)
    shutil.copy(repo / ".env.example", repo / ".env")
    shutil.copy(repo / ".env.dev.example", repo / ".env.dev")
    (repo / "apps/web").mkdir(parents=True)
    (repo / "apps/backend").mkdir(parents=True)

    def script(path: Path, body: str) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f"#!/bin/bash\n{body}\n")
        path.chmod(0o755)

    script(repo / ".venv/bin/python", f'exec "{sys.executable}" "$@"')
    script(repo / ".venv/bin/alembic", "")
    script(repo / ".venv/bin/uvicorn", "sleep 5")
    script(fakes / "node", "echo v18.19.1")
    script(fakes / "npx", f'echo "npx with node $(node -v)" >> "{calls}"')
    script(fakes / "ss", "")
    script(fakes / "docker", f'echo "docker $*" >> "{calls}"; case "$*" in *"ps -q"*) echo id;; inspect*) echo 10.0.0.2;; esac')
    calls.touch()

    script(repo / "scripts/init-env.sh", f'echo init-env >> "{calls}"')

    def run(command: str = "up", live: Path | str = "") -> tuple[subprocess.CompletedProcess, str]:
        script(fakes / "systemctl", f'echo "{live}"')
        result = subprocess.run(["bash", str(repo / "scripts/dev.sh"), command], capture_output=True, text=True, timeout=60,
                                env={"PATH": f"{fakes}:/usr/bin:/bin", "HOME": str(home)})
        return result, calls.read_text()

    run.repo = repo
    run.add_node = lambda: script(home / ".nvm/versions/node/v22.23.3/bin/node", "echo v22.23.3")
    return run


def test_stops_before_starting_containers_when_node_is_too_old(dev):
    result, calls = dev()
    assert result.returncode == 1 and "20.9.0 or newer" in result.stderr
    assert calls == ""


def test_uses_a_newer_node_from_nvm(dev):
    dev.add_node()
    result, calls = dev()
    assert "npx with node v22.23.3" in calls, result.stderr


def test_env_refuses_the_live_folder(dev):
    result, calls = dev("env", live=dev.repo)
    assert result.returncode == 1 and "live folder" in result.stderr and calls == ""

    result, calls = dev("env", live="/srv/live")
    assert result.returncode == 0 and calls == "init-env\n"
