"""Server and Multi-Component Deployment Observability Collector and In-Memory Store.

Collects host hardware telemetry and live Docker container statistics for:
- Deployed application containers (e.g. app-archnet-frontend, app-archnet-backend)
- Core platform services (traefik, postgres, redis, docker-tester, backend, cloudflared)
- Host Linux machine (CPU, RAM, Disk, System Load)
"""

from __future__ import annotations

import logging
import os
import threading
import time
from datetime import datetime, timezone
from typing import Any, Mapping

from sandbox.observability.metrics_collector import MetricsCollector

logger = logging.getLogger("agentcloud.docker_tester.server_observability")


def _read_host_metrics(last_cpu_times: dict[str, float] | None = None) -> tuple[dict[str, Any], dict[str, float]]:
    """Read Linux host system metrics directly from /proc with zero external dependencies."""
    now_ts = datetime.now(timezone.utc).isoformat()
    cpu_percent = 0.0
    new_cpu_times: dict[str, float] = {}

    # 1. Host CPU percent from /proc/stat
    try:
        with open("/proc/stat", "r", encoding="utf-8") as f:
            first_line = f.readline()
        parts = [float(x) for x in first_line.split()[1:8]]
        user, nice, system, idle, iowait, irq, softirq = parts[:7]
        total = sum(parts)
        idle_total = idle + iowait
        new_cpu_times = {"total": total, "idle": idle_total}

        if last_cpu_times and "total" in last_cpu_times:
            total_delta = total - last_cpu_times["total"]
            idle_delta = idle_total - last_cpu_times["idle"]
            if total_delta > 0:
                cpu_percent = round(max(0.0, min(100.0, (1.0 - (idle_delta / total_delta)) * 100.0)), 2)
    except Exception as exc:
        logger.debug("Failed to read /proc/stat: %s", exc)

    # 2. Host RAM from /proc/meminfo
    mem_total_mb = 0.0
    mem_used_mb = 0.0
    mem_percent = 0.0
    try:
        with open("/proc/meminfo", "r", encoding="utf-8") as f:
            mem_dict: dict[str, int] = {}
            for line in f:
                if ":" in line:
                    k, v = line.split(":", 1)
                    mem_dict[k.strip()] = int(v.split()[0])
            total_kb = mem_dict.get("MemTotal", 0)
            avail_kb = mem_dict.get("MemAvailable", mem_dict.get("MemFree", 0))
            mem_total_mb = round(total_kb / 1024.0, 1)
            mem_used_mb = round((total_kb - avail_kb) / 1024.0, 1)
            if mem_total_mb > 0:
                mem_percent = round((mem_used_mb / mem_total_mb) * 100.0, 1)
    except Exception as exc:
        logger.debug("Failed to read /proc/meminfo: %s", exc)

    # 3. Host Disk from root filesystem
    disk_total_gb = 0.0
    disk_used_gb = 0.0
    disk_percent = 0.0
    try:
        st = os.statvfs("/")
        total_b = st.f_blocks * st.f_frsize
        free_b = st.f_bavail * st.f_frsize
        disk_total_gb = round(total_b / (1024.0 ** 3), 1)
        disk_used_gb = round((total_b - free_b) / (1024.0 ** 3), 1)
        if disk_total_gb > 0:
            disk_percent = round((disk_used_gb / disk_total_gb) * 100.0, 1)
    except Exception as exc:
        logger.debug("Failed to read statvfs: %s", exc)

    # 4. System Load Averages
    try:
        load_1m, load_5m, load_15m = os.getloadavg()
    except Exception:
        load_1m, load_5m, load_15m = 0.0, 0.0, 0.0

    host_data = {
        "timestamp": now_ts,
        "cpu_percent": cpu_percent,
        "cpu_cores": os.cpu_count() or 1,
        "memory_used_mb": mem_used_mb,
        "memory_total_mb": mem_total_mb,
        "memory_percent": mem_percent,
        "disk_used_gb": disk_used_gb,
        "disk_total_gb": disk_total_gb,
        "disk_percent": disk_percent,
        "load_1m": round(load_1m, 2),
        "load_5m": round(load_5m, 2),
        "load_15m": round(load_15m, 2),
    }
    return host_data, new_cpu_times


