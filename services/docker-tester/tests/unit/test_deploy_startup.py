"""Unit tests for AppDeployer blue/green replacement startup checks and /deploy structured errors."""

from __future__ import annotations

from http.server import BaseHTTPRequestHandler, HTTPServer
import socket
import sys
import threading
import time
from pathlib import Path

from fastapi.testclient import TestClient
import pytest

SRC_DIR = Path(__file__).resolve().parents[2] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from api import create_app
from app_runtime import AppDeployer, ReplacementStartupError
from settings import TesterSettings


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class _OkHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"ok")

    def log_message(self, format, *args):
        pass


class _FakeImage:
    tags = ["agentcloud/app-qm:prev"]
    id = "img-prev"


class _FakeExisting:
    id = "cnt-old"
    image = _FakeImage()


class _FakeNextContainer:
    def __init__(
        self,
        *,
        status="running",
        exit_code=0,
        logs_text=b"booting...\n",
        ip="127.0.0.1",
        health_status: str | None = None,
        exec_exit_code: int | None = None,
    ):
        self.id = "cnt-next"
        self.status = status
        self._exit_code = exit_code
        self._logs = logs_text
        self._ip = ip
        self._health_status = health_status
        self._exec_exit_code = exec_exit_code
        self.exec_calls: list[list[str]] = []
        self.removed = False
        self.renamed_to: str | None = None

    @property
    def attrs(self):
        state: dict[str, object] = {"ExitCode": self._exit_code}
        if self._health_status is not None:
            state["Health"] = {"Status": self._health_status}
        return {
            "State": state,
            "NetworkSettings": {"Networks": {"agentcloud-apps": {"IPAddress": self._ip}}},
        }

    def exec_run(self, cmd):
        self.exec_calls.append(list(cmd))

        class _ExecRes:
            def __init__(self, code: int):
                self.exit_code = code

        return _ExecRes(1 if self._exec_exit_code is None else self._exec_exit_code)

    def reload(self):
        pass

    def logs(self, tail=50):
        lines = self._logs.decode("utf-8", errors="replace").splitlines()
        return "\n".join(lines[-tail:]).encode("utf-8")

    def remove(self, force=True):
        self.removed = True

    def rename(self, name):
        self.renamed_to = name


class _FakeDocker:
    def __init__(self, next_container: _FakeNextContainer, *, existing_present: bool = True):
        self.next_container = next_container
        self.existing_present = existing_present
        self.removed_names: list[str] = []
        self.containers = self
        self.networks = self

    def get(self, name):
        if name == "app-quartermaster-c7a312" and self.existing_present:
            return _FakeExisting()
        if name == "agentcloud-apps":
            return self
        raise Exception("not found")

    def connect(self, container):
        pass

    def run(self, image, **kwargs):
        return self.next_container

    def create(self, image, **kwargs):
        return self.next_container


def test_replacement_takes_8s_to_bind_succeeds():
    """Container taking 8s (> old 5s limit) to bind TCP+HTTP succeeds under default 60s window."""
    port = _free_port()
    next_c = _FakeNextContainer(status="running", logs_text=b"Ready in 8.0s\n")
    docker = _FakeDocker(next_c)
    deployer = AppDeployer(lambda: docker, settings=TesterSettings(apps_network="agentcloud-apps"))
    deployer._sync_app_router = lambda *a, **kw: None
    deployer._remove_container = lambda n: docker.removed_names.append(n)

    server_holder: list[HTTPServer] = []

    def _delayed_start():
        time.sleep(8.0)
        srv = HTTPServer(("127.0.0.1", port), _OkHandler)
        server_holder.append(srv)
        srv.serve_forever()

    t = threading.Thread(target=_delayed_start, daemon=True)
    t.start()
    try:
        res = deployer.deploy(
            slug="quartermaster-c7a312",
            image="agentcloud/app-qm:v2",
            port=port,
            env={},
            deployment_id="dep-1",
            startup_timeout_seconds=15.0,
        )
        assert res["container_name"] == "app-quartermaster-c7a312"
        assert next_c.renamed_to == "app-quartermaster-c7a312"
        assert next_c.removed is False
    finally:
        for srv in server_holder:
            srv.shutdown()
            srv.server_close()


