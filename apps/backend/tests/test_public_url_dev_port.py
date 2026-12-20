"""APPS_DEV_PORT: a dev stack may put its router port in app links; production never can."""

import pytest

from shared.public_url import PublicUrlConfigError, build_public_url, load_public_url_config

BASE = {"APPS_SCHEME": "http", "APPS_DOMAIN": "localhost"}


def test_production_urls_have_no_port():
    cfg = load_public_url_config({"APPS_SCHEME": "https", "APPS_DOMAIN": "example.com"})
    assert cfg.port is None
    assert build_public_url("demo", cfg) == "https://demo.example.com"


def test_dev_stack_may_set_a_port():
    cfg = load_public_url_config({**BASE, "AGENTCLOUD_INSTANCE": "dev", "APPS_DEV_PORT": "18081"})
    assert build_public_url("demo", cfg) == "http://demo.localhost:18081"


@pytest.mark.parametrize(
    "env",
    [
        {"APPS_DEV_PORT": "18081"},  # no AGENTCLOUD_INSTANCE: production
        {"APPS_DEV_PORT": "18081", "AGENTCLOUD_INSTANCE": "dev", "ENVIRONMENT": "production"},
        {"APPS_DEV_PORT": "abc", "AGENTCLOUD_INSTANCE": "dev"},
        {"APPS_DEV_PORT": "70000", "AGENTCLOUD_INSTANCE": "dev"},
    ],
)
def test_dev_port_rejected_outside_dev(env):
    with pytest.raises(PublicUrlConfigError):
        load_public_url_config({**BASE, **env})
