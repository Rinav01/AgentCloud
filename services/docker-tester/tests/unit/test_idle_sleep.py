"""AppDeployer: stopping idle apps without losing their route or their setting."""

from __future__ import annotations

import sys
from pathlib import Path
from unittest.mock import MagicMock

SRC_DIR = Path(__file__).resolve().parents[2] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from app_runtime import AppDeployer
from settings import TesterSettings


def _deployer(tmp_path, status="running"):
    container = MagicMock(status=status, labels={})
    container.stop.side_effect = lambda **_: setattr(container, "status", "exited")
    container.start.side_effect = lambda: setattr(container, "status", "running")
    client = MagicMock()
    client.containers.get.return_value = container
    deployer = AppDeployer(lambda: client, TesterSettings(workspace_root=str(tmp_path)))
    deployer._sync_app_router = MagicMock()
    return deployer, container


def test_an_app_that_did_not_opt_in_is_not_stopped(tmp_path):
    deployer, container = _deployer(tmp_path)
    assert deployer.sleep("demo")["slept"] is False
    container.stop.assert_not_called()


def test_sleep_stops_the_container_keeps_the_route_and_is_remembered(tmp_path):
    deployer, container = _deployer(tmp_path)
    deployer.set_idle_policy("demo", True)
    deployer._sync_app_router.reset_mock()

    assert deployer.sleep("demo")["slept"] is True
    container.stop.assert_called_once()
    deployer._sync_app_router.assert_not_called()
    restarted, _ = _deployer(tmp_path)
    assert restarted.idle.sleeping("demo") and restarted.idle.enabled("demo")


def test_turning_the_setting_off_wakes_a_sleeping_app(tmp_path):
    deployer, container = _deployer(tmp_path)
    deployer.set_idle_policy("demo", True)
    deployer.sleep("demo")

    deployer.set_idle_policy("demo", False)
    container.start.assert_called_once()
    assert not deployer.idle.sleeping("demo")


def test_a_manual_stop_is_not_treated_as_sleep(tmp_path):
    deployer, _ = _deployer(tmp_path)
    deployer.set_idle_policy("demo", True)
    deployer.sleep("demo")

    deployer.stop("demo")
    assert not deployer.idle.sleeping("demo")
    assert deployer.idle.enabled("demo")
