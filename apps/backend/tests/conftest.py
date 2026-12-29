import atexit
import os
from pathlib import Path
import shutil
import sys
import tempfile

os.environ.setdefault("AGENTCLOUD_TEST_MODE", "1")
os.environ.setdefault("APPS_DOMAIN", "apps.example.com")  # URL config has no defaults
os.environ.setdefault("APPS_SCHEME", "https")
os.environ.setdefault("CONTROL_PLANE_HOST", "agentcloud.example.com")  # empty makes "https://", which httpx2 refuses
# Tests run as production-like by default even when the developer's .env describes a dev stack
# (config.py loads .env with override=False, so an explicit empty value wins).
os.environ["AGENTCLOUD_INSTANCE"] = ""
os.environ["APPS_DEV_PORT"] = ""

import pytest

# Force pytest onto an isolated temporary SQLite database unless explicitly opted out.
# Must run before importing backend config/db/main so no test leaks users or demo projects
# into the developer's live PostgreSQL instance.
if os.getenv("AGENTCLOUD_PYTEST_ALLOW_LIVE_DB") != "1":
    _pytest_tmp_dir = tempfile.mkdtemp(prefix="agentcloud-pytest-")
    os.environ["DATABASE_URL"] = f"sqlite:///{Path(_pytest_tmp_dir) / 'pytest.db'}"
    atexit.register(shutil.rmtree, _pytest_tmp_dir, True)

backend_dir = Path(__file__).resolve().parents[1]
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

repo_scanner_dir = Path(__file__).resolve().parents[3] / "services" / "repo-scanner"
if str(repo_scanner_dir) not in sys.path:
    sys.path.insert(0, str(repo_scanner_dir))

import events  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def _init_isolated_test_schema():
    if os.getenv("AGENTCLOUD_PYTEST_ALLOW_LIVE_DB") != "1":
        from dependencies import get_database

        get_database().create_all()
    yield


@pytest.fixture(autouse=True)
def _no_redis(monkeypatch):
    """Unit tests never talk to Redis; publishing is best effort anyway."""
    monkeypatch.setattr(events, "publish_deployment_event", lambda *a, **k: None)
    import deployment
    import deployment_store_sql

    monkeypatch.setattr(deployment, "publish_deployment_event", lambda *a, **k: None)
    monkeypatch.setattr(deployment_store_sql, "publish_deployment_event", lambda *a, **k: None)
