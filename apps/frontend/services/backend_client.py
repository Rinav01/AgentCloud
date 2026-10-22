"""Backend API adapter for AgentCloud FastAPI service."""

import os
import requests
from typing import Any

from data.mock_data import (
    get_demo_pipeline_stages,
    get_demo_kpis,
    get_demo_github_auth,
    get_demo_repository,
    get_demo_sandbox,
    get_demo_agent_execution,
    get_demo_testing,
    get_demo_git_ops,
    get_demo_logs,
)

DEFAULT_BACKEND_URL = os.getenv("BACKEND_URL", "http://localhost:8000")


class BackendClient:
    """Client for interacting with the AgentCloud FastAPI backend service."""

    def __init__(self, base_url: str = DEFAULT_BACKEND_URL):
        self.base_url = base_url.rstrip("/")

    def health(self) -> dict[str, Any]:
        """Check if backend API is reachable and healthy."""
        try:
            res = requests.get(f"{self.base_url}/", timeout=3)
            if res.status_code == 200:
                data = res.json()
                return {"online": True, "service": data.get("service"), "status": data.get("status")}
        except Exception:
            pass
        return {"online": False, "service": "AgentCloud Backend", "status": "offline"}

    def github_status(self, session_id: str | None = None) -> dict[str, Any]:
        """Fetch GitHub App authentication status."""
        if session_id:
            try:
                res = requests.get(
                    f"{self.base_url}/github/token",
                    params={"session_id": session_id},
                    timeout=5
                )
                if res.status_code == 200:
                    token_info = res.json()
                    demo = get_demo_github_auth()
                    demo["expires_at"] = token_info.get("expires_at", demo["expires_at"])
                    demo["status"] = "Connected"
                    return demo
            except Exception:
                pass
        return get_demo_github_auth()

    def repository(self, session_id: str | None = None) -> dict[str, Any]:
        """Fetch authorized repositories from backend or fallback."""
        if session_id:
            try:
                res = requests.get(
                    f"{self.base_url}/github/repositories",
                    params={"session_id": session_id},
                    timeout=5
                )
                if res.status_code == 200:
                    repos = res.json().get("repositories", [])
                    if repos:
                        demo = get_demo_repository()
                        first = repos[0]
                        demo["full_name"] = first.get("full_name", demo["full_name"])
                        demo["name"] = first.get("name", demo["name"])
                        demo["default_branch"] = first.get("default_branch", demo["default_branch"])
                        
                        size_kb = first.get("size", 0)
                        if size_kb > 1024:
                            demo["size"] = f"{round(size_kb / 1024, 2)} MB"
                        else:
                            demo["size"] = f"{size_kb} KB"
                            
                        return demo
            except Exception:
                pass
        return get_demo_repository()

    def sandbox_status(self, sandbox_id: str | None = None) -> dict[str, Any]:
        """Fetch real-time snapshot of active sandbox if available."""
        if sandbox_id:
            try:
                res = requests.get(f"{self.base_url}/sandboxes/{sandbox_id}", timeout=5)
                if res.status_code == 200:
                    snapshot = res.json()
                    return {
                        "sandbox_id": snapshot.get("sandbox_id", sandbox_id),
                        "container_id": snapshot.get("container_id", "cnt-live"),
                        "status": snapshot.get("state", "RUNNING"),
                        "cpu_limit": "2.0 Cores",
                        "memory_limit": "2048 MB",
                        "security_features": get_demo_sandbox()["security_features"],
                        "available_tech": get_demo_sandbox()["available_tech"],
                    }
            except Exception:
                pass
        return get_demo_sandbox()

    def execution(self, sandbox_id: str | None = None) -> dict[str, Any]:
        """Fetch remediation or deployment execution status."""
        if sandbox_id:
            try:
                res = requests.get(f"{self.base_url}/remediate/{sandbox_id}/status", timeout=5)
                if res.status_code == 200:
                    status_data = res.json()
                    demo = get_demo_agent_execution()
                    demo["task"] = f"Remediation job for sandbox {sandbox_id}"
                    demo["test_status"] = status_data.get("status", "RUNNING")
                    return demo
            except Exception:
                pass
        return get_demo_agent_execution()

    def tests(self) -> dict[str, Any]:
        """Fetch test execution results."""
        return get_demo_testing()

    def git_status(self, sandbox_id: str | None = None) -> dict[str, Any]:
        """Fetch Git diff and push status from backend if available."""
        if sandbox_id:
            try:
                res = requests.get(f"{self.base_url}/remediate/{sandbox_id}/changes", timeout=5)
                if res.status_code == 200:
                    changes_data = res.json()
                    demo = get_demo_git_ops()
                    summary = changes_data.get("summary", {})
                    demo["insertions"] = summary.get("total_insertions", 214)
                    demo["deletions"] = summary.get("total_deletions", 73)
                    demo["files_changed_count"] = summary.get("files_modified", 7)
                    return demo
            except Exception:
                pass
        return get_demo_git_ops()

    def metrics(self) -> dict[str, Any]:
        """Fetch aggregated KPI metrics."""
        return get_demo_kpis()

    def logs(self, sandbox_id: str | None = None) -> list[dict[str, Any]]:
        """Fetch structured execution logs."""
        if sandbox_id:
            try:
                res = requests.get(f"{self.base_url}/sandboxes/{sandbox_id}/logs", timeout=5)
                if res.status_code == 200:
                    logs_list = res.json()
                    if logs_list:
                        return [
                            {
                                "time": item.get("timestamp", "10:31:00"),
                                "level": item.get("level", "INFO").upper(),
                                "service": item.get("service", "SANDBOX").upper(),
                                "msg": item.get("message", ""),
                            }
                            for item in logs_list
                        ]
            except Exception:
                pass
        return get_demo_logs()

    def start_execution(self, session_id: str | None = None, repository_id: int | None = None) -> dict[str, Any]:
        """Trigger backend deployment/remediation workflow if available, or return demo workflow handle."""
        if session_id and repository_id:
            try:
                res = requests.post(
                    f"{self.base_url}/deployments",
                    json={"session_id": session_id, "repository_id": repository_id},
                    timeout=10
                )
                if res.status_code in (200, 202):
                    return res.json()
            except Exception:
                pass
        return {"id": "dep-demo-994827", "status": "QUEUED", "message": "Demo workflow started"}
