"""SandboxManager: Orchestrator for sandbox lifecycle, isolation enforcement, and concurrency."""

import logging
import threading
import time
from pathlib import Path
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Callable, Generator

from sandbox.base import SandboxProvider, ExecutionResult, SandboxMetrics as LegacySandboxMetrics, SandboxLogs
from sandbox.cleanup import CleanupManager
from sandbox.config import SandboxConfig
from sandbox.docker_provider import DockerSandboxProvider
from sandbox.exceptions import (
    SandboxNotFoundError,
    MaxSandboxesExceededError,
    SandboxError,
)
from sandbox.lifecycle import SandboxLifecycle, SandboxState
from sandbox.observability.models import (
    SandboxMetrics,
    ProcessInfo,
    ServiceHealth,
    SecurityState,
    LogEvent,
    SandboxLifecycleEvent,
    SandboxSnapshot,
    SnapshotRuntime,
    SnapshotResources,
    SnapshotHealth,
    SnapshotNetwork,
)
from sandbox.observability.metrics_collector import MetricsCollector
from sandbox.observability.log_collector import LogCollector
from sandbox.observability.health_security_collector import HealthCollector, SecurityCollector
from sandbox.observability.warning_engine import WarningEngine
from sandbox.observability.store import ObservabilityStore

logger = logging.getLogger("agentcloud.sandbox.manager")


@dataclass
class SandboxInstance:
    """Internal container bundle holding state for an active sandbox."""
    sandbox_id: str
    config: SandboxConfig
    provider: SandboxProvider
    lifecycle: SandboxLifecycle
    created_at: float = field(default_factory=time.monotonic)
    last_used_at: float = field(default_factory=time.monotonic)


