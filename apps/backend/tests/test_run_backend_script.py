"""scripts/run-backend.sh must hand the host backend addresses it can actually reach."""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]


@pytest.fixture
def start(tmp_path):
    repo, fakes = tmp_path / "repo", tmp_path / "bin"
    for name in ("scripts/run-backend.sh", "scripts/lib/env-files.sh", "shared/env_files.py"):
        (repo / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(ROOT / name, repo / name)
    (repo / "apps/backend").mkdir(parents=True)
    (repo / ".env").write_text("APP_ROUTER_CONTROL_URL=http://app-router:8082\n")

    def script(path: Path, body: str) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f"#!/bin/bash\n{body}\n")
        path.chmod(0o755)

    script(repo / ".venv/bin/python", f'exec "{sys.executable}" "$@"')
    script(repo / ".venv/bin/uvicorn", 'echo "tester=$DOCKER_TESTER_URL router=$APP_ROUTER_CONTROL_URL"')

    def run(router: str) -> subprocess.CompletedProcess:
        script(fakes / "docker", f'''case "$*" in
  *"ps -q docker-tester") echo tester-id;; *"ps -q app-router") echo "{router}";;
  "inspect tester-id"*) echo "10.0.0.2 ";; "inspect router-id"*) echo "10.0.0.3 10.0.1.3 ";;
  inspect*) exit 1;; esac''')
        return subprocess.run(["bash", str(repo / "scripts/run-backend.sh")], capture_output=True, text=True, timeout=30,
                              env={"PATH": f"{fakes}:/usr/bin:/bin", "HOME": str(tmp_path)})

    return run


def test_uses_the_router_container_address(start):
    result = start("router-id")
    assert result.stdout.strip() == "tester=http://10.0.0.2:9999 router=http://10.0.0.3:8082", result.stderr


def test_backend_still_starts_when_the_router_is_down(start):
    result = start("")
    assert result.returncode == 0 and "tester=http://10.0.0.2:9999" in result.stdout
    assert "app-router has no IP" in result.stderr
