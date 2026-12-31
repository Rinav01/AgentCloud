"""Shared fakes for docker-tester service tests (no Docker daemon needed)."""

from __future__ import annotations

from pathlib import Path
from typing import Callable
from unittest.mock import MagicMock

from sandbox.base import ExecutionResult, SandboxLogs, SandboxMetrics as LegacyMetrics, SandboxProvider
from sandbox.config import SandboxConfig


def ok(stdout: str = "", exit_code: int = 0, stderr: str = "") -> ExecutionResult:
    return ExecutionResult(exit_code=exit_code, stdout=stdout, stderr=stderr, duration_seconds=0.01)


class FakeProvider(SandboxProvider):
    """Provider whose exec results come from ``handler(argv, kwargs)`` and that records calls."""

    counter = 0

    def __init__(self, root: Path, handler: Callable | None = None):
        self.root = root
        self.handler = handler or (lambda argv, kwargs: ok())
        self.calls: list[tuple[list[str] | str, dict]] = []
        self.isolated = False
        self._sandbox_id = None
        self._is_active = False
        self.workspace_path: Path | None = None
        self.container = MagicMock()
        self.container.stats.return_value = {
            "cpu_stats": {"cpu_usage": {"total_usage": 1000000}, "system_cpu_usage": 10000000, "online_cpus": 2},
            "precpu_stats": {"cpu_usage": {"total_usage": 0}, "system_cpu_usage": 0},
            "memory_stats": {"usage": 50000000, "limit": 250000000},
            "pids_stats": {"current": 4},
            "networks": {"eth0": {"rx_bytes": 100, "tx_bytes": 200}},
        }
        self.container.logs.return_value = b"2026-09-23T10:00:00Z [INFO] Application started\n"
        self.container.top.return_value = {"Titles": ["PID", "CMD"], "Processes": [["1", "python main.py"]]}
        self.container.attrs = {
            "State": {"Status": "running", "Health": {"Status": "healthy"}},
            "RestartCount": 0,
            "HostConfig": {"Privileged": False, "NanoCpus": 1000000000, "Memory": 536870912, "SecurityOpt": ["no-new-privileges:true"]},
            "Mounts": [],
        }

    @property
    def sandbox_id(self):
        return self._sandbox_id

    @property
    def is_active(self):
        return self._is_active

    def create(self, config: SandboxConfig) -> str:
        FakeProvider.counter += 1
        self.config = config
        self._sandbox_id = f"sbx-fake{FakeProvider.counter:04d}"
        self.workspace_path = self.root / self._sandbox_id
        (self.workspace_path / "repository").mkdir(parents=True, exist_ok=True)
        self._is_active = True
        return self._sandbox_id

    def execute(self, command, timeout_seconds=None, **kwargs):
        self.calls.append((command, kwargs))
        return self.handler(command, kwargs)

    def isolate_network(self):
        self.isolated = True

    def upload_file(self, source, destination_path):
        pass

    def collect_logs(self):
        return SandboxLogs(stdout="ok", stderr="")

    def collect_metrics(self):
        return LegacyMetrics(cpu_percent=10.0, memory_usage_bytes=50000000, memory_limit_bytes=250000000, pids_count=4)

    def destroy(self):
        self._is_active = False