class SandboxManager:
    """High-level coordinator managing the lifecycle and security bounds of all sandboxes.
    
    Guarantees:
    - Strict enforcement of max_concurrent_sandboxes.
    - Lifecycle state machine advancement.
    - Guaranteed cleanup on success, exceptions, and timeouts via CleanupManager.
    - Full telemetry capture through the Observability layer.
    """

    def __init__(
        self,
        default_config: SandboxConfig | None = None,
        provider_factory: Callable[[], SandboxProvider] | None = None,
        cleanup_manager: CleanupManager | None = None,
        observability_store: ObservabilityStore | None = None,
        warning_engine: WarningEngine | None = None,
    ) -> None:
        self._default_config = default_config or SandboxConfig()
        self._provider_factory = provider_factory or (lambda: DockerSandboxProvider())
        self._cleanup_manager = cleanup_manager or CleanupManager()
        self._observability_store = observability_store or ObservabilityStore()
        self._warning_engine = warning_engine or WarningEngine()
        self._lock = threading.Lock()
        self._active_sandboxes: dict[str, SandboxInstance] = {}
        self._pending_creations: int = 0
        self._lifecycle_history_store: dict[str, SandboxLifecycle] = {}

    @property
    def active_sandboxes_count(self) -> int:
        """Current number of active sandboxes."""
        with self._lock:
            return len(self._active_sandboxes)

    @property
    def active_sandbox_ids(self) -> list[str]:
        """List of active sandbox IDs."""
        with self._lock:
            return list(self._active_sandboxes.keys())

    def get_lifecycle(self, sandbox_id: str) -> SandboxLifecycle | None:
        """Retrieve the lifecycle state machine and audit log for a sandbox."""
        with self._lock:
            if sandbox_id in self._active_sandboxes:
                return self._active_sandboxes[sandbox_id].lifecycle
            return self._lifecycle_history_store.get(sandbox_id)

    def create_sandbox(self, config: SandboxConfig | None = None) -> str:
        """Provision a new sandbox instance enforcing concurrency and lifecycle constraints.
        
        Args:
            config: Optional SandboxConfig override (uses default_config if not provided).
            
        Returns:
            The unique sandbox_id string.
            
        Raises:
            MaxSandboxesExceededError: If active sandboxes count reaches max_concurrent_sandboxes.
            SandboxResourceError: If provisioning underlying sandbox infrastructure fails.
        """
        effective_config = config or self._default_config

        # 1. Enforce max_concurrent_sandboxes cap (auto-reaping dead/idle sandboxes first)
        with self._lock:
            at_capacity = (len(self._active_sandboxes) + self._pending_creations) >= effective_config.max_concurrent_sandboxes
        if at_capacity:
            reaped = self.cleanup_stale_sandboxes(idle_ttl_seconds=900.0)
            if reaped:
                logger.info("Auto-reaped %d stale/dead sandbox(es) before provisioning: %s", len(reaped), reaped)
        with self._lock:
            if (len(self._active_sandboxes) + self._pending_creations) >= effective_config.max_concurrent_sandboxes:
                raise MaxSandboxesExceededError(
                    current_count=len(self._active_sandboxes) + self._pending_creations,
                    max_limit=effective_config.max_concurrent_sandboxes
                )
            self._pending_creations += 1

        provider = self._provider_factory()
        sandbox_id: str | None = None
        lifecycle: SandboxLifecycle | None = None

        try:
            # 2. Provision sandbox resources through the provider
            sandbox_id = provider.create(effective_config)
            
            # 3. Initialize state machine, register listeners, and advance to RUNNING
            lifecycle = SandboxLifecycle(sandbox_id)
            lifecycle.add_listener(lambda ev: self._observability_store.record_lifecycle_event(ev))
            
            self._observability_store.record_created(sandbox_id)
            self._observability_store.record_started(sandbox_id)

            lifecycle.transition_to(SandboxState.PREPARING, reason="Provisioning sandbox container and network")
            lifecycle.transition_to(SandboxState.RUNNING, reason="Sandbox container active and ready")

            # Evaluate enforced security state
            sec = SecurityCollector.inspect_security_state(effective_config, getattr(provider, "container", None))
            self._observability_store.record_security_state(sandbox_id, sec)

            instance = SandboxInstance(
                sandbox_id=sandbox_id,
                config=effective_config,
                provider=provider,
                lifecycle=lifecycle
            )

            # 4. Register in active sandboxes
            with self._lock:
                self._active_sandboxes[sandbox_id] = instance
                self._lifecycle_history_store[sandbox_id] = lifecycle

            logger.info("Sandbox '%s' successfully created and active.", sandbox_id)
            return sandbox_id

        except Exception as e:
            # 5. Guaranteed cleanup on ANY creation failure
            sid = sandbox_id or provider.sandbox_id or "failed-provision"
            logger.error("Failed to create sandbox: %s. Initiating guaranteed cleanup.", e)
            self._cleanup_manager.cleanup_sandbox(
                sandbox_id=sid,
                provider=provider,
                lifecycle=lifecycle,
                failure_reason=f"Creation failed: {e}"
            )
            if lifecycle is not None:
                with self._lock:
                    self._lifecycle_history_store[sid] = lifecycle
            raise
        finally:
            with self._lock:
                self._pending_creations = max(0, self._pending_creations - 1)

    def execute_in_sandbox(
        self,
        sandbox_id: str,
        command: str | list[str],
        timeout_seconds: int | None = None,
        environment: dict[str, str] | None = None,
        workdir: str | None = None,
    ) -> ExecutionResult:
        """Execute a command inside an active sandbox.

        ``environment``/``workdir`` are only forwarded when set, so providers that implement
        the minimal ``execute(command, timeout_seconds)`` contract keep working.
        """
        instance = self._get_active_instance(sandbox_id)
        lifecycle = instance.lifecycle

        # Ensure lifecycle state is RUNNING
        if lifecycle.current_state == SandboxState.COLLECTING:
            lifecycle.transition_to(SandboxState.RUNNING, reason="Resuming execution from collecting state")

        try:
            extra = {}
            if environment:
                extra["environment"] = environment
            if workdir:
                extra["workdir"] = workdir
            result = instance.provider.execute(command, timeout_seconds=timeout_seconds, **extra)
            return result
        except Exception as e:
            logger.error("Execution error in sandbox '%s': %s", sandbox_id, e)
            raise

    def collect_logs(self, sandbox_id: str) -> SandboxLogs:
        """Retrieve stdout and stderr log streams from the sandbox (legacy contract)."""
        instance = self._get_active_instance(sandbox_id)
        lifecycle = instance.lifecycle

        # Advance to COLLECTING state
        if lifecycle.current_state == SandboxState.RUNNING:
            lifecycle.transition_to(SandboxState.COLLECTING, reason="Collecting logs")

        try:
            logs = instance.provider.collect_logs()
            # Also ingest structured logs into observability store
            container = getattr(instance.provider, "container", None)
            if container is not None:
                events = LogCollector.collect_from_container(sandbox_id, container)
                self._observability_store.record_logs(sandbox_id, events)
            return logs
        finally:
            if lifecycle.current_state == SandboxState.COLLECTING:
                lifecycle.transition_to(SandboxState.RUNNING, reason="Log collection finished")

    def collect_metrics(self, sandbox_id: str) -> LegacySandboxMetrics:
        """Collect resource utilization metrics from the sandbox (legacy contract)."""
        instance = self._get_active_instance(sandbox_id)
        lifecycle = instance.lifecycle

        if lifecycle.current_state == SandboxState.RUNNING:
            lifecycle.transition_to(SandboxState.COLLECTING, reason="Collecting metrics")

        try:
            metrics = instance.provider.collect_metrics()
            # Also normalize and record in Observability store
            container = getattr(instance.provider, "container", None)
            started_at = self._observability_store.get_started_at(sandbox_id)
            norm_metrics = MetricsCollector.collect_from_container(
                sandbox_id=sandbox_id,
                container=container,
                config=instance.config,
                started_at=started_at,
            )
            self._observability_store.record_metrics(norm_metrics)
            self._warning_engine.evaluate(norm_metrics)
            return metrics
        finally:
            if lifecycle.current_state == SandboxState.COLLECTING:
                lifecycle.transition_to(SandboxState.RUNNING, reason="Metrics collection finished")

    def get_snapshot(self, sandbox_id: str) -> SandboxSnapshot:
        """Retrieve comprehensive real-time status snapshot of a sandbox."""
        with self._lock:
            instance = self._active_sandboxes.get(sandbox_id)
            lifecycle = (
                instance.lifecycle
                if instance is not None
                else self._lifecycle_history_store.get(sandbox_id)
            )

        if lifecycle is None:
            # Check if final snapshot was already recorded
            final_snap = self._observability_store.get_final_snapshot(sandbox_id)
            if final_snap is not None:
                return final_snap
            raise SandboxNotFoundError(f"Sandbox '{sandbox_id}' not found.")

        if instance is not None and getattr(instance.provider, "is_active", False):
            container = getattr(instance.provider, "container", None)
            started_at = self._observability_store.get_started_at(sandbox_id)
            metrics = MetricsCollector.collect_from_container(
                sandbox_id=sandbox_id,
                container=container,
                config=instance.config,
                started_at=started_at,
            )
            self._observability_store.record_metrics(metrics)
            self._warning_engine.evaluate(metrics)

            health = HealthCollector.inspect_container("main", container)
            security = SecurityCollector.inspect_security_state(instance.config, container)
            self._observability_store.record_security_state(sandbox_id, security)

            created_at = self._observability_store.get_created_at(sandbox_id)

            # Determine overall health
            overall_health = "healthy" if health.health == "healthy" else ("unhealthy" if health.health == "unhealthy" else "unknown")

            return SandboxSnapshot(
                sandbox_id=sandbox_id,
                state=lifecycle.current_state.value,
                created_at=created_at,
                started_at=started_at,
                runtime=SnapshotRuntime(
                    elapsed_seconds=metrics.runtime.elapsed_seconds,
                    timeout_seconds=metrics.runtime.timeout_seconds,
                    remaining_seconds=metrics.runtime.remaining_seconds,
                ),
                resources=SnapshotResources(
                    cpu_percent=metrics.cpu.percent,
                    memory_percent=metrics.memory.percent,
                    process_count=metrics.processes.count,
                ),
                health=SnapshotHealth(
                    overall=overall_health,
                    services=[health],
                ),
                network=SnapshotNetwork(
                    isolated=(instance.config.network_policy == "none"),
                    rx_bytes=metrics.network.rx_bytes,
                    tx_bytes=metrics.network.tx_bytes,
                ),
                security=security,
            )

        # Sandbox is destroyed/inactive: build snapshot from stored historical records
        final_snap = self._observability_store.get_final_snapshot(sandbox_id)
        if final_snap is not None:
            return final_snap

        latest_metrics = self._observability_store.get_latest_metrics(sandbox_id)
        sec = self._observability_store.get_security_state(sandbox_id) or SecurityState()
        created_at = self._observability_store.get_created_at(sandbox_id)
        started_at = self._observability_store.get_started_at(sandbox_id)

        return SandboxSnapshot(
            sandbox_id=sandbox_id,
            state=lifecycle.current_state.value,
            created_at=created_at,
            started_at=started_at,
            runtime=SnapshotRuntime(
                elapsed_seconds=latest_metrics.runtime.elapsed_seconds if latest_metrics else None,
                timeout_seconds=latest_metrics.runtime.timeout_seconds if latest_metrics else None,
                remaining_seconds=0.0,
            ),
            resources=SnapshotResources(
                cpu_percent=latest_metrics.cpu.percent if latest_metrics else None,
                memory_percent=latest_metrics.memory.percent if latest_metrics else None,
                process_count=latest_metrics.processes.count if latest_metrics else None,
            ),
            health=SnapshotHealth(
                overall="unknown",
                services=[ServiceHealth(service="main", status="stopped", health="unknown", restart_count=0)],
            ),
            network=SnapshotNetwork(
                isolated=None,
                rx_bytes=latest_metrics.network.rx_bytes if latest_metrics else None,
                tx_bytes=latest_metrics.network.tx_bytes if latest_metrics else None,
            ),
            security=sec,
        )

    def get_normalized_metrics(self, sandbox_id: str, sample_now: bool = True) -> SandboxMetrics:
        """Fetch current normalized SandboxMetrics or latest historical sample."""
        with self._lock:
            instance = self._active_sandboxes.get(sandbox_id)

        if instance is not None and sample_now and getattr(instance.provider, "is_active", False):
            container = getattr(instance.provider, "container", None)
            started_at = self._observability_store.get_started_at(sandbox_id)
            metrics = MetricsCollector.collect_from_container(
                sandbox_id=sandbox_id,
                container=container,
                config=instance.config,
                started_at=started_at,
            )
            self._observability_store.record_metrics(metrics)
            self._warning_engine.evaluate(metrics)
            return metrics

        latest = self._observability_store.get_latest_metrics(sandbox_id)
        if latest is not None:
            return latest

        # Return empty metrics for known or destroyed sandbox
        lifecycle = self.get_lifecycle(sandbox_id)
        if lifecycle is None:
            raise SandboxNotFoundError(f"Sandbox '{sandbox_id}' not found.")

        return SandboxMetrics(
            sandbox_id=sandbox_id,
        )

    def get_metrics_history(self, sandbox_id: str, limit: int = 100) -> list[SandboxMetrics]:
        """Fetch historical metric samples for a sandbox."""
        if self.get_lifecycle(sandbox_id) is None:
            raise SandboxNotFoundError(f"Sandbox '{sandbox_id}' not found.")
        return self._observability_store.get_metrics_history(sandbox_id, limit=limit)

    def get_processes(self, sandbox_id: str) -> list[ProcessInfo]:
        """Fetch sandbox-scoped process telemetry."""
        with self._lock:
            instance = self._active_sandboxes.get(sandbox_id)

        if instance is not None and getattr(instance.provider, "is_active", False):
            container = getattr(instance.provider, "container", None)
            return MetricsCollector.collect_processes_from_container(container)
        return []

    def get_structured_logs(
        self,
        sandbox_id: str,
        limit: int = 100,
        offset: int = 0,
        service: str | None = None,
        level: str | None = None,
    ) -> list[LogEvent]:
        """Fetch structured, paginated log events for a sandbox."""
        with self._lock:
            instance = self._active_sandboxes.get(sandbox_id)

        # If sandbox is currently active, pull latest container logs
        if instance is not None and getattr(instance.provider, "is_active", False):
            container = getattr(instance.provider, "container", None)
            if container is not None:
                events = LogCollector.collect_from_container(sandbox_id, container)
                self._observability_store.record_logs(sandbox_id, events)

        if self.get_lifecycle(sandbox_id) is None and not self._observability_store.get_logs(sandbox_id):
            raise SandboxNotFoundError(f"Sandbox '{sandbox_id}' not found.")

        return self._observability_store.get_logs(
            sandbox_id=sandbox_id,
            limit=limit,
            offset=offset,
            service=service,
            level=level,
        )

    def get_timeline(self, sandbox_id: str) -> list[SandboxLifecycleEvent]:
        """Retrieve complete ordered lifecycle timeline with durations."""
        lifecycle = self.get_lifecycle(sandbox_id)
        if lifecycle is None:
            raise SandboxNotFoundError(f"Sandbox '{sandbox_id}' not found.")
        return lifecycle.get_timeline()

    def get_security_state(self, sandbox_id: str) -> SecurityState:
        """Retrieve enforced security controls and bounds."""
        sec = self._observability_store.get_security_state(sandbox_id)
        if sec is not None:
            return sec

        with self._lock:
            instance = self._active_sandboxes.get(sandbox_id)

        if instance is not None:
            sec = SecurityCollector.inspect_security_state(
                instance.config,
                getattr(instance.provider, "container", None)
            )
            self._observability_store.record_security_state(sandbox_id, sec)
            return sec

        if self.get_lifecycle(sandbox_id) is None:
            raise SandboxNotFoundError(f"Sandbox '{sandbox_id}' not found.")

        return SecurityState()

    def get_observability_store(self) -> ObservabilityStore:
        """Access the underlying ObservabilityStore instance."""
        return self._observability_store

    def upload_file(self, sandbox_id: str, source: bytes | str, destination_path: str) -> None:
        """Upload a file or payload into the sandbox workspace."""
        instance = self._get_active_instance(sandbox_id)
        instance.provider.upload_file(source, destination_path)

    def owns(self, sandbox_id: str) -> bool:
        """True only for active sandboxes created by this manager (never arbitrary containers)."""
        with self._lock:
            return sandbox_id in self._active_sandboxes

    def get_workspace_path(self, sandbox_id: str) -> Path:
        """Host path bind-mounted at /workspace inside the sandbox."""
        instance = self._get_active_instance(sandbox_id)
        path = getattr(instance.provider, "workspace_path", None)
        if path is None:
            raise SandboxNotFoundError(f"Sandbox '{sandbox_id}' has no workspace directory.")
        return Path(path)

    def get_config(self, sandbox_id: str) -> SandboxConfig:
        return self._get_active_instance(sandbox_id).config

    def isolate_network(self, sandbox_id: str) -> None:
        """Cut all network access for a sandbox (e.g. once cloning has finished)."""
        instance = self._get_active_instance(sandbox_id)
        isolate = getattr(instance.provider, "isolate_network", None)
        if isolate is not None:
            isolate()

    def destroy_sandbox(self, sandbox_id: str) -> None:
        """Destroy an active sandbox and reclaim all resources.
        
        Guarantees final telemetry snapshot is persisted for post-teardown inspection.
        """
        # Capture snapshot before destruction if active
        try:
            snapshot = self.get_snapshot(sandbox_id)
            self._observability_store.record_final_snapshot(snapshot)
        except Exception:
            pass

        with self._lock:
            instance = self._active_sandboxes.pop(sandbox_id, None)

        if instance is not None:
            self._cleanup_manager.cleanup_sandbox(
                sandbox_id=sandbox_id,
                provider=instance.provider,
                lifecycle=instance.lifecycle,
                registry_callback=lambda sid: self._unregister_sandbox(sid)
            )
        else:
            self._cleanup_manager.cleanup_sandbox(sandbox_id=sandbox_id)

    def destroy_all(self) -> None:
        """Tear down all active sandboxes managed by this instance."""
        with self._lock:
            ids = list(self._active_sandboxes.keys())

        for sid in ids:
            self.destroy_sandbox(sid)

    @contextmanager
    def sandbox_session(self, config: SandboxConfig | None = None) -> Generator[str, None, None]:
        """Context manager providing a scoped sandbox session with guaranteed cleanup."""
        sandbox_id = self.create_sandbox(config)
        try:
            yield sandbox_id
        finally:
            self.destroy_sandbox(sandbox_id)

    def _is_instance_dead_or_idle(self, instance: SandboxInstance, now: float, idle_ttl_seconds: float | None) -> bool:
        if not getattr(instance.provider, "is_active", True):
            return True
        container = getattr(instance.provider, "container", None)
        if container is not None:
            status = getattr(container, "status", None)
            if isinstance(status, str):
                reload_fn = getattr(container, "reload", None)
                if callable(reload_fn):
                    try:
                        reload_fn()
                        status = getattr(container, "status", status)
                    except Exception:
                        return True
                if isinstance(status, str) and status.lower() in {"exited", "dead", "removing"}:
                    return True
        if idle_ttl_seconds is not None and (now - instance.last_used_at) >= idle_ttl_seconds:
            return True
        return False

    def list_sandboxes_info(self) -> list[dict[str, float | str]]:
        now = time.monotonic()
        with self._lock:
            return [
                {
                    "sandbox_id": sid,
                    "age_seconds": round(max(0.0, now - inst.created_at), 2),
                    "idle_seconds": round(max(0.0, now - inst.last_used_at), 2),
                }
                for sid, inst in self._active_sandboxes.items()
            ]

    def cleanup_stale_sandboxes(self, idle_ttl_seconds: float | None = 900.0) -> list[str]:
        """Destroy any active sandboxes whose container exited or exceeded idle_ttl_seconds."""
        now = time.monotonic()
        with self._lock:
            candidates = [
                sid
                for sid, inst in self._active_sandboxes.items()
                if self._is_instance_dead_or_idle(inst, now, idle_ttl_seconds)
            ]
        cleaned: list[str] = []
        for sid in candidates:
            try:
                self.destroy_sandbox(sid)
                cleaned.append(sid)
            except Exception as exc:
                logger.warning("Failed reaping stale sandbox '%s': %s", sid, exc)
        return cleaned

    def _get_active_instance(self, sandbox_id: str) -> SandboxInstance:
        """Retrieve active instance or raise SandboxNotFoundError."""
        with self._lock:
            instance = self._active_sandboxes.get(sandbox_id)
            if instance is not None:
                instance.last_used_at = time.monotonic()

        if instance is None:
            raise SandboxNotFoundError(
                f"Sandbox '{sandbox_id}' not found in active registry (it may have already been destroyed)."
            )
        return instance

    def _unregister_sandbox(self, sandbox_id: str) -> None:
        """Internal callback to ensure sandbox is removed from active registry."""
        with self._lock:
            self._active_sandboxes.pop(sandbox_id, None)
