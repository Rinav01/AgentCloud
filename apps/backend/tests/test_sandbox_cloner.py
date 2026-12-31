from unittest.mock import MagicMock

import pytest

from docker_tester_client import DockerTesterError
from sandbox_cloner import SandboxedRepositoryAnalyzer


def make(client):
    return SandboxedRepositoryAnalyzer(client, "org/repo", "https://github.com/org/repo.git", "fake_token", "main")


def test_analyzes_inside_workspace_and_always_deletes_it():
    client = MagicMock()
    client.create_workspace.return_value = {"sandbox_id": "sbx-1", "commit_sha": "abc"}
    client.analyze.return_value = {"status": "ready", "issues": []}

    assert make(client).analyze() == {"status": "ready", "issues": []}
    # Token goes to the one-shot clone, the URL stays tokenless.
    client.create_workspace.assert_called_once_with("org/repo", "https://github.com/org/repo.git", "main", "fake_token")
    client.analyze.assert_called_once_with("sbx-1")
    client.delete_workspace.assert_called_once_with("sbx-1")


def test_workspace_deleted_when_analysis_fails():
    client = MagicMock()
    client.create_workspace.return_value = {"sandbox_id": "sbx-2"}
    client.analyze.side_effect = DockerTesterError("Analyzer failed", 422)

    with pytest.raises(DockerTesterError):
        make(client).analyze()
    client.delete_workspace.assert_called_once_with("sbx-2")


def test_clone_failure_propagates_without_cleanup_call():
    client = MagicMock()
    client.create_workspace.side_effect = DockerTesterError("git clone failed: Authentication failed", 422)
    with pytest.raises(DockerTesterError, match="clone failed"):
        make(client).analyze()
    client.delete_workspace.assert_not_called()
