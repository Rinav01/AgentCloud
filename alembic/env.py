import asyncio
from logging.config import fileConfig
import os
import sys
from pathlib import Path

from sqlalchemy import engine_from_config, pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import async_engine_from_config

from alembic import context

# Ensure workspace root and apps/backend are available in sys.path
root_dir = Path(__file__).resolve().parent.parent
if str(root_dir) not in sys.path:
    sys.path.insert(0, str(root_dir))

backend_dir = root_dir / "apps" / "backend"
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

db_url = os.getenv("DATABASE_URL")

# Import all ORM models so Base.metadata is complete (only load settings if DATABASE_URL is unset)
try:
    if not db_url:
        from apps.backend.config import settings
        db_url = settings.DATABASE_URL
    from apps.backend.db.base import Base
    from apps.backend import db_models  # noqa: F401
    from apps.backend.models.deployment import Deployment, DeploymentEvent, RemediationAttempt  # noqa: F401
    from apps.backend.models.github_connection import GitHubConnection  # noqa: F401
    from apps.backend.models.observability import AlertEvent, LlmUsageLog, MetricSample  # noqa: F401
    from apps.backend.models.project import Project  # noqa: F401
    from apps.backend.models.repository import Repository  # noqa: F401
    from apps.backend.models.user import User  # noqa: F401
except ImportError:
    if not db_url:
        from config import settings
        db_url = settings.DATABASE_URL
    from db.base import Base
    import db_models  # noqa: F401
    from models.deployment import Deployment, DeploymentEvent, RemediationAttempt  # noqa: F401
    from models.github_connection import GitHubConnection  # noqa: F401
    from models.observability import AlertEvent, LlmUsageLog, MetricSample  # noqa: F401
    from models.project import Project  # noqa: F401
    from models.repository import Repository  # noqa: F401
    from models.user import User  # noqa: F401

# A dev stack (AGENTCLOUD_INSTANCE set) must never migrate production's database.
try:
    from apps.backend.env_validation import assert_dev_isolation
except ImportError:
    from env_validation import assert_dev_isolation
assert_dev_isolation(db_url or "")

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

if db_url:
    config.set_main_option("sqlalchemy.url", db_url)

target_metadata = Base.metadata


def run_migrations_offline() -> None:
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )

    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: Connection) -> None:
    context.configure(connection=connection, target_metadata=target_metadata)

    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )

    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)

    await connectable.dispose()


def run_migrations_online() -> None:
    url = config.get_main_option("sqlalchemy.url") or ""
    if "+asyncpg" in url or "+aiosqlite" in url:
        asyncio.run(run_async_migrations())
        return

    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    with connectable.connect() as connection:
        do_run_migrations(connection)


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
