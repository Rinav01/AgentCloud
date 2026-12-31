"""Environment-driven settings for the dedicated AgentCloud app router."""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Mapping


@dataclass(frozen=True)
class RouterSettings:
    apps_domain: str = "kiitroboticsociety.in"
    control_plane_host: str = "agentcloud.kiitroboticsociety.in"
    router_bind: str = "127.0.0.1:8081"
    control_bind: str = "0.0.0.0:8082"
    control_token: str = ""
    docker_tester_url: str = "http://docker-tester:9999"
    docker_tester_token: str = ""
    upstream_timeout_seconds: float = 90.0
    keepalive_interval_seconds: float = 25.0
    max_request_body_bytes: int = 100 * 1024 * 1024  # 100 MB (Cloudflare free limit)
    rate_limit_per_ip_per_min: int = 600
    rate_limit_per_app_per_min: int = 3000
    max_concurrent_per_app: int = 200
    state_path: str = ""
    reconcile_interval_seconds: float = 30.0
    # Apps that opted in are stopped after this long without traffic (0 turns sleeping off).
    idle_sleep_seconds: float = 1800.0
    wake_timeout_seconds: float = 60.0

    @property
    def listen_host(self) -> str:
        host, _, _ = self.router_bind.rpartition(":")
        return host or "127.0.0.1"

    @property
    def listen_port(self) -> int:
        _, _, port = self.router_bind.rpartition(":")
        return int(port) if port.isdigit() else 8081

    @property
    def control_host(self) -> str:
        host, _, _ = self.control_bind.rpartition(":")
        return host or "0.0.0.0"

    @property
    def control_port(self) -> int:
        _, _, port = self.control_bind.rpartition(":")
        return int(port) if port.isdigit() else 8082

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> "RouterSettings":
        env = os.environ if env is None else env
        token = env.get("APP_ROUTER_TOKEN") or env.get("DOCKER_TESTER_TOKEN", "")
        return cls(
            apps_domain=env.get("APPS_DOMAIN", "kiitroboticsociety.in").strip().lower(),
            control_plane_host=env.get("CONTROL_PLANE_HOST", "agentcloud.kiitroboticsociety.in").strip().lower(),
            router_bind=env.get("APPS_ROUTER_BIND", "127.0.0.1:8081").strip(),
            control_bind=env.get("APP_ROUTER_CONTROL_BIND", "0.0.0.0:8082").strip(),
            control_token=token,
            docker_tester_url=env.get("DOCKER_TESTER_URL", "http://docker-tester:9999").rstrip("/"),
            docker_tester_token=env.get("DOCKER_TESTER_TOKEN", ""),
            upstream_timeout_seconds=float(env.get("UPSTREAM_TIMEOUT_SECONDS", "90")),
            keepalive_interval_seconds=float(env.get("KEEPALIVE_INTERVAL_SECONDS", "25")),
            max_request_body_bytes=int(env.get("MAX_REQUEST_BODY_BYTES", str(100 * 1024 * 1024))),
            rate_limit_per_ip_per_min=int(env.get("RATE_LIMIT_PER_IP_PER_MIN", "600")),
            rate_limit_per_app_per_min=int(env.get("RATE_LIMIT_PER_APP_PER_MIN", "3000")),
            max_concurrent_per_app=int(env.get("MAX_CONCURRENT_PER_APP", "200")),
            state_path=env.get("APP_ROUTER_STATE_PATH", "").strip(),
            reconcile_interval_seconds=max(5.0, float(env.get("RECONCILE_INTERVAL_SECONDS", "30"))),
            idle_sleep_seconds=max(0.0, float(env.get("APPS_IDLE_SLEEP_MINUTES") or "30") * 60),
        )
