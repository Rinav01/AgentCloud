"""Instance namespacing: a dev docker-tester and the production one share a Docker daemon and must
never see, reuse or clean up each other's resources."""

from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

import instance
from app_runtime import AppDeployer, reconcile_orphans
from settings import TesterSettings

SETTINGS = TesterSettings(apps_domain="apps.example.com", apps_scheme="https")


def _container(name, labels):
    return SimpleNamespace(id=f"id-{name}", name=name, labels=labels, status="running", attrs={}, remove=MagicMock())


def _network(name, labels):
    return SimpleNamespace(name=name, attrs={"Labels": labels}, remove=MagicMock())


@pytest.fixture
def dev(monkeypatch):
    monkeypatch.setenv("AGENTCLOUD_INSTANCE", "dev")
    monkeypatch.delenv("APP_ROUTER_CONTAINER", raising=False)


@pytest.fixture
def prod(monkeypatch):
    monkeypatch.delenv("AGENTCLOUD_INSTANCE", raising=False)
    monkeypatch.delenv("APP_ROUTER_CONTAINER", raising=False)


def test_production_names_and_labels_are_unchanged(prod):
    assert instance.current() == ""
    assert instance.managed_labels() == {"agentcloud.managed": "true"}
    assert instance.scoped("agc-db-x") == "agc-db-x"
    assert instance.app_container_name("demo") == "app-demo"
    assert instance.tenant_network_prefix() == "agentcloud-tenant-"
    assert instance.label_filter("agentcloud.kind=app") == ["agentcloud.kind=app"]
    assert instance.router_container_names() == ("agentcloud-app-router-1", "app-router")


def test_dev_names_labels_and_filters_are_prefixed(dev):
    assert instance.managed_labels() == {"agentcloud.managed": "true", "agentcloud.instance": "dev"}
    assert instance.app_container_name("demo") == "dev-app-demo"
    assert instance.tenant_network_prefix() == "dev-agentcloud-tenant-"
    assert instance.label_filter("agentcloud.kind=app") == ["agentcloud.kind=app", "agentcloud.instance=dev"]
    assert instance.router_container_names() == ("agentcloud-dev-app-router-1",)


def test_router_name_from_env(monkeypatch):
    monkeypatch.setenv("AGENTCLOUD_INSTANCE", "dev")
    monkeypatch.setenv("APP_ROUTER_CONTAINER", "custom-router")
    assert instance.router_container_names() == ("custom-router",)


def test_invalid_instance_is_rejected(monkeypatch):
    monkeypatch.setenv("AGENTCLOUD_INSTANCE", "Dev Stack")
    with pytest.raises(ValueError):
        instance.current()


def test_ownership(monkeypatch):
    unlabelled = _container("app-a", {"agentcloud.managed": "true"})
    dev_res = _container("dev-app-a", {"agentcloud.managed": "true", "agentcloud.instance": "dev"})
    dev_net = _network("dev-agentcloud-tenant-x", {"agentcloud.instance": "dev"})
    monkeypatch.delenv("AGENTCLOUD_INSTANCE", raising=False)
    assert instance.owned([unlabelled, dev_res, dev_net]) == [unlabelled]
    monkeypatch.setenv("AGENTCLOUD_INSTANCE", "dev")
    assert instance.owned([unlabelled, dev_res, dev_net]) == [dev_res, dev_net]


def test_production_reconcile_never_touches_dev_resources(prod, tmp_path):
    prod_test = _container("agc-test-1", {"agentcloud.managed": "true", "agentcloud.kind": "test"})
    dev_test = _container("agc-test-2", {"agentcloud.managed": "true", "agentcloud.kind": "test", "agentcloud.instance": "dev"})
    dev_net = _network("agc-test-2", {"agentcloud.managed": "true", "agentcloud.instance": "dev"})
    client = MagicMock()
    client.containers.list.side_effect = [[prod_test, dev_test], []]
    client.networks.list.return_value = [dev_net]

    report = reconcile_orphans(client, str(tmp_path))
    assert report["removed_containers"] == ["agc-test-1"]
    dev_test.remove.assert_not_called()
    dev_net.remove.assert_not_called()


def test_dev_reconcile_never_touches_production_resources(dev, tmp_path):
    prod_sbx = _container("sbx-cnt-sbx-1", {"agentcloud.managed": "true", "agentcloud.sandbox.id": "sbx-1"})
    dev_sbx = _container("sbx-cnt-sbx-2", {"agentcloud.managed": "true", "agentcloud.sandbox.id": "sbx-2", "agentcloud.instance": "dev"})
    prod_net = _network("sbx-net-sbx-1", {"agentcloud.managed": "true"})
    client = MagicMock()
    # Docker applies the label filter; the result is filtered again in Python as a second line.
    client.containers.list.side_effect = [[prod_sbx, dev_sbx], []]
    client.networks.list.return_value = [prod_net]

    report = reconcile_orphans(client, str(tmp_path))
    assert report["removed_containers"] == ["sbx-cnt-sbx-2"]
    prod_sbx.remove.assert_not_called()
    prod_net.remove.assert_not_called()
    first_filter = client.containers.list.call_args_list[0].kwargs["filters"]["label"]
    assert "agentcloud.instance=dev" in first_filter


def test_dev_deploy_uses_dev_names_labels_and_router(dev):
    client = MagicMock()
    client.containers.get.side_effect = Exception("missing")
    client.networks.get.side_effect = Exception("missing")
    client.containers.run.return_value = SimpleNamespace(id="cid")
    deployer = AppDeployer(lambda: client, SETTINGS)

    result = deployer.deploy(slug="demo-abc123", image="img", port=8000, env={}, deployment_id="d1")
    assert result["container_name"] == "dev-app-demo-abc123"
    assert result["network"].startswith("dev-agentcloud-tenant-")
    kwargs = client.containers.run.call_args_list[-1].kwargs
    assert kwargs["labels"]["agentcloud.instance"] == "dev"
    net_kwargs = client.networks.create.call_args.kwargs
    assert net_kwargs["labels"]["agentcloud.instance"] == "dev"
    looked_up = [c.args[0] for c in client.containers.get.call_args_list]
    assert "agentcloud-app-router-1" not in looked_up
