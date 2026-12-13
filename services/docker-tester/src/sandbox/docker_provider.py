"""DockerSandboxProvider: Concrete Docker-based sandbox execution provider."""

import io
import os
import shutil
import time
import uuid
import tempfile
import concurrent.futures
from pathlib import Path
from typing import IO

import docker
import docker.errors

from sandbox.base import SandboxProvider, ExecutionResult, SandboxMetrics, SandboxLogs
from sandbox.config import SandboxConfig
from sandbox.exceptions import (
    SandboxResourceError,
    SandboxExecutionError,
    SandboxSecurityError,
    SandboxNotFoundError,
)


class DockerSandboxProvider(SandboxProvider):
    """Concrete SandboxProvider implementation using Docker SDK for Python (docker-py).
    
    Enforces isolated networking, unprivileged container execution, resource limits,
    workspace isolation, and execution timeouts.
    """

    def __init__(self, docker_client: docker.DockerClient | None = None) -> None:
        self._client = docker_client
        self._sandbox_id: str | None = None
        self._config: SandboxConfig | None = None
        self._container = None
        self._network = None
        self._workspace_path: Path | None = None
        self._is_active: bool = False

    @property
    def client(self) -> docker.DockerClient:
        """Lazy-loaded or injected Docker client instance."""
        if self._client is None:
            try:
                self._client = docker.from_env()
            except Exception as e:
                raise SandboxResourceError(f"Failed to connect to Docker daemon: {e}") from e
        return self._client

    @property
    def sandbox_id(self) -> str | None:
        """The identifier of the active sandbox."""
        return self._sandbox_id

    @property
    def is_active(self) -> bool:
        """True if the container and sandbox resources are provisioned and active."""
        return self._is_active

    @property
    def workspace_path(self) -> Path | None:
        """Host workspace directory path."""
        return self._workspace_path

    @property
    def container(self):
        """Underlying Docker container instance (if created)."""
        return self._container

    @property
    def network(self):
        """Underlying Docker network instance (if created)."""
        return self._network

    def attach(self, sandbox_id: str) -> None:
        """Attach to an existing active container for this sandbox."""
        self._sandbox_id = sandbox_id
        cnt_name = sandbox_id if sandbox_id.startswith("sbx-cnt-") else f"sbx-cnt-{sandbox_id}"
        try:
            self._container = self.client.containers.get(cnt_name)
            self._is_active = True
        except Exception:
            try:
                self._container = self.client.containers.get(sandbox_id)
                self._is_active = True
            except Exception as e:
                raise SandboxNotFoundError(f"Sandbox container for '{sandbox_id}' not found") from e

    def create(self, config: SandboxConfig) -> str:
        """Provision the isolated Docker sandbox environment.
        
        Steps:
        1. Generate unique sandbox ID.
        2. Create isolated Docker network scoped to this sandbox.
        3. Create isolated host workspace directory.
        4. Apply cpu_limit, memory_limit, and pids_limit from config.
        5. Enforce unprivileged execution and prohibit mounting docker.sock.
        6. Start container with detached keepalive process.
        """
        self._config = config
        self._sandbox_id = f"sbx-{uuid.uuid4().hex[:12]}"
        container_name = f"sbx-cnt-{self._sandbox_id}"
        network_name = f"sbx-net-{self._sandbox_id}"

        try:
            # 1. Create temporary workspace directory on host
            base_root = (
                Path(config.workspace_root)
                if config.workspace_root
                else Path(tempfile.gettempdir()) / "agentcloud_sandboxes"
            )
            self._workspace_path = base_root / self._sandbox_id
            self._workspace_path.mkdir(parents=True, exist_ok=True)

            # 2. Create isolated Docker network
            is_internal = config.network_policy == "none" or (
                config.network_policy == "restricted_egress" and bool(config.egress_proxy_url)
            )
            network_driver_opts = {
                "com.docker.network.bridge.enable_icc": "false"  # Prevent inter-container chatter
            }
            allowlist_csv = ",".join(config.egress_allowlist)
            self._network = self.client.networks.create(
                name=network_name,
                driver="bridge",
                internal=is_internal,
                options=network_driver_opts,
                labels={
                    "agentcloud.sandbox.id": self._sandbox_id,
                    "agentcloud.managed": "true",
                    "agentcloud.network_policy": config.network_policy,
                    "agentcloud.egress.allowlist": allowlist_csv,
                }
            )

            # 3. Security guards: verify no privileged container or docker.sock mounts
            volumes = {
                str(self._workspace_path.resolve()): {
                    "bind": "/workspace",
                    "mode": "rw"
                }
            }

            for host_source in volumes.keys():
                if "docker.sock" in host_source.lower():
                    raise SandboxSecurityError("Mounting docker.sock into sandbox containers is strictly forbidden.")

            sandbox_env = {"HOME": "/tmp"}
            if config.network_policy == "restricted_egress":
                sandbox_env["AGENTCLOUD_EGRESS_ALLOWLIST"] = allowlist_csv
                if config.egress_proxy_url:
                    sandbox_env["HTTP_PROXY"] = config.egress_proxy_url
                    sandbox_env["HTTPS_PROXY"] = config.egress_proxy_url
                    sandbox_env["NO_PROXY"] = "localhost,127.0.0.1"

            # 4. Create and start container with explicit resource limits from SandboxConfig
            optional_kwargs = {"user": config.run_as_user} if config.run_as_user else {}
            self._container = self.client.containers.create(
                image=config.base_image,
                name=container_name,
                # Loop so PID 1 survives the `kill -9 -1` issued on exec timeouts
                # (that kills the sleep child; a bare `wait` would then exit).
                command=["sh", "-c", "trap 'exit 0' TERM INT; while :; do sleep infinity & wait; done"],
                working_dir="/workspace",
                volumes=volumes,
                network=network_name,
                nano_cpus=config.nano_cpus,
                mem_limit=config.memory_limit_bytes,
                pids_limit=config.pids_limit,
                privileged=False,
                cap_drop=["ALL"],
                security_opt=["no-new-privileges:true"],
                labels={
                    "agentcloud.sandbox.id": self._sandbox_id,
                    "agentcloud.managed": "true",
                    "agentcloud.network_policy": config.network_policy,
                    "agentcloud.egress.allowlist": allowlist_csv,
                },
                environment=sandbox_env,
                detach=True,
                **optional_kwargs,
            )

            self._container.start()
            self._is_active = True

            if config.setup_commands:
                for cmd in config.setup_commands:
                    res = self.execute(cmd, timeout_seconds=120)
                    if res.exit_code != 0:
                        raise SandboxResourceError(f"Sandbox setup command failed: '{cmd}'\nStdout: {res.stdout}\nStderr: {res.stderr}")

            return self._sandbox_id

        except Exception as e:
            # If any failure occurs during creation, guarantee teardown of partial resources
            self.destroy()
            if isinstance(e, (SandboxSecurityError, SandboxResourceError)):
                raise
            raise SandboxResourceError(f"Failed to create Docker sandbox '{self._sandbox_id}': {e}") from e

    def execute(
        self,
        command: str | list[str],
        timeout_seconds: int | None = None,
        environment: dict[str, str] | None = None,
        workdir: str | None = None,
    ) -> ExecutionResult:
        """Execute a command inside the sandbox container with timeout enforcement.

        ``environment`` is passed to the exec call only (never persisted in the container
        config), which is how one-shot credentials reach git without touching argv or disk.
        """
        if not self._is_active or self._container is None:
            raise SandboxExecutionError("Cannot execute command: sandbox container is not active.")

        effective_timeout = (
            timeout_seconds
            if timeout_seconds is not None
            else (self._config.execution_timeout_seconds if self._config else 30)
        )

        cmd = ["sh", "-c", command] if isinstance(command, str) else command
        start_time = time.monotonic()

        def _run_exec():
            # exec_run with demux=True separates stdout and stderr streams
            exec_kwargs = {"environment": environment} if environment else {}
            exec_res = self._container.exec_run(
                cmd=cmd,
                workdir=workdir or "/workspace",
                demux=True,
                **exec_kwargs,
            )
            return exec_res

        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as executor:
            future = executor.submit(_run_exec)
            try:
                exec_result = future.result(timeout=effective_timeout)
                duration = round(time.monotonic() - start_time, 4)

                exit_code = exec_result.exit_code
                stdout_bytes, stderr_bytes = exec_result.output or (b"", b"")
                stdout = stdout_bytes.decode("utf-8", errors="replace") if stdout_bytes else ""
                stderr = stderr_bytes.decode("utf-8", errors="replace") if stderr_bytes else ""

                return ExecutionResult(
                    exit_code=exit_code,
                    stdout=stdout,
                    stderr=stderr,
                    duration_seconds=duration,
                    timed_out=False
                )

            except concurrent.futures.TimeoutError:
                duration = round(time.monotonic() - start_time, 4)
                # Kill running child processes inside container on timeout
                try:
                    self._container.exec_run(
                        cmd=["sh", "-c", "kill -9 -1 || true"],
                        workdir="/workspace"
                    )
                except Exception:
                    pass

                return ExecutionResult(
                    exit_code=124,  # Standard timeout exit code
                    stdout="",
                    stderr=f"Command timed out and was killed after exceeding limit of {effective_timeout}s.",
                    duration_seconds=duration,
                    timed_out=True
                )
            except Exception as e:
                duration = round(time.monotonic() - start_time, 4)
                raise SandboxExecutionError(f"Command execution error: {e}") from e

    def upload_file(self, source: bytes | str | Path | IO, destination_path: str) -> None:
        """Upload file content into the sandbox workspace directory."""
        if not self._is_active or self._workspace_path is None:
            raise SandboxResourceError("Cannot upload file: sandbox workspace is not active.")

        dest_rel = Path(destination_path)
        if dest_rel.is_absolute():
            # If path starts with /workspace, strip it to map to host workspace
            dest_parts = dest_rel.parts
            if len(dest_parts) > 1 and dest_parts[1] == "workspace":
                dest_rel = Path(*dest_parts[2:])
            else:
                dest_rel = Path(*dest_parts[1:])

        target_file = (self._workspace_path / dest_rel).resolve()
        workspace_resolved = self._workspace_path.resolve()

        # Security check against directory traversal attacks
        try:
            target_file.relative_to(workspace_resolved)
        except ValueError:
            raise SandboxSecurityError(f"Destination path '{destination_path}' attempts path traversal outside workspace.")

        target_file.parent.mkdir(parents=True, exist_ok=True)

        try:
            if isinstance(source, bytes):
                target_file.write_bytes(source)
            elif isinstance(source, str):
                target_file.write_text(source, encoding="utf-8")
            elif isinstance(source, Path):
                shutil.copyfile(source, target_file)
            elif hasattr(source, "read"):
                content = source.read()
                if isinstance(content, str):
                    target_file.write_text(content, encoding="utf-8")
                else:
                    target_file.write_bytes(content)
            else:
                raise SandboxResourceError(f"Unsupported source type: {type(source).__name__}")
        except Exception as e:
            if isinstance(e, SandboxSecurityError):
                raise
            raise SandboxResourceError(f"Failed to upload file to '{destination_path}': {e}") from e

    def isolate_network(self) -> None:
        """Disconnect the container from every network, leaving it with loopback only.

        Used after cloning: the agent and analyzer never need egress, so this is what makes
        ``restricted_egress`` actually restrictive once the repository is on disk.
        """
        if self._container is None:
            return
        try:
            self._container.reload()
            attached = list((self._container.attrs.get("NetworkSettings", {}).get("Networks") or {}).keys())
        except Exception:
            attached = []
        if self._network is not None and self._network.name not in attached:
            attached.append(self._network.name)
        for name in attached:
            try:
                self.client.networks.get(name).disconnect(self._container, force=True)
            except Exception:
                pass

    def collect_logs(self) -> SandboxLogs:
        """Retrieve stdout and stderr logs from the container."""
        if self._container is None:
            return SandboxLogs(stdout="", stderr="")

        try:
            stdout_bytes = self._container.logs(stdout=True, stderr=False) or b""
            stderr_bytes = self._container.logs(stdout=False, stderr=True) or b""

            stdout = stdout_bytes.decode("utf-8", errors="replace")
            stderr = stderr_bytes.decode("utf-8", errors="replace")
            return SandboxLogs(stdout=stdout, stderr=stderr)
        except Exception as e:
            raise SandboxResourceError(f"Failed to collect logs from sandbox '{self._sandbox_id}': {e}") from e

    def collect_metrics(self) -> SandboxMetrics:
        """Sample CPU, memory, and PIDs usage from the active container."""
        if not self._is_active or self._container is None:
            raise SandboxResourceError("Cannot collect metrics: sandbox container is not active.")

        try:
            stats = self._container.stats(stream=False)
            
            # Calculate CPU percentage
            cpu_stats = stats.get("cpu_stats", {})
            precpu_stats = stats.get("precpu_stats", {})
            
            cpu_usage = cpu_stats.get("cpu_usage", {}).get("total_usage", 0)
            precpu_usage = precpu_stats.get("cpu_usage", {}).get("total_usage", 0)
            cpu_delta = cpu_usage - precpu_usage

            system_usage = cpu_stats.get("system_cpu_usage", 0)
            presystem_usage = precpu_stats.get("system_cpu_usage", 0)
            system_delta = system_usage - presystem_usage

            online_cpus = cpu_stats.get("online_cpus") or len(cpu_stats.get("cpu_usage", {}).get("percpu_usage", [1])) or 1
            cpu_percent = 0.0
            if system_delta > 0 and cpu_delta > 0:
                cpu_percent = round((cpu_delta / system_delta) * online_cpus * 100.0, 2)

            # Memory metrics
            memory_stats = stats.get("memory_stats", {})
            mem_usage = memory_stats.get("usage", 0)
            mem_limit = memory_stats.get("limit", self._config.memory_limit_bytes if self._config else 0)

            # PIDs metrics
            pids_stats = stats.get("pids_stats", {})
            pids_count = pids_stats.get("current", 0)

            return SandboxMetrics(
                cpu_percent=cpu_percent,
                memory_usage_bytes=mem_usage,
                memory_limit_bytes=mem_limit,
                pids_count=pids_count
            )
        except Exception as e:
            raise SandboxResourceError(f"Failed to collect metrics from sandbox '{self._sandbox_id}': {e}") from e

    def destroy(self) -> None:
        """Safely and idempotently tear down container, network, and workspace files."""
        # 1. Container teardown
        if self._container is not None:
            try:
                self._container.stop(timeout=2)
            except Exception:
                pass
            try:
                self._container.remove(force=True, v=True)
            except Exception:
                pass
            self._container = None

        # 2. Network teardown
        if self._network is not None:
            try:
                self._network.remove()
            except Exception:
                pass
            self._network = None

        # 3. Workspace directory teardown
        if self._workspace_path is not None:
            try:
                if self._workspace_path.exists():
                    shutil.rmtree(self._workspace_path, ignore_errors=True)
            except Exception:
                pass
            self._workspace_path = None

        self._is_active = False
