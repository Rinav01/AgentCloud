"""Environment-driven settings for the docker-tester service.

Sandbox *limits* still live in ``SandboxConfig`` (the single source of truth); this
module only reads the values operators may override and hands them to SandboxConfig /
AppRuntimeConfig.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from typing import Mapping

from shared.public_url import PublicUrlConfig, build_public_url, load_public_url_config


def _bool(value: str | None, default: bool = False) -> bool:
    if value is None or value == "":
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _current_user() -> str | None:
    """'uid:gid' of this process on POSIX, so sandboxes write files we can read and delete."""
    if hasattr(os, "getuid") and hasattr(os, "getgid"):
        uid, gid = os.getuid(), os.getgid()
        return None if uid == 0 else f"{uid}:{gid}"
    return None


@dataclass(frozen=True)
class TesterSettings:
    __test__ = False  # name starts with "Test"; keep pytest from collecting it

    token: str = ""
    allow_unauthenticated: bool = False

    sandbox_image: str = "agentcloud-analyzer-sandbox:latest"
    workspace_root: str | None = None
    sandbox_run_as_user: str | None = None
    sandbox_memory_limit: str = "1g"
    sandbox_cpu_limit: float = 1.0
    sandbox_exec_timeout_seconds: int = 120
    max_concurrent_sandboxes: int = 8
    clone_timeout_seconds: int = 180
    git_host: str = "github.com"

    build_timeout_seconds: int = 900
    build_memory_limit: str = "4g"
    test_timeout_seconds: int = 90

    # No defaults: from_env() fails loudly if APPS_DOMAIN / APPS_SCHEME are unset.
    apps_domain: str = ""
    apps_scheme: str = ""
    apps_dev_port: int | None = None
    control_plane_host: str = ""
    apps_network: str = "agentcloud-apps"
    app_cpu_limit: float = 1.0
    app_memory_limit: str = "1g"
    app_pids_limit: int = 256
    app_run_as_user: str | None = "10001:10001"
    probe_ports: tuple[int, ...] = field(default=(8000, 3000, 80, 8080, 5000))

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> "TesterSettings":
        env = os.environ if env is None else env
        url_cfg = load_public_url_config(env)  # raises PublicUrlConfigError -> service refuses to start
        app_user = env.get("APP_RUN_AS_USER", "10001:10001").strip()
        return cls(
            token=env.get("DOCKER_TESTER_TOKEN", ""),
            allow_unauthenticated=_bool(env.get("DOCKER_TESTER_ALLOW_NO_AUTH")),
            sandbox_image=env.get("SANDBOX_IMAGE", "agentcloud-analyzer-sandbox:latest"),
            workspace_root=env.get("SANDBOX_WORKSPACE_ROOT") or None,
            sandbox_run_as_user=env.get("SANDBOX_RUN_AS_USER") or _current_user(),
            sandbox_memory_limit=env.get("SANDBOX_MEMORY_LIMIT", "1g"),
            sandbox_cpu_limit=float(env.get("SANDBOX_CPU_LIMIT", "1.0")),
            sandbox_exec_timeout_seconds=int(env.get("SANDBOX_EXEC_TIMEOUT_SECONDS", "120")),
            max_concurrent_sandboxes=int(env.get("MAX_CONCURRENT_SANDBOXES", "8")),
            clone_timeout_seconds=int(env.get("CLONE_TIMEOUT_SECONDS", "180")),
            git_host=env.get("GIT_HOST", "github.com"),
            build_timeout_seconds=int(env.get("BUILD_TIMEOUT_SECONDS", "900")),
            build_memory_limit=env.get("BUILD_MEMORY_LIMIT", "4g"),
            test_timeout_seconds=int(env.get("TEST_TIMEOUT_SECONDS", "90")),
            apps_domain=url_cfg.domain,
            apps_scheme=url_cfg.scheme,
            apps_dev_port=url_cfg.port,
            control_plane_host=env.get("CONTROL_PLANE_HOST", "").strip().lower(),
            apps_network=env.get("APPS_NETWORK", "agentcloud-apps"),
            app_cpu_limit=float(env.get("APP_CPU_LIMIT", "1.0")),
            app_memory_limit=env.get("APP_MEMORY_LIMIT", "1g"),
            app_pids_limit=int(env.get("APP_PIDS_LIMIT", "256")),
            app_run_as_user=app_user or None,
        )

    def app_url(self, slug: str) -> str:
        return build_public_url(slug, PublicUrlConfig(scheme=self.apps_scheme, domain=self.apps_domain, port=self.apps_dev_port))


settings = TesterSettings.from_env()
