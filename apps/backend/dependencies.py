"""Process-wide singletons and FastAPI dependency providers (overridable in tests)."""

from __future__ import annotations

import os
import sys
from functools import lru_cache

from fastapi import Depends

from config import settings
from db import Database
from deployment import DeploymentOrchestrator
from deployment_db_store import SqlDurableDeploymentStore
from deployment_services import AgentCloudDeploymentServices
from deployment_state import DurableDeploymentStore
from deployment_store_sql import PostgresDeploymentStore
from docker_tester_client import DockerTesterClient
from stores import SqlRemediationJobStore, SqlSecretStore, SqlSessionStore


@lru_cache
def get_database() -> Database:
    database = Database(settings.DATABASE_URL)
    if database.url.startswith("sqlite"):
        # Local convenience; Postgres schemas are managed by `alembic upgrade head`.
        database.create_all()
    return database


@lru_cache
def get_deployment_store() -> PostgresDeploymentStore:
    return PostgresDeploymentStore(get_database())


@lru_cache
def get_durable_deployment_store():
    """PostgreSQL-backed durable orchestration store (in-memory during pytest isolation)."""
    if "pytest" in sys.modules or os.getenv("PYTEST_CURRENT_TEST"):
        return DurableDeploymentStore()
    db = get_database()
    if db.url.startswith("sqlite"):
        try:
            from db.base import Base as ModelsBase
            ModelsBase.metadata.create_all(db.engine)
        except Exception:
            pass
    return SqlDurableDeploymentStore(db)


@lru_cache
def get_session_store() -> SqlSessionStore:
    return SqlSessionStore(get_database(), settings.SESSION_TTL_HOURS)


@lru_cache
def get_secret_store() -> SqlSecretStore:
    return SqlSecretStore(get_database(), settings.SECRETS_ENCRYPTION_KEY)


@lru_cache
def get_remediation_store() -> SqlRemediationJobStore:
    return SqlRemediationJobStore(get_database())


@lru_cache
def get_docker_tester() -> DockerTesterClient:
    return DockerTesterClient(settings.DOCKER_TESTER_URL, settings.DOCKER_TESTER_TOKEN)


def get_services(client: DockerTesterClient = Depends(get_docker_tester)) -> AgentCloudDeploymentServices:
    return AgentCloudDeploymentServices(client)


def get_orchestrator(
    store=Depends(get_deployment_store),
    services=Depends(get_services),
    secrets=Depends(get_secret_store),
    remediation_jobs=Depends(get_remediation_store),
) -> DeploymentOrchestrator:
    return DeploymentOrchestrator(store, services, secrets=secrets, remediation_jobs=remediation_jobs)


def build_orchestrator() -> DeploymentOrchestrator:
    """Same wiring outside FastAPI (Celery worker, inline executor)."""
    return DeploymentOrchestrator(
        get_deployment_store(),
        AgentCloudDeploymentServices(get_docker_tester()),
        secrets=get_secret_store(),
        remediation_jobs=get_remediation_store(),
    )
