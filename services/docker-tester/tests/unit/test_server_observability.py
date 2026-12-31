"""Unit tests for Server Observability Store and Host Metrics."""

import pytest
from unittest.mock import MagicMock
from server_observability import ServerObservabilityStore, _read_host_metrics


def test_read_host_metrics():
    host_stats, cpu_times = _read_host_metrics()
    assert "timestamp" in host_stats
    assert "cpu_percent" in host_stats
    assert "memory_used_mb" in host_stats
    assert "disk_used_gb" in host_stats
    assert "load_1m" in host_stats
    assert host_stats["cpu_cores"] >= 1
    assert host_stats["memory_total_mb"] >= 0


def test_server_observability_store():
    mock_client = MagicMock()
    mock_container = MagicMock()
    mock_container.name = "app-archnet-backend"
    mock_container.status = "running"
    mock_container.stats.return_value = {
        "cpu_stats": {"cpu_usage": {"total_usage": 1000}, "system_cpu_usage": 2000, "online_cpus": 2},
        "precpu_stats": {"cpu_usage": {"total_usage": 500}, "system_cpu_usage": 1000},
        "memory_stats": {"usage": 50 * 1024 * 1024, "limit": 512 * 1024 * 1024},
        "pids_stats": {"current": 4},
        "networks": {"eth0": {"rx_bytes": 100, "tx_bytes": 200}},
    }
    mock_client.containers.list.return_value = [mock_container]

    store = ServerObservabilityStore(client_provider=lambda: mock_client, max_history=10)
    sample = store.sample_now()

    assert "host" in sample
    assert "components" in sample
    assert "app-archnet-backend" in sample["components"]
    assert sample["components"]["app-archnet-backend"]["role"] == "deployed_app"

    snapshot = store.get_snapshot()
    assert "host" in snapshot
    assert "components" in snapshot

    history = store.get_history(limit=5)
    assert "host_history" in history
    assert "components_history" in history
    assert "app-archnet-backend" in history["components_history"]
    assert len(history["components_history"]["app-archnet-backend"]) >= 1