def test_replacement_exits_immediately_fails_fast_with_logs_and_cleanup():
    """Exited -next container stops immediately, captures last 50 log lines, cleans up, and /deploy returns structured 503."""
    log_lines = "\n".join(f"line {i}" for i in range(1, 65)).encode("utf-8")
    next_c = _FakeNextContainer(status="exited", exit_code=1, logs_text=log_lines)
    docker = _FakeDocker(next_c)
    settings = TesterSettings(apps_network="agentcloud-apps", token="test-tok")
    deployer = AppDeployer(lambda: docker, settings=settings)
    deployer._remove_container = lambda n: docker.removed_names.append(n)

    t0 = time.monotonic()
    with pytest.raises(ReplacementStartupError) as exc_info:
        deployer.deploy(
            slug="quartermaster-c7a312",
            image="agentcloud/app-qm:v2",
            port=59998,
            env={},
            deployment_id="dep-2",
            startup_timeout_seconds=30.0,
        )
    elapsed = time.monotonic() - t0
    assert elapsed < 2.0  # Failed fast, did NOT wait 30s
    assert exc_info.value.timed_out is False
    assert exc_info.value.exit_code == 1
    assert "line 64" in exc_info.value.container_logs
    assert "line 1\n" not in exc_info.value.container_logs  # tail=50
    assert next_c.removed is True
    assert "app-quartermaster-c7a312-next" in docker.removed_names

    # Verify POST /deploy returns structured JSON (never bare 500)
    app = create_app(settings=settings, client_provider=lambda: docker, reconcile_on_startup=False)
    app.state.deployer = deployer
    client = TestClient(app, raise_server_exceptions=False)
    resp = client.post(
        "/deploy",
        headers={"Authorization": "Bearer test-tok"},
        json={
            "image": "agentcloud/app-qm:v2",
            "slug": "quartermaster-c7a312",
            "port": 59998,
            "deployment_id": "dep-2",
            "startup_timeout_seconds": 30.0,
        },
    )
    assert resp.status_code == 503
    body = resp.json()
    assert body["error"] == "REPLACEMENT_STARTUP_FAILED"
    assert body["previous_revision_kept"] is True
    assert body["timed_out"] is False
    assert "line 64" in body["container_logs"]


def test_replacement_never_binds_times_out_with_structured_error_and_cleanup():
    """Running -next container that never binds fails at deadline with timed_out=True and removes -next."""
    port = _free_port()
    next_c = _FakeNextContainer(status="running", logs_text=b"Still warming up...\n")
    docker = _FakeDocker(next_c)
    settings = TesterSettings(apps_network="agentcloud-apps", token="test-tok")
    deployer = AppDeployer(lambda: docker, settings=settings)
    deployer._remove_container = lambda n: docker.removed_names.append(n)

    app = create_app(settings=settings, client_provider=lambda: docker, reconcile_on_startup=False)
    app.state.deployer = deployer
    client = TestClient(app, raise_server_exceptions=False)

    t0 = time.monotonic()
    resp = client.post(
        "/deploy",
        headers={"Authorization": "Bearer test-tok"},
        json={
            "image": "agentcloud/app-qm:v2",
            "slug": "quartermaster-c7a312",
            "port": port,
            "deployment_id": "dep-3",
            "startup_timeout_seconds": 1.2,
        },
    )
    elapsed = time.monotonic() - t0
    assert elapsed >= 1.0
    assert resp.status_code == 503
    body = resp.json()
    assert body["error"] == "REPLACEMENT_STARTUP_FAILED"
    assert body["timed_out"] is True
    assert body["previous_revision_kept"] is True
    assert "Still warming up..." in body["container_logs"]
    assert next_c.removed is True
    assert "app-quartermaster-c7a312-next" in docker.removed_names


def test_replacement_succeeds_when_docker_healthcheck_reports_healthy():
    """Running -next container with Docker HEALTHCHECK=healthy cuts over even when bridge IP is unreachable."""
    port = _free_port()
    next_c = _FakeNextContainer(status="running", health_status="healthy", ip="172.27.0.99")
    docker = _FakeDocker(next_c)
    deployer = AppDeployer(lambda: docker, settings=TesterSettings(apps_network="agentcloud-apps"))
    deployer._sync_app_router = lambda *a, **kw: None
    deployer._remove_container = lambda n: docker.removed_names.append(n)

    res = deployer.deploy(
        slug="quartermaster-c7a312",
        image="agentcloud/app-qm:v2",
        port=port,
        env={},
        deployment_id="dep-4",
        startup_timeout_seconds=5.0,
    )
    assert res["container_name"] == "app-quartermaster-c7a312"
    assert next_c.renamed_to == "app-quartermaster-c7a312"
    assert next_c.removed is False


def test_replacement_uses_multi_runtime_exec_probe_on_isolated_bridge():
    """When direct HTTP raises OSError, exec_run falls back to bun/node/curl/python3/proc probe cleanly."""
    port = _free_port()
    next_c = _FakeNextContainer(status="running", ip="127.0.0.1", exec_exit_code=0)
    docker = _FakeDocker(next_c)
    deployer = AppDeployer(lambda: docker, settings=TesterSettings(apps_network="agentcloud-apps"))
    deployer._sync_app_router = lambda *a, **kw: None
    deployer._remove_container = lambda n: docker.removed_names.append(n)

    res = deployer.deploy(
        slug="quartermaster-c7a312",
        image="agentcloud/app-qm:v2",
        port=port,
        env={},
        deployment_id="dep-5",
        startup_timeout_seconds=5.0,
    )
    assert res["container_name"] == "app-quartermaster-c7a312"
    assert next_c.renamed_to == "app-quartermaster-c7a312"
    assert len(next_c.exec_calls) == 1
    cmd = next_c.exec_calls[0]
    assert cmd[:2] == ["sh", "-c"]
    assert cmd[3:] == ["_", f"http://127.0.0.1:{port}/", str(port), f"{port:04X}"]
    script = cmd[2]
    for token in ("bun", "node", "curl", "python3", "/proc/net/tcp"):
        assert token in script
