"""Unit tests for DockerSandboxProvider using mocked Docker client."""

import pytest
from unittest.mock import MagicMock, patch
from pathlib import Path

from sandbox.config import SandboxConfig
from sandbox.docker_provider import DockerSandboxProvider
from sandbox.exceptions import (
    SandboxResourceError,
    SandboxSecurityError,
    SandboxExecutionError,
)


@pytest.fixture
def mock_docker_client():
    client = MagicMock()
    # Mock network creation
    mock_net = MagicMock()
    mock_net.name = "sbx-net-test123"
    client.networks.create.return_value = mock_net

    # Mock container creation
    mock_cnt = MagicMock()
    mock_cnt.name = "sbx-cnt-test123"
    mock_exec_res = MagicMock()
    mock_exec_res.exit_code = 0
    mock_exec_res.output = (b"", b"")
    mock_cnt.exec_run.return_value = mock_exec_res
    client.containers.create.return_value = mock_cnt

    return client


class TestDockerSandboxProviderMocked:
    def test_create_applies_resource_limits_and_security(self, mock_docker_client, tmp_path):
        config = SandboxConfig(
            cpu_limit=1.5,
            memory_limit="256m",
            pids_limit=75,
            execution_timeout_seconds=20,
            network_policy="none",
            workspace_root=str(tmp_path)
        )

        provider = DockerSandboxProvider(docker_client=mock_docker_client)
        sandbox_id = provider.create(config)

        assert sandbox_id.startswith("sbx-")
        assert provider.is_active is True
        assert provider.sandbox_id == sandbox_id

        # Verify network creation
        mock_docker_client.networks.create.assert_called_once()
        net_call_kwargs = mock_docker_client.networks.create.call_args.kwargs
        assert net_call_kwargs["name"] == f"sbx-net-{sandbox_id}"
        assert net_call_kwargs["driver"] == "bridge"
        assert net_call_kwargs["internal"] is True  # policy == "none"

        # Verify container creation parameters
        mock_docker_client.containers.create.assert_called_once()
        cnt_call_kwargs = mock_docker_client.containers.create.call_args.kwargs
        
        # Verify strict limits
        assert cnt_call_kwargs["nano_cpus"] == 1_500_000_000
        assert cnt_call_kwargs["mem_limit"] == 256 * 1024 * 1024
        assert cnt_call_kwargs["pids_limit"] == 75

        # Verify security guards
        assert cnt_call_kwargs["privileged"] is False
        assert "no-new-privileges:true" in cnt_call_kwargs["security_opt"]

        # Verify container was started
        assert provider.container is not None
        provider.container.start.assert_called_once()

    def test_execute_happy_path(self, mock_docker_client, tmp_path):
        config = SandboxConfig(workspace_root=str(tmp_path))
        provider = DockerSandboxProvider(docker_client=mock_docker_client)
        provider.create(config)

        # Mock exec_run output
        mock_exec_res = MagicMock()
        mock_exec_res.exit_code = 0
        mock_exec_res.output = (b"hello world\n", b"")
        mock_docker_client.containers.create.return_value.exec_run.return_value = mock_exec_res

        result = provider.execute("echo 'hello world'")

        assert result.exit_code == 0
        assert result.stdout == "hello world\n"
        assert result.stderr == ""
        assert result.timed_out is False
        assert result.duration_seconds >= 0.0

    def test_execute_timeout_kills_and_marks_timed_out(self, mock_docker_client, tmp_path):
        config = SandboxConfig(workspace_root=str(tmp_path), execution_timeout_seconds=1)
        provider = DockerSandboxProvider(docker_client=mock_docker_client)
        provider.create(config)

        # Mock exec_run to block longer than timeout
        def blocking_exec(*args, **kwargs):
            import time
            time.sleep(2)
            mock_res = MagicMock()
            mock_res.exit_code = 0
            mock_res.output = (b"", b"")
            return mock_res

        mock_docker_client.containers.create.return_value.exec_run.side_effect = blocking_exec

        result = provider.execute("sleep 10", timeout_seconds=1)

        assert result.timed_out is True
        assert result.exit_code == 124
        assert "timed out and was killed" in result.stderr

    def test_upload_file_valid_content(self, mock_docker_client, tmp_path):
        config = SandboxConfig(workspace_root=str(tmp_path))
        provider = DockerSandboxProvider(docker_client=mock_docker_client)
        provider.create(config)

        provider.upload_file(b"binary data", "nested/test.bin")
        assert provider.workspace_path is not None
        uploaded_file = provider.workspace_path / "nested" / "test.bin"
        assert uploaded_file.exists()
        assert uploaded_file.read_bytes() == b"binary data"

        provider.upload_file("text content", "test.txt")
        uploaded_text = provider.workspace_path / "test.txt"
        assert uploaded_text.read_text(encoding="utf-8") == "text content"

    def test_upload_file_blocks_path_traversal(self, mock_docker_client, tmp_path):
        config = SandboxConfig(workspace_root=str(tmp_path))
        provider = DockerSandboxProvider(docker_client=mock_docker_client)
        provider.create(config)

        with pytest.raises(SandboxSecurityError):
            provider.upload_file("malicious", "../../evil.sh")

    def test_collect_logs(self, mock_docker_client, tmp_path):
        config = SandboxConfig(workspace_root=str(tmp_path))
        provider = DockerSandboxProvider(docker_client=mock_docker_client)
        provider.create(config)

        assert provider.container is not None
        mock_cnt = provider.container
        mock_cnt.logs.side_effect = lambda stdout, stderr: b"stdout line\n" if stdout else b"stderr line\n"

        logs = provider.collect_logs()
        assert logs.stdout == "stdout line\n"
        assert logs.stderr == "stderr line\n"
        assert logs.combined == "stdout line\n\nstderr line\n"

    def test_collect_metrics(self, mock_docker_client, tmp_path):
        config = SandboxConfig(workspace_root=str(tmp_path))
        provider = DockerSandboxProvider(docker_client=mock_docker_client)
        provider.create(config)

        assert provider.container is not None
        mock_cnt = provider.container
        mock_cnt.stats.return_value = {
            "cpu_stats": {
                "cpu_usage": {"total_usage": 200000000},
                "system_cpu_usage": 1000000000,
                "online_cpus": 2
            },
            "precpu_stats": {
                "cpu_usage": {"total_usage": 100000000},
                "system_cpu_usage": 500000000
            },
            "memory_stats": {
                "usage": 67108864,
                "limit": 536870912
            },
            "pids_stats": {
                "current": 8
            }
        }

        metrics = provider.collect_metrics()
        assert metrics.cpu_percent == 40.0  # (100M / 500M) * 2 cpus * 100
        assert metrics.memory_usage_bytes == 67108864
        assert metrics.memory_limit_bytes == 536870912
        assert metrics.pids_count == 8

    def test_destroy_idempotency_and_safe_with_partial_resources(self, mock_docker_client, tmp_path):
        provider = DockerSandboxProvider(docker_client=mock_docker_client)
        
        # 1. Destroy before create: must not raise
        provider.destroy()
        assert not provider.is_active

        # 2. Destroy with partially created / failing container stop:
        config = SandboxConfig(workspace_root=str(tmp_path))
        provider.create(config)
        
        assert provider.container is not None
        mock_cnt = provider.container
        mock_cnt.stop.side_effect = Exception("Container already stopped")
        mock_cnt.remove.side_effect = Exception("Container not found")

        assert provider.network is not None
        mock_net = provider.network
        mock_net.remove.side_effect = Exception("Network not found")

        # Destroy must swallow cleanup errors and complete cleanly
        provider.destroy()
        assert provider.container is None
        assert provider.network is None
        assert provider.workspace_path is None
        assert not provider.is_active

        # 3. Second call to destroy must still succeed cleanly
        provider.destroy()

    def test_restricted_egress_with_proxy_enforces_internal_network(self, mock_docker_client, tmp_path):
        config = SandboxConfig(
            workspace_root=str(tmp_path),
            network_policy="restricted_egress",
            egress_allowlist=["pypi.org", "github.com"],
            egress_proxy_url="http://172.24.0.10:3128",
        )
        provider = DockerSandboxProvider(docker_client=mock_docker_client)
        provider.create(config)

        net_kwargs = mock_docker_client.networks.create.call_args.kwargs
        assert net_kwargs["internal"] is True
        assert net_kwargs["labels"]["agentcloud.egress.allowlist"] == "pypi.org,github.com"

        cnt_kwargs = mock_docker_client.containers.create.call_args.kwargs
        assert cnt_kwargs["environment"]["HTTP_PROXY"] == "http://172.24.0.10:3128"
        assert cnt_kwargs["environment"]["AGENTCLOUD_EGRESS_ALLOWLIST"] == "pypi.org,github.com"
