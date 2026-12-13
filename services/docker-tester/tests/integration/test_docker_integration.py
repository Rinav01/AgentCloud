"""Integration tests for SandboxManager and DockerSandboxProvider against real Docker daemon."""

import os
import pytest
import docker
import docker.errors
from pathlib import Path

from sandbox.config import SandboxConfig
from sandbox.manager import SandboxManager
from sandbox.docker_provider import DockerSandboxProvider
from sandbox.exceptions import MaxSandboxesExceededError


@pytest.fixture(scope="module")
def real_docker_client():
    """Provides a verified real Docker client connection or skips if Docker daemon is not accessible."""
    try:
        client = docker.from_env()
        client.ping()
    except Exception as e:
        pytest.skip(f"Docker daemon is not available: {e}")

    # Clean runners (e.g. GitHub Actions) don't have the default sandbox base image cached.
    image = SandboxConfig().base_image
    try:
        client.images.get(image)
    except docker.errors.ImageNotFound:
        try:
            client.images.pull(image)
        except Exception as e:
            pytest.skip(f"Cannot pull sandbox base image {image}: {e}")
    return client


@pytest.fixture
def clean_manager(real_docker_client):
    """Provides a SandboxManager instance that automatically tears down any remaining sandboxes after each test."""
    for c in real_docker_client.containers.list(all=True):
        if c.name.startswith("sbx-cnt-"):
            try:
                c.remove(force=True)
            except Exception:
                pass
    manager = SandboxManager(
        provider_factory=lambda: DockerSandboxProvider(docker_client=real_docker_client)
    )
    yield manager
    # Teardown safety guarantee
    manager.destroy_all()