class ServerObservabilityStore:
    """Thread-safe in-memory rolling time-series store for all deployment and platform components."""

    def __init__(self, client_provider: Any, max_history: int = 60, interval_seconds: float = 3.0) -> None:
        self._client_provider = client_provider
        self._max_history = max_history
        self._interval = interval_seconds
        self._lock = threading.RLock()
        self._last_cpu_times: dict[str, float] = {}

        # rolling history: component_id -> list of metric snapshots
        self._history: dict[str, list[dict[str, Any]]] = {}
        # current snapshot: component_id -> latest metric snapshot
        self._latest: dict[str, dict[str, Any]] = {}
        self._host_history: list[dict[str, Any]] = []
        self._latest_host: dict[str, Any] = {}

        self._running = False
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        """Start the background telemetry sampling thread."""
        with self._lock:
            if self._running:
                return
            self._running = True
            self._thread = threading.Thread(target=self._sample_loop, daemon=True, name="server-observability-sampler")
            self._thread.start()
            logger.info("ServerObservabilityStore sampler thread started.")

    def stop(self) -> None:
        """Stop the background sampling thread."""
        with self._lock:
            self._running = False

    def _sample_loop(self) -> None:
        while self._running:
            try:
                self.sample_now()
            except Exception as exc:
                logger.debug("Observability sample cycle error: %s", exc)
            time.sleep(self._interval)

    def sample_now(self) -> dict[str, Any]:
        """Perform an immediate sample of the host and all deployment/server containers."""
        # 1. Sample Host
        host_stats, new_cpu = _read_host_metrics(self._last_cpu_times)
        with self._lock:
            self._last_cpu_times = new_cpu
            self._latest_host = host_stats
            self._host_history.append(host_stats)
            if len(self._host_history) > self._max_history:
                self._host_history.pop(0)

        # 2. Sample Containers
        components: dict[str, dict[str, Any]] = {}
        try:
            client = self._client_provider()
            containers = client.containers.list(all=False)
        except Exception as exc:
            logger.debug("Failed to list Docker containers: %s", exc)
            containers = []

        now_ts = datetime.now(timezone.utc).isoformat()

        for c in containers:
            c_name = c.name
            # Track deployed app containers or known platform services
            is_app = c_name.startswith("app-") or "agentcloud" in c_name or "traefik" in c_name
            if not is_app:
                continue

            # Role classification
            role = "platform"
            if c_name.startswith("app-"):
                role = "deployed_app"
            elif "traefik" in c_name:
                role = "gateway"
            elif "postgres" in c_name:
                role = "database"
            elif "redis" in c_name:
                role = "cache"
            elif "backend" in c_name:
                role = "control_plane"
            elif "docker-tester" in c_name:
                role = "sandbox_runtime"
            elif "frontend" in c_name:
                role = "dashboard"

            try:
                metrics = MetricsCollector.collect_from_container(c_name, c)
                cpu_pct = metrics.cpu.percent if metrics.cpu.percent is not None else 0.0
                mem_mb = round(metrics.memory.used_bytes / (1024 * 1024), 2) if metrics.memory.used_bytes else 0.0
                mem_limit_mb = round(metrics.memory.limit_bytes / (1024 * 1024), 2) if metrics.memory.limit_bytes else 0.0
                pids = metrics.processes.count or 0

                net_rx_kb = round(metrics.network.rx_bytes / 1024.0, 1)
                net_tx_kb = round(metrics.network.tx_bytes / 1024.0, 1)

                comp_data = {
                    "id": c_name,
                    "name": c_name,
                    "role": role,
                    "status": c.status.upper(),
                    "timestamp": now_ts,
                    "cpu_percent": cpu_pct,
                    "memory_mb": mem_mb,
                    "memory_limit_mb": mem_limit_mb,
                    "pids": pids,
                    "net_rx_kb": net_rx_kb,
                    "net_tx_kb": net_tx_kb,
                }
                components[c_name] = comp_data

                with self._lock:
                    if c_name not in self._history:
                        self._history[c_name] = []
                    self._history[c_name].append(comp_data)
                    if len(self._history[c_name]) > self._max_history:
                        self._history[c_name].pop(0)
                    self._latest[c_name] = comp_data

            except Exception as exc:
                logger.debug("Failed to collect stats for container %s: %s", c_name, exc)

        return {"host": host_stats, "components": components}

    def get_snapshot(self) -> dict[str, Any]:
        """Return the latest snapshot of host and all components."""
        with self._lock:
            if not self._latest_host:
                self.sample_now()
            return {
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "host": dict(self._latest_host),
                "components": {k: dict(v) for k, v in self._latest.items()},
            }

    def get_history(self, limit: int = 60) -> dict[str, Any]:
        """Return historical samples for host and all components."""
        with self._lock:
            if not self._latest_host:
                self.sample_now()
            lim = max(1, min(limit, self._max_history))
            return {
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "host_history": [dict(x) for x in self._host_history[-lim:]],
                "components_history": {k: [dict(x) for x in v[-lim:]] for k, v in self._history.items()},
                "latest_components": {k: dict(v) for k, v in self._latest.items()},
            }

    def get_component_processes(self, name: str) -> list[dict[str, Any]]:
        """Fetch live process list inside a specific container."""
        try:
            client = self._client_provider()
            container = client.containers.get(name)
            processes = MetricsCollector.collect_processes_from_container(container)
            return [
                {
                    "pid": p.pid,
                    "command": p.command,
                    "cpu_percent": p.cpu_percent,
                    "status": p.status,
                }
                for p in processes
            ]
        except Exception as exc:
            logger.debug("Failed to inspect processes for %s: %s", name, exc)
            return []

