import shutil
import sys
from pathlib import Path
import pytest

# Add repo-scanner dir to path for imports
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from analyzer.repository_analyzer import RepositoryAnalyzer

def test_readiness_integration_on_backend_app(tmp_path: Path):
    """
    End-to-End integration test of the Phase 2 Readiness Analyzer.
    We point the analyzer at the known 'apps/backend' directory of AgentCloud
    and verify that all detectors (Components, DB, Infra, Env, Readiness)
    are wired correctly and produce expected outputs.
    """
    # Use the absolute path to apps/backend which is relatively known from the test location
    # This test file is in services/repo-scanner/tests/
    tests_dir = Path(__file__).resolve().parent
    repo_scanner_dir = tests_dir.parent
    services_dir = repo_scanner_dir.parent
    agentcloud_dir = services_dir.parent

    source_backend_dir = agentcloud_dir / "apps" / "backend"

    # Pre-flight check
    assert source_backend_dir.is_dir(), f"Expected backend directory at {source_backend_dir}"
    assert (source_backend_dir / "main.py").is_file(), "main.py should exist"

    # Copy into tmp_path and always seed a synthetic .env so local and clean CI checkouts behave identically
    backend_app_dir = tmp_path / "backend"
    shutil.copytree(
        source_backend_dir,
        backend_app_dir,
        ignore=shutil.ignore_patterns(".venv", "__pycache__", ".pytest_cache", "*.db*", ".env"),
    )
    (backend_app_dir / ".env").write_text(
        "BACKEND_URL=http://localhost:8000\nGITHUB_PRIVATE_KEY_PATH=/tmp/test-key.pem\n",
        encoding="utf-8",
    )
    
    # Run the full analysis pipeline
    analyzer = RepositoryAnalyzer(backend_app_dir)
    result = analyzer.analyze()
    
    # --- Assertions on the top-level schema ---
    assert result.repository_name == "backend"
    assert result.repository_type == "single_project"
    
    # 1. Environment Detection
    # backend has a .env file and uses things like BACKEND_URL, GITHUB_PRIVATE_KEY_PATH
    assert ".env" in result.environment.files
    env_keys = [var.key for var in result.environment.required_variables]
    assert "GITHUB_PRIVATE_KEY_PATH" in env_keys
    
    # Check that it correctly identified secret vs non-secret
    github_key_var = next(var for var in result.environment.required_variables if var.key == "GITHUB_PRIVATE_KEY_PATH")
    assert github_key_var.secret is True
    assert github_key_var.provided is True  # Because it's in the .env file!
    
    # 2. Infrastructure Detection
    # apps/backend does not have a Dockerfile (in the target architecture, they are auto-generated)
    assert result.infrastructure.dockerfile_detected is False
    assert result.infrastructure.dockerfile_status == "missing"
    
    # 3. Readiness Engine Output
    # Because Dockerfile is missing, deployment should be blocked!
    assert result.readiness.deployment_ready is False
    assert result.readiness.status == "blocked"
    assert result.readiness.blocking_count > 0
    
    # Verify that the DOCKERFILE_MISSING issue is present
    issue_ids = [issue.id for issue in result.readiness.issues]
    assert "DOCKERFILE_MISSING" in issue_ids
    
    # Check that DOCKERFILE_MISSING has auto_generate resolution
    docker_issue = next(issue for issue in result.readiness.issues if issue.id == "DOCKERFILE_MISSING")
    assert docker_issue.severity == "error"
    assert docker_issue.deployment_blocking is True
    assert docker_issue.resolution.type == "auto_generate"
    assert docker_issue.resolution.agent_allowed is True
    assert docker_issue.resolution.target_path == "Dockerfile"
    
    # Verify that ENV_EXAMPLE_MISSING is a warning if no .env.example exists
    if not result.environment.has_example:
        assert "ENV_EXAMPLE_MISSING" in issue_ids
        env_issue = next(issue for issue in result.readiness.issues if issue.id == "ENV_EXAMPLE_MISSING")
        assert env_issue.severity == "warning"
        assert env_issue.deployment_blocking is False