class TestDockerIntegration:
    def test_create_sandbox_with_resource_limits(self, clean_manager, real_docker_client, tmp_path):
        """1. SandboxManager.create_sandbox() with a resource-limited config succeeds and applies limits."""
        config = SandboxConfig(
            cpu_limit=0.5,
            memory_limit="256m",
            pids_limit=50,
            execution_timeout_seconds=10,
            network_policy="restricted_egress",
            workspace_root=str(tmp_path)
        )

        sandbox_id = clean_manager.create_sandbox(config)
        assert sandbox_id.startswith("sbx-")

        # Query Docker daemon directly
        container_name = f"sbx-cnt-{sandbox_id}"
        container = real_docker_client.containers.get(container_name)
        assert container.status in ("running", "created")

        # Verify host config resource limits applied in Docker engine
        host_config = container.attrs["HostConfig"]
        assert host_config["NanoCpus"] == 500_000_000
        assert host_config["Memory"] == 256 * 1024 * 1024
        assert host_config["PidsLimit"] == 50
        assert host_config["Privileged"] is False

        # Cleanup
        clean_manager.destroy_sandbox(sandbox_id)

    def test_isolated_network_and_temp_workspace_exist(self, clean_manager, real_docker_client, tmp_path):
        """2. The isolated Docker network and temp workspace directory actually exist on disk / in docker network ls."""
        config = SandboxConfig(workspace_root=str(tmp_path))
        sandbox_id = clean_manager.create_sandbox(config)

        network_name = f"sbx-net-{sandbox_id}"
        workspace_dir = tmp_path / sandbox_id

        # Query Docker network list directly
        matching_networks = real_docker_client.networks.list(names=[network_name])
        assert len(matching_networks) == 1
        assert matching_networks[0].name == network_name

        # Query filesystem directly
        assert workspace_dir.exists()
        assert workspace_dir.is_dir()

        # Cleanup
        clean_manager.destroy_sandbox(sandbox_id)

    def test_execute_harmless_command_and_collect_logs(self, clean_manager):
        """3. execute_in_sandbox() with a harmless command returns expected stdout via collect_logs()."""
        sandbox_id = clean_manager.create_sandbox()

        # Execute command
        result = clean_manager.execute_in_sandbox(sandbox_id, "echo 'hello from agentcloud'")
        assert result.exit_code == 0
        assert "hello from agentcloud" in result.stdout
        assert result.timed_out is False

        # Upload a file and verify inside container
        clean_manager.upload_file(sandbox_id, "content in file", "test.txt")
        cat_result = clean_manager.execute_in_sandbox(sandbox_id, "cat /workspace/test.txt")
        assert cat_result.exit_code == 0
        assert "content in file" in cat_result.stdout

        # Collect logs
        logs = clean_manager.collect_logs(sandbox_id)
        assert isinstance(logs.stdout, str)

        clean_manager.destroy_sandbox(sandbox_id)

    def test_execution_timeout_kills_command_and_allows_clean_teardown(self, clean_manager):
        """4. A command that exceeds execution_timeout_seconds is killed and the sandbox is still cleanly destroyable."""
        config = SandboxConfig(execution_timeout_seconds=2)
        sandbox_id = clean_manager.create_sandbox(config)

        # Run command that exceeds timeout
        result = clean_manager.execute_in_sandbox(sandbox_id, "sleep 15", timeout_seconds=2)
        assert result.timed_out is True
        assert result.exit_code == 124
        assert result.duration_seconds >= 2.0
        assert result.duration_seconds < 6.0  # Killed promptly, did not wait 15s

        # Verify sandbox is still cleanly destroyable afterward without hanging
        clean_manager.destroy_sandbox(sandbox_id)
        assert sandbox_id not in clean_manager.active_sandbox_ids

    def test_destroy_sandbox_removes_all_resources_directly_verified(self, clean_manager, real_docker_client, tmp_path):
        """5. destroy_sandbox() removes container, network, and temp workspace — verified by querying Docker directly."""
        config = SandboxConfig(workspace_root=str(tmp_path))
        sandbox_id = clean_manager.create_sandbox(config)

        container_name = f"sbx-cnt-{sandbox_id}"
        network_name = f"sbx-net-{sandbox_id}"
        workspace_dir = tmp_path / sandbox_id

        # Verify existence before destroy
        assert real_docker_client.containers.get(container_name) is not None
        assert len(real_docker_client.networks.list(names=[network_name])) == 1
        assert workspace_dir.exists()

        # Destroy
        clean_manager.destroy_sandbox(sandbox_id)

        # Directly query Docker daemon to verify container removal
        matching_containers = real_docker_client.containers.list(
            all=True,
            filters={"name": container_name}
        )
        assert len(matching_containers) == 0

        # Directly query Docker daemon to verify network removal
        matching_networks = real_docker_client.networks.list(names=[network_name])
        assert len(matching_networks) == 0

        # Directly query filesystem to verify workspace removal
        assert not workspace_dir.exists()

    def test_exceeding_max_concurrent_sandboxes_enforced(self, clean_manager, real_docker_client):
        """6. Exceeding max_concurrent_sandboxes raises expected exception and does not leave partial resources."""
        config = SandboxConfig(max_concurrent_sandboxes=2)

        sb1 = clean_manager.create_sandbox(config)
        sb2 = clean_manager.create_sandbox(config)
        assert clean_manager.active_sandboxes_count == 2

        with pytest.raises(MaxSandboxesExceededError) as exc_info:
            clean_manager.create_sandbox(config)

        assert exc_info.value.current_count == 2
        assert exc_info.value.max_limit == 2

        # Verify Docker daemon only has 2 active sandbox containers
        active_sb_containers = [
            c for c in real_docker_client.containers.list()
            if c.name.startswith("sbx-cnt-")
        ]
        assert len(active_sb_containers) == 2

        # Clean up
        clean_manager.destroy_sandbox(sb1)
        clean_manager.destroy_sandbox(sb2)
        assert clean_manager.active_sandboxes_count == 0

    def test_destroy_twice_is_idempotent(self, clean_manager, real_docker_client, tmp_path):
        """7. Calling destroy_sandbox() twice on the same sandbox_id does not raise."""
        config = SandboxConfig(workspace_root=str(tmp_path))
        sandbox_id = clean_manager.create_sandbox(config)

        # First destroy
        clean_manager.destroy_sandbox(sandbox_id)
        assert sandbox_id not in clean_manager.active_sandbox_ids

        # Second destroy: must be a silent no-op
        clean_manager.destroy_sandbox(sandbox_id)
        assert sandbox_id not in clean_manager.active_sandbox_ids

    def test_metrics_collection_live_container(self, clean_manager):
        """Verify real-time metrics collection from an active Docker container."""
        sandbox_id = clean_manager.create_sandbox()
        metrics = clean_manager.collect_metrics(sandbox_id)

        assert metrics.cpu_percent >= 0.0
        assert metrics.memory_usage_bytes > 0
        assert metrics.memory_limit_bytes > 0
        assert metrics.pids_count >= 1
        assert metrics.timestamp is not None

        clean_manager.destroy_sandbox(sandbox_id)
