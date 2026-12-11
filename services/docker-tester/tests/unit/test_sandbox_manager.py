"""Unit tests for SandboxManager using mocked providers and cleanup managers."""

import pytest
from unittest.mock import MagicMock

from sandbox.config import SandboxConfig
from sandbox.manager import SandboxManager
from sandbox.base import SandboxProvider, ExecutionResult, SandboxLogs, SandboxMetrics
from sandbox.lifecycle import SandboxState
from sandbox.exceptions import (
    MaxSandboxesExceededError,
    SandboxNotFoundError,
    SandboxResourceError,
)


@pytest.fixture
def mock_provider_factory():
    def _factory():
        provider = MagicMock(spec=SandboxProvider)
        provider.is_active = True
        provider.sandbox_id = "sbx-test-123"
        provider.create.return_value = "sbx-test-123"
        provider.execute.return_value = ExecutionResult(
            exit_code=0, stdout="test output\n", stderr="", duration_seconds=0.1
        )
        provider.collect_logs.return_value = SandboxLogs(
            stdout="test logs\n", stderr=""
        )
        provider.collect_metrics.return_value = SandboxMetrics(
            cpu_percent=5.0,
            memory_usage_bytes=50000000,
            memory_limit_bytes=536870912,
            pids_count=2
        )
        return provider
    return _factory


class TestSandboxManager:
    def test_create_and_execute_and_destroy_happy_path(self, mock_provider_factory):
        manager = SandboxManager(provider_factory=mock_provider_factory)
        
        sandbox_id = manager.create_sandbox()
        assert sandbox_id == "sbx-test-123"
        assert manager.active_sandboxes_count == 1
        assert sandbox_id in manager.active_sandbox_ids

        lifecycle = manager.get_lifecycle(sandbox_id)
        assert lifecycle is not None
        assert lifecycle.current_state == SandboxState.RUNNING

        # Execute
        res = manager.execute_in_sandbox(sandbox_id, "echo hello")
        assert res.exit_code == 0
        assert res.stdout == "test output\n"

        # Collect logs & metrics
        logs = manager.collect_logs(sandbox_id)
        assert logs.stdout == "test logs\n"
        assert lifecycle.current_state == SandboxState.RUNNING

        metrics = manager.collect_metrics(sandbox_id)
        assert metrics.cpu_percent == 5.0

        # Destroy
        manager.destroy_sandbox(sandbox_id)
        assert manager.active_sandboxes_count == 0
        assert lifecycle.is_terminal is True
        assert lifecycle.current_state == SandboxState.DESTROYED

    def test_enforce_max_concurrent_sandboxes(self):
        created_count = 0
        def custom_factory():
            nonlocal created_count
            created_count += 1
            provider = MagicMock(spec=SandboxProvider)
            provider.is_active = True
            provider.create.return_value = f"sbx-{created_count}"
            return provider

        config = SandboxConfig(max_concurrent_sandboxes=2)
        manager = SandboxManager(default_config=config, provider_factory=custom_factory)

        sb1 = manager.create_sandbox()
        sb2 = manager.create_sandbox()
        assert manager.active_sandboxes_count == 2

        # 3rd create should raise MaxSandboxesExceededError
        with pytest.raises(MaxSandboxesExceededError) as exc_info:
            manager.create_sandbox()

        assert exc_info.value.current_count == 2
        assert exc_info.value.max_limit == 2
        assert manager.active_sandboxes_count == 2

        # Destroy one, then create succeeds
        manager.destroy_sandbox(sb1)
        assert manager.active_sandboxes_count == 1

        sb3 = manager.create_sandbox()
        assert manager.active_sandboxes_count == 2

    def test_creation_failure_triggers_guaranteed_cleanup(self):
        failing_provider = MagicMock(spec=SandboxProvider)
        failing_provider.create.side_effect = RuntimeError("Docker daemon out of disk")
        failing_provider.sandbox_id = "sbx-fail"
        failing_provider.is_active = False

        manager = SandboxManager(provider_factory=lambda: failing_provider)

        with pytest.raises(RuntimeError) as exc_info:
            manager.create_sandbox()
        assert "Docker daemon out of disk" in str(exc_info.value)

        # Active sandboxes must remain empty
        assert manager.active_sandboxes_count == 0
        failing_provider.destroy.assert_called_once()

    def test_missing_sandbox_raises_not_found(self, mock_provider_factory):
        manager = SandboxManager(provider_factory=mock_provider_factory)
        
        with pytest.raises(SandboxNotFoundError):
            manager.execute_in_sandbox("non-existent-id", "echo hi")

        with pytest.raises(SandboxNotFoundError):
            manager.collect_logs("non-existent-id")

        with pytest.raises(SandboxNotFoundError):
            manager.collect_metrics("non-existent-id")

    def test_double_destroy_idempotency(self, mock_provider_factory):
        manager = SandboxManager(provider_factory=mock_provider_factory)
        sandbox_id = manager.create_sandbox()
        
        manager.destroy_sandbox(sandbox_id)
        assert manager.active_sandboxes_count == 0
        
        # Second call must not raise
        manager.destroy_sandbox(sandbox_id)
        assert manager.active_sandboxes_count == 0

    def test_context_manager_session_cleanup_on_success_and_error(self, mock_provider_factory):
        manager = SandboxManager(provider_factory=mock_provider_factory)

        # 1. Normal session exit
        with manager.sandbox_session() as sbx_id:
            assert manager.active_sandboxes_count == 1
        assert manager.active_sandboxes_count == 0

        # 2. Session exit on exception
        with pytest.raises(ValueError):
            with manager.sandbox_session() as sbx_id:
                assert manager.active_sandboxes_count == 1
                raise ValueError("Crash inside user block")

        assert manager.active_sandboxes_count == 0

    def test_auto_reaps_dead_sandbox_when_at_capacity(self):
        created_count = 0
        providers = []

        def custom_factory():
            nonlocal created_count
            created_count += 1
            provider = MagicMock(spec=SandboxProvider)
            provider.is_active = True
            container = MagicMock()
            container.status = "running"
            container.attrs = {
                "HostConfig": {"Privileged": False, "NanoCpus": 1000000000, "Memory": 536870912, "PidsLimit": 100},
                "Mounts": [],
            }
            provider.container = container
            provider.create.return_value = f"sbx-live-{created_count}"
            providers.append(provider)
            return provider

        config = SandboxConfig(max_concurrent_sandboxes=2)
        manager = SandboxManager(default_config=config, provider_factory=custom_factory)

        sb1 = manager.create_sandbox()
        sb2 = manager.create_sandbox()
        assert manager.active_sandboxes_count == 2

        # Simulate sb1 container crashing / exiting externally
        providers[0].container.status = "exited"

        # 3rd create should reap sb1 automatically and succeed!
        sb3 = manager.create_sandbox()
        assert sb3 == "sbx-live-3"
        assert sb1 not in manager.active_sandbox_ids
        assert sb2 in manager.active_sandbox_ids
        assert sb3 in manager.active_sandbox_ids
        assert manager.active_sandboxes_count == 2
