"""SandboxProvider: Abstract base interface and provider-agnostic domain models.

This module defines the architectural contract for sandbox isolation backends.
It contains NO Docker-specific types, allowing alternative implementations
(e.g., Firecracker MicroVMs, gVisor runsc, Kata Containers, WebAssembly runtimes)
to plug seamlessly into SandboxManager without touching orchestration logic.
"""

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import IO
from sandbox.config import SandboxConfig


@dataclass(frozen=True)
class ExecutionResult:
    """Result of a command executed inside a sandbox environment."""
    exit_code: int
    stdout: str
    stderr: str
    duration_seconds: float
    timed_out: bool = False


@dataclass(frozen=True)
class SandboxMetrics:
    """Resource utilization snapshot from an active sandbox."""
    cpu_percent: float
    memory_usage_bytes: int
    memory_limit_bytes: int
    pids_count: int
    timestamp: datetime = field(default_factory=lambda: datetime.now(timezone.utc))


@dataclass(frozen=True)
class SandboxLogs:
    """Standard output and standard error log streams from a sandbox."""
    stdout: str
    stderr: str

    @property
    def combined(self) -> str:
        """Combined stdout and stderr log stream."""
        if not self.stdout:
            return self.stderr
        if not self.stderr:
            return self.stdout
        return f"{self.stdout}\n{self.stderr}"


class SandboxProvider(ABC):
    """Abstract interface defining the lifecycle and execution operations of a sandbox.
    
    Architectural Contract:
    -----------------------
    Any concrete sandbox provider must implement complete isolation, resource enforcement,
    and guaranteed idempotent destruction.
    
    MicroVM Implementation Reference:
    ---------------------------------
    When creating a `MicroVMSandboxProvider` (e.g. backed by AWS Firecracker or Cloud Hypervisor):
    1. `create(config)`:
       - Allocate a unique tap network device scoped to this VM.
       - Initialize a dedicated overlay/rootfs disk image from the configured base image.
       - Launch the hypervisor process with memory/vCPU cgroup limits mapped from SandboxConfig.
       - Establish an `AF_VSOCK` communication channel with an in-guest agent daemon.
    2. `execute(command)`:
       - Send execution payload over VSOCK to the in-guest agent.
       - Stream stdout/stderr back across VSOCK while maintaining a deadline timer.
       - Send SIGKILL to in-guest pid if execution_timeout_seconds is breached.
    3. `upload_file(source, destination_path)`:
       - Transfer file bytes over VSOCK or attach via virtio-fs shared filesystem.
    4. `collect_logs()`:
       - Query in-guest syslog or VSOCK agent log buffers.
    5. `collect_metrics()`:
       - Sample hypervisor host cgroup v2 metrics (`cpu.stat`, `memory.current`, `pids.current`).
    6. `destroy()`:
       - Send shutdown signal to Firecracker API; terminate hypervisor process.
       - Teardown tap network interface and scrub temporary disk overlay.
    """

    @property
    @abstractmethod
    def sandbox_id(self) -> str | None:
        """The unique identifier assigned to this sandbox instance."""
        pass

    @property
    @abstractmethod
    def is_active(self) -> bool:
        """True if the sandbox is provisioned and ready for execution."""
        pass

    @abstractmethod
    def create(self, config: SandboxConfig) -> str:
        """Provision the isolated sandbox environment and enforce resource limits.
        
        Args:
            config: SandboxConfig defining CPU, memory, PIDs, timeout, and network policies.
            
        Returns:
            The generated unique sandbox_id string.
            
        Raises:
            SandboxResourceError: If underlying sandbox provisioning fails.
            InvalidConfigError: If configuration cannot be applied by this provider.
        """
        pass

    def attach(self, sandbox_id: str) -> None:
        """Attach to an existing, active sandbox environment.
        
        Args:
            sandbox_id: The unique identifier of the existing sandbox.
            
        Raises:
            SandboxResourceError: If the sandbox cannot be found or attached to.
        """
        pass

    @abstractmethod
    def execute(self, command: str | list[str], timeout_seconds: int | None = None) -> ExecutionResult:
        """Execute a command synchronously inside the sandbox container/VM.
        
        Args:
            command: Shell command string or argument list to execute.
            timeout_seconds: Optional timeout override. If None, config.execution_timeout_seconds applies.
            
        Returns:
            ExecutionResult containing exit code, stdout, stderr, duration, and timed_out flag.
            
        Raises:
            SandboxExecutionError: If execution fails before or during command dispatch.
            SandboxTimeoutError: If the execution timeout is breached and process was terminated.
        """
        pass

    @abstractmethod
    def upload_file(self, source: bytes | str | Path | IO, destination_path: str) -> None:
        """Transfer a file or byte buffer into the sandbox workspace.
        
        Args:
            source: Raw bytes, string content, file path on host, or readable file-like object.
            destination_path: Absolute path or workspace-relative path inside sandbox.
            
        Raises:
            SandboxResourceError: If file upload fails or destination is prohibited.
        """
        pass

    @abstractmethod
    def collect_logs(self) -> SandboxLogs:
        """Retrieve stdout and stderr output logs produced by the sandbox.
        
        Returns:
            SandboxLogs dataclass with stdout, stderr, and combined views.
        """
        pass

    @abstractmethod
    def collect_metrics(self) -> SandboxMetrics:
        """Collect current CPU, memory, and process count utilization metrics.
        
        Returns:
            SandboxMetrics dataclass capturing resource usage at collection time.
            
        Raises:
            SandboxResourceError: If metrics cannot be read from the sandbox runtime.
        """
        pass

    @abstractmethod
    def destroy(self) -> None:
        """Tear down all resources associated with this sandbox.
        
        Invariants:
        - Must be completely idempotent (safe to call multiple times).
        - Must not raise if resources were never created or already deleted.
        - Must reclaim container/VM, isolated network, and host temp files.
        """
        pass
