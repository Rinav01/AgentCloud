"""Live Docker container inspection, health probing, cgroup metrics, and process tree extraction via docker-tester."""

from __future__ import annotations

import logging
import time
from typing import Any

logger = logging.getLogger("agentcloud.backend.live_inspector")

_inspect_cache: dict[str, tuple[float, dict[str, Any]]] = {}
CACHE_TTL_SECONDS = 2.5


def find_live_container(target_id: str, repo_name: str | None = None):
    """Deprecated direct-Docker lookup; control plane delegates all container inspection to docker-tester."""
    return None


def _docker_tester_client():
    """Return configured DockerTesterClient if DOCKER_TESTER_URL is set, else None."""
    try:
        from config import settings
        if not settings.DOCKER_TESTER_URL:
            return None
        from dependencies import get_docker_tester
        return get_docker_tester()
    except Exception:
        return None


def inspect_live_deployment(deployment_id: str, repo_name: str | None = None, public_url: str = "") -> dict[str, Any] | None:
    """Return live container metadata, health probe results, and logs via docker-tester."""
    now = time.monotonic()
    cached = _inspect_cache.get(deployment_id)
    if cached and (now - cached[0]) < CACHE_TTL_SECONDS:
        res = dict(cached[1])
        if public_url and isinstance(res.get("deployment_handle"), dict):
            res["deployment_handle"] = {**res["deployment_handle"], "url": public_url}
        return res

    tester = _docker_tester_client()
    if tester is None:
        return None
    try:
        remote = tester.inspect_app(deployment_id, repo_name=repo_name, public_url=public_url)
        if remote is not None:
            _inspect_cache[deployment_id] = (now, remote)
            if remote.get("sandbox_id"):
                _inspect_cache[remote["sandbox_id"]] = (now, remote)
            return remote
    except Exception as exc:
        logger.debug("docker-tester inspect_app failed (%s)", exc)
    return None


def get_live_metrics_history(target_id: str, repo_name: str | None = None, limit: int = 50) -> list[dict[str, Any]] | None:
    """Return rolling history of real cgroup metrics for the container via docker-tester."""
    tester = _docker_tester_client()
    if tester is None:
        return None
    try:
        return tester.app_metrics_history(target_id, repo_name=repo_name, limit=limit)
    except Exception as exc:
        logger.debug("docker-tester app_metrics_history failed (%s)", exc)
    return None


def get_live_processes(target_id: str, repo_name: str | None = None) -> list[dict[str, Any]] | None:
    """Return real running processes inside the container via docker-tester."""
    tester = _docker_tester_client()
    if tester is None:
        return None
    try:
        return tester.app_processes(target_id, repo_name=repo_name)
    except Exception as exc:
        logger.debug("docker-tester app_processes failed (%s)", exc)
    return None


def get_live_security_controls(target_id: str, repo_name: str | None = None) -> list[dict[str, Any]] | None:
    """Inspect real container HostConfig & Config via docker-tester."""
    tester = _docker_tester_client()
    if tester is None:
        return None
    try:
        return tester.app_security(target_id, repo_name=repo_name)
    except Exception as exc:
        logger.debug("docker-tester app_security failed (%s)", exc)
    return None
