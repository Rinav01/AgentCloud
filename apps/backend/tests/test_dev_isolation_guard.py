"""A dev stack (AGENTCLOUD_INSTANCE set) refuses production's Postgres/Redis ports."""

import pytest

from env_validation import assert_dev_isolation

PROD_DB = "postgresql+psycopg://u:p@127.0.0.1:5432/agentcloud"
DEV_DB = "postgresql+psycopg://u:p@127.0.0.1:15432/agentcloud_dev"


def test_noop_without_instance():
    assert_dev_isolation(PROD_DB, "redis://127.0.0.1:6379/0", env={})


def test_dev_ports_accepted():
    assert_dev_isolation(DEV_DB, "redis://127.0.0.1:16379/0", env={"AGENTCLOUD_INSTANCE": "dev"})


@pytest.mark.parametrize(
    "db,redis,extra",
    [
        (PROD_DB, "redis://127.0.0.1:16379/0", {}),
        ("postgresql://u:p@localhost/agentcloud", "", {}),  # default port is 5432
        (DEV_DB, "redis://localhost:6379/0", {}),
        (DEV_DB, "redis://127.0.0.1:16379/0", {"ENVIRONMENT": "production"}),
    ],
)
def test_dev_refuses_production_resources(db, redis, extra):
    with pytest.raises(RuntimeError, match="Refusing to start dev instance"):
        assert_dev_isolation(db, redis, env={"AGENTCLOUD_INSTANCE": "dev", **extra})
