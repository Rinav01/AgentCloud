"""Typed HTTP client for the docker-tester service (the only component with Docker access)."""

from __future__ import annotations

from typing import Any, Iterator

import httpx


class DockerTesterError(RuntimeError):
    def __init__(
        self,
        message: str,
        status_code: int | None = None,
        *,
        error_code: str | None = None,
        container_logs: str = "",
        timed_out: bool = False,
        exit_code: int | None = None,
        previous_revision_kept: bool = False,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.error_code = error_code
        self.container_logs = container_logs
        self.timed_out = timed_out
        self.exit_code = exit_code
        self.previous_revision_kept = previous_revision_kept


class DockerTesterClient:
    def __init__(
        self,
        base_url: str | None,
        token: str,
        transport: httpx.BaseTransport | None = None,
        timeout: float = 120.0,
        client: httpx.Client | None = None,
    ) -> None:
        if not base_url:
            raise DockerTesterError("DOCKER_TESTER_URL is not configured")
        self.base_url = base_url.rstrip("/")
        self._client = client or httpx.Client(
            base_url=self.base_url,
            headers={"Authorization": f"Bearer {token}"} if token else {},
            timeout=httpx.Timeout(timeout, connect=10.0),
            transport=transport,
        )

    def _request(self, method: str, path: str, *, timeout: float | None = None, **kwargs: Any) -> Any:
        if timeout is not None:
            kwargs["timeout"] = httpx.Timeout(timeout, connect=10.0)
        try:
            response = self._client.request(method, path, **kwargs)
        except httpx.HTTPError as exc:
            raise DockerTesterError(f"Docker service request to {path} failed: {type(exc).__name__}") from exc
        if response.status_code >= 400:
            err_body: dict[str, Any] = {}
            try:
                parsed = response.json()
                if isinstance(parsed, dict):
                    err_body = parsed
            except ValueError:
                pass
            detail = err_body.get("detail")
            err_code = err_body.get("error")
            c_logs = str(err_body.get("container_logs") or "")
            timed_out = bool(err_body.get("timed_out"))
            exit_code = err_body.get("exit_code")
            prev_kept = bool(err_body.get("previous_revision_kept"))
            prefix = "Previous version is still live; new version failed to start. " if prev_kept else ""
            msg = f"{prefix}Docker service {method} {path} returned {response.status_code}: {detail or 'error'}"
            if c_logs:
                tail = "\n".join(c_logs.strip().splitlines()[-15:])
                msg = f"{msg}\nContainer logs:\n{tail}"
            raise DockerTesterError(
                msg,
                response.status_code,
                error_code=err_code,
                container_logs=c_logs,
                timed_out=timed_out,
                exit_code=exit_code,
                previous_revision_kept=prev_kept,
            )
        if response.headers.get("content-type", "").startswith("application/json"):
            return response.json()
        return response.text

    # -- health ----------------------------------------------------------------
    def ready(self) -> dict[str, Any]:
        return self._request("GET", "/readyz", timeout=5)

    # -- workspaces ------------------------------------------------------------
    def create_workspace(self, repo_full_name: str, clone_url: str, ref: str | None, github_token: str) -> dict[str, Any]:
        return self._request(
            "POST", "/workspaces", timeout=300,
            json={"repo_full_name": repo_full_name, "clone_url": clone_url, "ref": ref, "github_token": github_token},
        )

    def analyze(self, sandbox_id: str) -> dict[str, Any]:
        return self._request("POST", f"/workspaces/{sandbox_id}/analyze", timeout=240)

    def diff(self, sandbox_id: str) -> dict[str, Any]:
        return self._request("GET", f"/workspaces/{sandbox_id}/diff")

    def changes(self, sandbox_id: str) -> list[dict[str, Any]]:
        return self._request("GET", f"/workspaces/{sandbox_id}/changes")["changes"]

    def build(
        self,
        sandbox_id: str,
        deployment_id: str,
        commit_sha: str,
        context: str,
        dockerfile: str,
        *,
        low_memory_mode: bool = False,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "deployment_id": deployment_id,
            "commit_sha": commit_sha,
            "context": context,
            "dockerfile": dockerfile,
        }
        if low_memory_mode:
            payload["low_memory_mode"] = True
        return self._request(
            "POST", f"/workspaces/{sandbox_id}/build", timeout=1800,
            json=payload,
        )

    def get_build_logs(self, sandbox_id: str, offset: int = 0) -> dict[str, Any]:
        try:
            return self._request(
                "GET", f"/workspaces/{sandbox_id}/build/logs", params={"offset": offset}, timeout=5
            )
        except DockerTesterError as exc:
            if exc.status_code == 404:
                return {"lines": [], "next_offset": offset, "done": True}
            raise

    def delete_workspace(self, sandbox_id: str) -> dict[str, Any]:
        try:
            return self._request("DELETE", f"/workspaces/{sandbox_id}")
        except DockerTesterError as exc:
            if exc.status_code == 404:
                return {"status": "already_deleted"}
            raise

    def list_workspaces(self) -> list[dict[str, Any]]:
        try:
            return self._request("GET", "/workspaces").get("workspaces", [])
        except DockerTesterError as exc:
            if exc.status_code == 404:
                return []
            raise

    def reap_workspaces(self, idle_seconds: int = 300) -> dict[str, Any]:
        try:
            return self._request("POST", "/workspaces/reap", params={"idle_seconds": idle_seconds})
        except DockerTesterError as exc:
            if exc.status_code == 404:
                return {"cleaned": [], "active_sandboxes": 0}
            raise

    # -- test / deploy / apps --------------------------------------------------
    def test(self, payload: dict[str, Any]) -> dict[str, Any]:
        return self._request("POST", "/test", json=payload, timeout=600)

    def deploy(self, payload: dict[str, Any]) -> dict[str, Any]:
        return self._request("POST", "/deploy", json=payload, timeout=300)

    def rollback_app(self, slug: str, payload: dict[str, Any]) -> dict[str, Any]:
        return self._request("POST", f"/apps/{slug}/rollback", json=payload, timeout=300)

    def list_apps(self) -> list[dict[str, Any]]:
        return self._request("GET", "/apps")["apps"]

    def stop_app(self, slug: str) -> dict[str, Any]:
        return self._request("POST", f"/apps/{slug}/stop")

    def start_app(self, slug: str) -> dict[str, Any]:
        return self._request("POST", f"/apps/{slug}/start")

    def set_idle_policy(self, slug: str, enabled: bool) -> dict[str, Any]:
        return self._request("PUT", f"/apps/{slug}/idle-policy", json={"enabled": enabled})

    def remove_app(self, slug: str) -> dict[str, Any]:
        return self._request("DELETE", f"/apps/{slug}")

    def app_logs(self, slug: str, tail: int = 200) -> str:
        return self._request("GET", f"/apps/{slug}/logs", params={"tail": tail})

    def stream(self, path: str, params: dict[str, Any] | None = None) -> Iterator[str]:
        """Yield raw SSE lines from a docker-tester streaming endpoint."""
        with self._client.stream("GET", path, params=params, timeout=httpx.Timeout(None, connect=10.0)) as response:
            if response.status_code >= 400:
                raise DockerTesterError(f"Stream {path} returned {response.status_code}", response.status_code)
            for line in response.iter_lines():
                yield line

    # -- databases (Fix 2 provisioned Postgres) --------------------------------
    def provision_database(self, deployment_id: str, db_name: str = "app") -> dict[str, Any]:
        return self._request(
            "POST", "/databases/provision", json={"deployment_id": deployment_id, "db_name": db_name}, timeout=120
        )

    def migrate_database(
        self,
        deployment_id: str,
        image: str,
        database_url: str,
        *,
        db_network: str | None = None,
        seed_command: str | None = None,
        run_seed: bool = False,
    ) -> dict[str, Any]:
        return self._request(
            "POST",
            "/databases/migrate",
            json={
                "deployment_id": deployment_id,
                "image": image,
                "database_url": database_url,
                "db_network": db_network,
                "seed_command": seed_command,
                "run_seed": run_seed,
            },
            timeout=300,
        )

    def cleanup_database(self, deployment_id: str) -> dict[str, Any]:
        try:
            return self._request("DELETE", f"/databases/{deployment_id}", timeout=60)
        except DockerTesterError as exc:
            if exc.status_code == 404:
                return {"status": "already_deleted"}
            raise

    # -- observability (read-only) ---------------------------------------------
    def sandbox_get(self, sandbox_id: str, suffix: str = "", params: dict[str, Any] | None = None) -> Any:
        return self._request("GET", f"/sandboxes/{sandbox_id}{suffix}", params=params)

    def server_metrics(self, history: bool = True, limit: int = 60) -> dict[str, Any]:
        return self._request("GET", "/metrics/server", params={"history": str(history).lower(), "limit": limit})

    def component_processes(self, name: str) -> dict[str, Any]:
        return self._request("GET", f"/metrics/components/{name}/processes")

    def inspect_app(
        self,
        target_id: str,
        repo_name: str | None = None,
        public_url: str = "",
        health_endpoint: str | None = None,
    ) -> dict[str, Any] | None:
        params: dict[str, Any] = {}
        if repo_name:
            params["repo_name"] = repo_name
        if public_url:
            params["public_url"] = public_url
        if health_endpoint:
            params["health_endpoint"] = health_endpoint
        try:
            return self._request("GET", f"/apps/{target_id}/inspect", params=params, timeout=10)
        except DockerTesterError as exc:
            if exc.status_code == 404:
                return None
            raise

    def app_metrics_history(self, target_id: str, repo_name: str | None = None, limit: int = 50) -> list[dict[str, Any]] | None:
        params: dict[str, Any] = {"limit": limit}
        if repo_name:
            params["repo_name"] = repo_name
        try:
            return self._request("GET", f"/apps/{target_id}/metrics", params=params, timeout=10).get("history")
        except DockerTesterError as exc:
            if exc.status_code == 404:
                return None
            raise

    def app_processes(self, target_id: str, repo_name: str | None = None) -> list[dict[str, Any]] | None:
        params = {"repo_name": repo_name} if repo_name else None
        try:
            return self._request("GET", f"/apps/{target_id}/processes", params=params, timeout=10).get("processes")
        except DockerTesterError as exc:
            if exc.status_code == 404:
                return None
            raise

    def app_security(self, target_id: str, repo_name: str | None = None) -> list[dict[str, Any]] | None:
        params = {"repo_name": repo_name} if repo_name else None
        try:
            return self._request("GET", f"/apps/{target_id}/security", params=params, timeout=10).get("controls")
        except DockerTesterError as exc:
            if exc.status_code == 404:
                return None
            raise
