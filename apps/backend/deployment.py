"""Deployment workflow coordination and state management.

The orchestration logic is deliberately independent from FastAPI so it runs the same way
inside the Celery worker and in tests. The pipeline is resumable: it stops at
AWAITING_APPROVAL / AWAITING_SECRETS and ``run()`` continues from CONFIGURATION_READY once
the user has acted.

    REPOSITORIES_UPLOADED → CLONING → SCANNING → CONFIGURATION_READY
      → (blocking agent_allowed issues) REMEDIATING → AWAITING_APPROVAL → (approve) CONFIGURATION_READY
      → (missing secrets) AWAITING_SECRETS → (submit) CONFIGURATION_READY
      → BUILDING → TESTING → PASSED | FAILED
      → DEPLOYING → RUNNING → STOPPED
    any non-terminal → ERROR
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import os
import posixpath
import re
import time
from dataclasses import dataclass, field
from datetime import timezone, datetime
from enum import StrEnum
from threading import RLock
from typing import Any, Protocol
from uuid import uuid4

try:
    from failure_classifier import FailureClass, classify_failure
except ImportError:
    from apps.backend.failure_classifier import FailureClass, classify_failure

from events import publish_deployment_event
from stores import InMemoryRemediationJobStore, InMemorySecretStore, RemediationJobStore, SecretStore

logger = logging.getLogger("agentcloud.backend.deployment")


class DeploymentState(StrEnum):
    PROJECT_CREATED = "PROJECT_CREATED"
    QUEUED = "QUEUED"
    REPOSITORIES_UPLOADED = "REPOSITORIES_UPLOADED"
    CLONING = "CLONING"
    INSTALLING = "INSTALLING"
    SCANNING = "SCANNING"
    CONFIGURATION_READY = "CONFIGURATION_READY"
    REMEDIATING = "REMEDIATING"
    AWAITING_APPROVAL = "AWAITING_APPROVAL"
    AWAITING_SECRETS = "AWAITING_SECRETS"
    BUILDING = "BUILDING"
    TESTING = "TESTING"
    PASSED = "PASSED"
    FAILED = "FAILED"
    DEPLOYING = "DEPLOYING"
    HEALTH_CHECKING = "HEALTH_CHECKING"
    LIVE = "LIVE"
    RUNNING = "RUNNING"
    STOPPED = "STOPPED"
    ERROR = "ERROR"


S = DeploymentState

ALLOWED_TRANSITIONS: dict[DeploymentState, set[DeploymentState]] = {
    S.PROJECT_CREATED: {S.QUEUED, S.REPOSITORIES_UPLOADED, S.ERROR},
    S.QUEUED: {S.CLONING, S.REPOSITORIES_UPLOADED, S.ERROR},
    S.REPOSITORIES_UPLOADED: {S.CLONING, S.ERROR},
    S.CLONING: {S.INSTALLING, S.SCANNING, S.ERROR},
    S.INSTALLING: {S.SCANNING, S.CONFIGURATION_READY, S.BUILDING, S.FAILED, S.ERROR},
    S.SCANNING: {S.CONFIGURATION_READY, S.FAILED, S.ERROR},
    S.CONFIGURATION_READY: {S.INSTALLING, S.REMEDIATING, S.AWAITING_SECRETS, S.BUILDING, S.ERROR},
    S.REMEDIATING: {S.AWAITING_APPROVAL, S.CONFIGURATION_READY, S.BUILDING, S.FAILED, S.ERROR},
    S.AWAITING_APPROVAL: {S.CONFIGURATION_READY, S.REMEDIATING, S.ERROR},
    S.AWAITING_SECRETS: {S.CONFIGURATION_READY, S.REMEDIATING, S.ERROR},
    S.BUILDING: {S.TESTING, S.DEPLOYING, S.REMEDIATING, S.FAILED, S.ERROR},
    S.TESTING: {S.PASSED, S.REMEDIATING, S.FAILED, S.ERROR},
    S.PASSED: {S.DEPLOYING, S.ERROR},
    S.FAILED: {S.REPOSITORIES_UPLOADED, S.REMEDIATING, S.TESTING},
    S.DEPLOYING: {S.HEALTH_CHECKING, S.RUNNING, S.LIVE, S.REMEDIATING, S.FAILED, S.ERROR},
    S.HEALTH_CHECKING: {S.LIVE, S.RUNNING, S.REMEDIATING, S.FAILED, S.ERROR},
    S.LIVE: {S.STOPPED, S.ERROR, S.REPOSITORIES_UPLOADED, S.REMEDIATING},
    S.RUNNING: {S.STOPPED, S.ERROR, S.REPOSITORIES_UPLOADED, S.REMEDIATING},
    S.STOPPED: {S.RUNNING, S.LIVE, S.REPOSITORIES_UPLOADED, S.ERROR},
    S.ERROR: {S.REPOSITORIES_UPLOADED, S.REMEDIATING, S.TESTING},
}

# States in which a worker is actively doing something.
IN_FLIGHT_STATES = frozenset({
    S.QUEUED,
    S.REPOSITORIES_UPLOADED,
    S.CLONING,
    S.INSTALLING,
    S.SCANNING,
    S.CONFIGURATION_READY,
    S.REMEDIATING,
    S.BUILDING,
    S.TESTING,
    S.PASSED,
    S.DEPLOYING,
    S.HEALTH_CHECKING,
})
WAITING_STATES = frozenset({S.AWAITING_APPROVAL, S.AWAITING_SECRETS})
# The pipeline is over; the workspace sandbox must be gone.
SETTLED_STATES = frozenset({S.LIVE, S.RUNNING, S.STOPPED, S.FAILED, S.ERROR})
REDEPLOYABLE_STATES = frozenset({S.LIVE, S.RUNNING, S.STOPPED, S.FAILED, S.ERROR})

_DEPLOYMENT_RUN_LOCKS: dict[str, asyncio.Lock] = {}
_LOCK_GUARD = RLock()


def _get_deployment_lock(deployment_id: str) -> asyncio.Lock:
    with _LOCK_GUARD:
        lock = _DEPLOYMENT_RUN_LOCKS.get(deployment_id)
        if lock is None:
            lock = asyncio.Lock()
            _DEPLOYMENT_RUN_LOCKS[deployment_id] = lock
        return lock


class InvalidStateTransition(ValueError):
    """Raised when a caller attempts to skip or reverse a workflow stage."""


class PipelineInterrupted(RuntimeError):
    """A worker died mid-stage; the deployment is moved to ERROR so the user can redeploy."""


@dataclass
class Deployment:
    id: str
    repository: dict[str, Any]
    owner_key: str = ""
    installation_id: int | None = None
    slug: str = ""
    state: DeploymentState = DeploymentState.PROJECT_CREATED
    created_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    error: str | None = None
    analysis: dict[str, Any] | None = None
    primary_component: dict[str, Any] | None = None
    build_result: dict[str, Any] | None = None
    test_result: dict[str, Any] | None = None
    deployment_result: dict[str, Any] | None = None
    remediation_status: str | None = None
    events: list[dict[str, Any]] = field(default_factory=list)
    sandbox_id: str | None = None
    commit_sha: str | None = None
    url: str | None = None
    project_id: str | None = None

    @property
    def db_mode(self) -> str | None:
        return ((self.deployment_result or {}).get("_db") or {}).get("mode") or (
            (self.analysis or {}).get("_db_mode") if isinstance(self.analysis, dict) else None
        )

    @property
    def db_config(self) -> dict[str, Any] | None:
        return ((self.deployment_result or {}).get("_db") or {}).get("config") or (
            (self.analysis or {}).get("_db_config") if isinstance(self.analysis, dict) else None
        )

    @property
    def remediation_timeline(self) -> list[dict[str, Any]]:
        br_tl = (self.build_result or {}).get("_timeline") if isinstance(self.build_result, dict) else None
        if br_tl:
            return list(br_tl)
        an_tl = (self.analysis or {}).get("_remediation_timeline") if isinstance(self.analysis, dict) else None
        return list(an_tl or [])

    @property
    def warnings(self) -> list[dict[str, str]]:
        items: list[dict[str, str]] = []
        if not (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")):
            items.append({
                "code": "LLM_DISABLED",
                "message": "LLM fallback disabled: no API key (deterministic playbooks still run)",
            })
        return items

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "repository": self.repository,
            "slug": self.slug,
            "state": self.state,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "error": self.error,
            "analysis": self.analysis,
            "primary_component": self.primary_component,
            "build_result": self.build_result,
            "test_result": self.test_result,
            "deployment_result": self.deployment_result,
            "remediation_status": self.remediation_status,
            "events": self.events,
            "sandbox_id": self.sandbox_id,
            "commit_sha": self.commit_sha,
            "url": self.url,
            "db_mode": self.db_mode,
            "db_config": self.db_config,
            "remediation_timeline": self.remediation_timeline,
            "warnings": self.warnings,
        }


def set_deployment_db_meta(
    store: Any,
    deployment_id: str,
    *,
    mode: str | None = None,
    config: dict[str, Any] | None = None,
) -> Deployment | None:
    """Persist db_mode / db_config safely inside deployment_result._db (works on both SQL & memory stores)."""
    dep = store.get(deployment_id)
    if dep is None:
        return None
    cur_res = dict(dep.deployment_result or {})
    cur_db = dict(cur_res.get("_db") or {})
    if mode is not None:
        cur_db["mode"] = mode
    if config is not None:
        cur_db["config"] = config
    cur_res["_db"] = cur_db
    return store.update(deployment_id, deployment_result=cur_res)


def make_slug(repository_name: str, deployment_id: str) -> str:
    from slugs import validate_custom_slug
    base = re.sub(r"[^a-z0-9-]+", "-", (repository_name or "app").lower()).strip("-")[:56].strip("-") or "app"
    if base.startswith("xn--"):
        base = f"app-{base[4:]}"[:56].strip("-") or "app"
    suffix = deployment_id.replace("-", "")[:6]
    candidate = f"{base}-{suffix}"[:63].strip("-")
    ok, _ = validate_custom_slug(candidate)
    return candidate if ok else f"app-{suffix}"


class DeploymentStore:
    """Thread-safe in-memory repository (unit tests, single-process dev).

    Production uses ``PostgresDeploymentStore`` from deployment_store_sql.py with the same interface.
    """

    def __init__(self) -> None:
        self._deployments: dict[str, Deployment] = {}
        self._lock = RLock()

    def create(self, repository: dict[str, Any], *, owner_key: str = "", installation_id: int | None = None) -> Deployment:
        deployment_id = str(uuid4())
        deployment = Deployment(
            id=deployment_id,
            repository=repository,
            owner_key=owner_key,
            installation_id=installation_id,
            slug=make_slug(repository.get("name", ""), deployment_id),
        )
        with self._lock:
            self._deployments[deployment.id] = deployment
            self.transition(deployment.id, DeploymentState.REPOSITORIES_UPLOADED)
            return deployment

    def get(self, deployment_id: str) -> Deployment | None:
        with self._lock:
            return self._deployments.get(deployment_id)

    def list_for_owner(self, owner_key: str) -> list[Deployment]:
        with self._lock:
            items = [d for d in self._deployments.values() if d.owner_key == owner_key]
        return sorted(items, key=lambda d: d.created_at, reverse=True)

    def list_by_state(self, states: set[DeploymentState]) -> list[Deployment]:
        with self._lock:
            return [d for d in self._deployments.values() if d.state in states]

    def update(self, deployment_id: str, **data: Any) -> Deployment:
        with self._lock:
            deployment = self._deployments[deployment_id]
            for key, value in data.items():
                setattr(deployment, key, value)
            deployment.updated_at = datetime.now(timezone.utc)
            return deployment

    def delete(self, deployment_id: str) -> None:
        with self._lock:
            self._deployments.pop(deployment_id, None)

    def transition(self, deployment_id: str, target: DeploymentState, *, error: str | None = None, **data: Any) -> Deployment:
        with self._lock:
            deployment = self._deployments[deployment_id]
            if target not in ALLOWED_TRANSITIONS[deployment.state]:
                raise InvalidStateTransition(f"Cannot transition {deployment.state} to {target}")
            deployment.state = target
            deployment.updated_at = datetime.now(timezone.utc)
            if target in {
                DeploymentState.REPOSITORIES_UPLOADED,
                DeploymentState.RUNNING,
                DeploymentState.LIVE,
            }:
                deployment.error = None
            if error:
                deployment.error = error
            for key, value in data.items():
                setattr(deployment, key, value)

            event_payload = {"state": target, "at": deployment.updated_at, "error": error}
            deployment.events.append(event_payload)

        # Broadcast state transition via Redis for real-time frontend updates
        publish_deployment_event(deployment_id, {
            "deployment_id": deployment_id,
            "state": target,
            "error": error,
            "timestamp": deployment.updated_at.isoformat(),
        })
        return deployment


# ---------------------------------------------------------------------------
# Build target selection
# ---------------------------------------------------------------------------

def _norm_root(path: str | None) -> str:
    path = (path or ".").replace("\\", "/").strip("/")
    return path or "."


def select_build_target(analysis: dict[str, Any]) -> dict[str, Any]:
    """Pick the one component v1 builds and deploys (monorepos: the primary component).

    Preference: a backend/frontend component with its own Dockerfile, then a root Dockerfile,
    then any Dockerfile, then the best component without one (the build reports it missing).
    """
    components = list(analysis.get("components") or [])
    order = {"backend": 0, "frontend": 1}
    components.sort(key=lambda c: (order.get(c.get("type"), 2), -(c.get("confidence") or 0)))
    dockerfiles = list((analysis.get("infrastructure") or {}).get("dockerfiles") or [])

    def by_dir(directory: str) -> dict | None:
        return next((d for d in dockerfiles if _norm_root(posixpath.dirname(d.get("path", ""))) == directory), None)

    chosen_component: dict | None = None
    chosen_dockerfile: dict | None = None
    for component in components:
        match = by_dir(_norm_root(component.get("root")))
        if match:
            chosen_component, chosen_dockerfile = component, match
            break
    if chosen_dockerfile is None:
        chosen_dockerfile = by_dir(".") or (dockerfiles[0] if dockerfiles else None)
        chosen_component = components[0] if components else None

    if chosen_dockerfile:
        context = _norm_root(posixpath.dirname(chosen_dockerfile["path"]))
        dockerfile = posixpath.basename(chosen_dockerfile["path"])
        exposed = [int(p) for p in chosen_dockerfile.get("exposed_ports") or []]
    else:
        context = _norm_root((chosen_component or {}).get("root"))
        dockerfile = "Dockerfile"
        exposed = []

    port = (chosen_component or {}).get("port") or (exposed[0] if exposed else None)
    return {
        "component_type": (chosen_component or {}).get("type"),
        "framework": (chosen_component or {}).get("framework"),
        "root": _norm_root((chosen_component or {}).get("root")),
        "context": context,
        "dockerfile": dockerfile,
        "port": port,
        "exposed_ports": exposed,
        "test_command": (chosen_component or {}).get("test_command"),
        "has_dockerfile": chosen_dockerfile is not None,
    }


def select_monorepo_components(
    analysis: dict[str, Any],
    *,
    backend_dir: str | None = None,
    frontend_dir: str | None = None,
) -> list[dict[str, Any]]:
    """Return all distinct deployable targets (e.g. [backend, frontend] for monorepos/dual-repos, or [primary])."""
    components = list(analysis.get("components") or [])
    dockerfiles = list((analysis.get("infrastructure") or {}).get("dockerfiles") or [])

    def by_dir(directory: str) -> dict | None:
        return next((d for d in dockerfiles if _norm_root(posixpath.dirname(d.get("path", ""))) == directory), None)

    order = {"backend": 0, "frontend": 1}
    sorted_comps = sorted(components, key=lambda c: (order.get(c.get("type"), 2), -(c.get("confidence") or 0)))

    seen_keys: set[tuple[str, str]] = set()
    targets: list[dict[str, Any]] = []
    for comp in sorted_comps:
        ctype = comp.get("type")
        if ctype not in ("backend", "frontend"):
            continue
        workspace_role = comp.get("_workspace") or "primary"
        raw_root = backend_dir if (ctype == "backend" and backend_dir and backend_dir not in ("auto", "./", "")) else (
            frontend_dir if (ctype == "frontend" and frontend_dir and frontend_dir not in ("auto", "./", "")) else comp.get("root")
        )
        root = _norm_root(raw_root)
        key = (workspace_role, root)
        if key in seen_keys:
            continue
        seen_keys.add(key)
        df = by_dir(root)
        exposed = [int(p) for p in df.get("exposed_ports") or []] if df else []
        targets.append({
            "component_type": ctype,
            "workspace": workspace_role,
            "framework": comp.get("framework"),
            "language": comp.get("language"),
            "package_manager": comp.get("package_manager"),
            "entry_point": comp.get("entry_point"),
            "start_command": comp.get("start_command"),
            "root": root,
            "context": _norm_root(posixpath.dirname(df["path"])) if df else root,
            "dockerfile": posixpath.basename(df["path"]) if df else "Dockerfile",
            "port": comp.get("port") or (exposed[0] if exposed else None),
            "exposed_ports": exposed,
            "test_command": comp.get("test_command"),
            "has_dockerfile": df is not None,
        })

    if len(targets) >= 2:
        return targets
    return [select_build_target(analysis)]


def agent_fixable_blocking_issues(analysis: dict[str, Any]) -> list[dict[str, Any]]:
    issues = (analysis.get("readiness") or {}).get("issues") or []
    return [i for i in issues if i.get("deployment_blocking") and (i.get("resolution") or {}).get("agent_allowed")]


def missing_secret_keys(analysis: dict[str, Any], provided: list[str]) -> list[str]:
    try:
        from secret_catalog import filter_user_required_secrets
    except ImportError:
        from apps.backend.secret_catalog import filter_user_required_secrets

    raw_missing = list((analysis.get("environment") or {}).get("missing_secrets") or [])
    user_required, _ = filter_user_required_secrets(raw_missing)
    return sorted(set(user_required) - set(provided))


def _ensure_auto_generated_secrets(analysis: dict[str, Any], secrets_store: Any, deployment_id: str) -> None:
    """Auto-generate cryptographically random values for internal platform/app signing secrets."""
    try:
        from secret_catalog import filter_user_required_secrets, generate_internal_secret_values
    except ImportError:
        from apps.backend.secret_catalog import filter_user_required_secrets, generate_internal_secret_values

    env_block = analysis.get("environment") or {}
    candidates = list(env_block.get("auto_generated_secrets") or []) + list(env_block.get("missing_secrets") or [])
    _, internal_keys = filter_user_required_secrets(candidates)
    if not internal_keys or secrets_store is None:
        return
    try:
        already = set(secrets_store.keys(deployment_id) or [])
    except Exception:
        return
    to_generate = [k for k in internal_keys if k not in already]
    if not to_generate:
        return
    values = generate_internal_secret_values(to_generate)
    if values:
        try:
            secrets_store.set_many(deployment_id, values)
        except Exception:
            pass


# ---------------------------------------------------------------------------
# Orchestration
# ---------------------------------------------------------------------------

class DeploymentServices(Protocol):
    async def clone(self, deployment: Deployment) -> dict[str, Any]: ...

    async def scan(self, deployment: Deployment) -> dict[str, Any]: ...

    async def remediate(self, deployment: Deployment, issues: list[dict[str, Any]], analysis: dict[str, Any]) -> dict[str, Any]: ...

    async def build(self, deployment: Deployment) -> dict[str, Any]: ...

    async def test(self, deployment: Deployment, env: dict[str, str]) -> dict[str, Any]: ...

    async def deploy(self, deployment: Deployment, env: dict[str, str]) -> dict[str, Any]: ...

    async def cleanup(self, deployment: Deployment) -> None: ...

    async def stop_app(self, deployment: Deployment) -> dict[str, Any]: ...

    async def start_app(self, deployment: Deployment) -> dict[str, Any]: ...

    async def remove_app(self, deployment: Deployment) -> dict[str, Any]: ...


class DeploymentOrchestrator:
    def __init__(
        self,
        store: DeploymentStore,
        services: DeploymentServices,
        *,
        secrets: SecretStore | None = None,
        remediation_jobs: RemediationJobStore | None = None,
    ) -> None:
        self.store = store
        self.services = services
        self.secrets = secrets if secrets is not None else InMemorySecretStore()
        self.remediation_jobs = remediation_jobs if remediation_jobs is not None else InMemoryRemediationJobStore()

    # -- pipeline -----------------------------------------------------------

    async def run(self, deployment_id: str, *, require_manual_approval: bool = True) -> Deployment:
        """Advance the pipeline under a per-deployment lock and persist exact stage state."""
        lock = _get_deployment_lock(deployment_id)
        async with lock:
            deployment = self.store.get(deployment_id)
            if deployment is None:
                raise KeyError(deployment_id)
            try:
                if deployment.state in {S.REPOSITORIES_UPLOADED, S.QUEUED}:
                    await self._clone_and_scan(deployment_id)
                elif deployment.state in WAITING_STATES or deployment.state in SETTLED_STATES:
                    return deployment
                elif deployment.state != S.CONFIGURATION_READY:
                    raise PipelineInterrupted(f"Pipeline was interrupted during {deployment.state}; redeploy to retry")
                return await self._from_configuration(deployment_id, require_manual_approval=require_manual_approval)
            except asyncio.CancelledError:
                current = self.store.get(deployment_id)
                if current and current.state not in SETTLED_STATES:
                    try:
                        self.store.transition(deployment_id, S.ERROR, error="Pipeline cancelled")
                    except Exception:
                        pass
                await self._cleanup(deployment_id)
                raise
            except Exception as exc:
                current = self.store.get(deployment_id)
                if current and current.state not in SETTLED_STATES:
                    logger.warning("pipeline error", extra={"deployment_id": deployment_id, "stage": str(current.state)})
                    failed = self.store.transition(deployment_id, S.ERROR, error=str(exc))
                    await self._cleanup(deployment_id)
                    return failed
                raise

    async def trigger_remediation(self, deployment_id: str) -> Deployment:
        """Manually or automatically execute a locked diagnosis -> patch -> redeploy -> verify health loop."""
        lock = _get_deployment_lock(deployment_id)
        async with lock:
            deployment = self.store.get(deployment_id)
            if deployment is None:
                raise KeyError(deployment_id)
            if deployment.state == S.AWAITING_APPROVAL:
                self.store.transition(deployment_id, S.CONFIGURATION_READY, remediation_status=None)
                return await self._from_configuration(deployment_id, require_manual_approval=False)
            if deployment.state in {S.FAILED, S.ERROR, S.RUNNING, S.LIVE, S.REMEDIATING}:
                heal_fn = getattr(self.services, "heal_failure", None)
                verify_fn = getattr(self.services, "verify_in_sandbox", None)
                failure_msg = deployment.error or "Triggered remediation for failed deployment"
                fresh_clone = not bool(deployment.sandbox_id)
                missing_dockerfile_failure = "no dockerfile at" in failure_msg.lower()
                prev_db_mode = deployment.db_mode or ((deployment.analysis or {}).get("_db_mode"))
                if deployment.state != S.REMEDIATING:
                    deployment = self.store.transition(deployment_id, S.REMEDIATING)
                try:
                    if fresh_clone:
                        workspace = await self.services.clone(deployment)
                        deployment = self.store.update(
                            deployment_id,
                            sandbox_id=workspace.get("sandbox_id"),
                            commit_sha=workspace.get("commit_sha") or deployment.commit_sha,
                        )
                        if not deployment.analysis:
                            scanned = await self.services.scan(deployment)
                            if prev_db_mode and isinstance(scanned, dict):
                                scanned["_db_mode"] = prev_db_mode
                            deployment = self.store.update(
                                deployment_id,
                                analysis=scanned,
                                primary_component=select_build_target(scanned),
                            )

                    regenerated_container = False
                    if verify_fn is not None and deployment.sandbox_id and (fresh_clone or missing_dockerfile_failure):
                        try:
                            from deployment_events import event_broker

                            event_broker.record_log(
                                deployment_id,
                                "[REMEDIATE] Restoring sandbox containerization (Dockerfile & .dockerignore)...",
                            )
                        except Exception:
                            pass
                        updated_analysis = await verify_fn(deployment, self.secrets.get_all(deployment_id))
                        if updated_analysis:
                            if prev_db_mode and isinstance(updated_analysis, dict):
                                updated_analysis["_db_mode"] = prev_db_mode
                            deployment = self.store.update(
                                deployment_id,
                                analysis=updated_analysis,
                                primary_component=select_build_target(updated_analysis),
                            )
                            regenerated_container = True

                    if missing_dockerfile_failure and regenerated_container:
                        self.store.transition(deployment_id, S.CONFIGURATION_READY, remediation_status="applied")
                        return await self._build_test_deploy(deployment_id)

                    healed = False
                    if heal_fn is not None:
                        healed = bool(await heal_fn(deployment, "manual_remediation", failure_msg))

                    if healed:
                        refreshed = await self.services.scan(deployment)
                        if prev_db_mode and isinstance(refreshed, dict):
                            refreshed["_db_mode"] = prev_db_mode
                        self.store.update(
                            deployment_id,
                            analysis=refreshed,
                            primary_component=select_build_target(refreshed),
                        )
                        self.store.transition(deployment_id, S.CONFIGURATION_READY, remediation_status="applied")
                        return await self._build_test_deploy(deployment_id)

                    if regenerated_container:
                        self.store.transition(deployment_id, S.CONFIGURATION_READY, remediation_status="applied")
                        return await self._build_test_deploy(deployment_id)

                    return self.store.transition(
                        deployment_id,
                        S.FAILED,
                        error=deployment.error or "Remediation could not resolve the failure",
                    )
                except Exception as exc:
                    current = self.store.get(deployment_id)
                    if current and current.state == S.REMEDIATING:
                        return self.store.transition(deployment_id, S.FAILED, error=str(exc))
                    raise
            raise InvalidStateTransition(f"Cannot run remediation from state {deployment.state}")

    async def _clone_and_scan(self, deployment_id: str) -> None:
        deployment = self.store.transition(deployment_id, S.CLONING)
        prev_db_mode = deployment.db_mode or ((deployment.analysis or {}).get("_db_mode"))
        workspace = await self.services.clone(deployment)
        deployment = self.store.transition(
            deployment_id, S.SCANNING, sandbox_id=workspace.get("sandbox_id"), commit_sha=workspace.get("commit_sha")
        )
        analysis = await self.services.scan(deployment)
        if prev_db_mode and isinstance(analysis, dict):
            analysis["_db_mode"] = prev_db_mode
        try:
            from deployment_services import reconcile_analysis_with_secrets
            analysis = reconcile_analysis_with_secrets(analysis, self.secrets.keys(deployment_id), db_mode=prev_db_mode)
            if prev_db_mode:
                analysis["_db_mode"] = prev_db_mode
        except Exception:
            pass
        self.store.transition(
            deployment_id, S.CONFIGURATION_READY, analysis=analysis, primary_component=select_build_target(analysis)
        )

    async def _from_configuration(self, deployment_id: str, *, require_manual_approval: bool = True) -> Deployment:
        deployment = self.store.get(deployment_id)
        analysis = deployment.analysis or {}

        def _log_step(msg: str, level: str = "INFO") -> None:
            try:
                from deployment_events import event_broker
                event_broker.record_log(deployment_id, msg, level=level)
            except Exception:
                pass

        # Warn-first: blocking issues the AI may not fix don't stop the deployment
        # (yet). Say so in the log and pipeline console instead of passing silently.
        try:
            from approval_policy import unresolved_blockers
        except ImportError:
            from apps.backend.approval_policy import unresolved_blockers
        blockers = unresolved_blockers(analysis)
        if blockers:
            ids = ", ".join(str(b.get("id") or b.get("message") or "?") for b in blockers[:5])
            logger.warning(
                "deployment.unresolved_blockers deployment=%s count=%d ids=%s: continuing (warn-only)",
                deployment_id,
                len(blockers),
                ids,
            )
            _log_step(
                f"[PIPELINE] {len(blockers)} blocking issue(s) can't be fixed automatically ({ids}). "
                "Deployment continues for now; review them before going live.",
                level="WARN",
            )

        if deployment.remediation_status is None:
            if agent_fixable_blocking_issues(analysis):
                _log_step("[PIPELINE] Blocking issues detected; starting AI remediation...")
                remediated = await self._remediate(deployment_id)
                if require_manual_approval:
                    _log_step("[PIPELINE] Remediation ready — awaiting manual approval", level="WARN")
                    return remediated
                # Auto-approve when manual approval is not requested
                self.store.transition(deployment_id, S.CONFIGURATION_READY, remediation_status="approved")
                prev_mode = (deployment.analysis or {}).get("_db_mode") or deployment.db_mode
                deployment = self.store.get(deployment_id)
                analysis = await self.services.scan(deployment)
                if prev_mode and isinstance(analysis, dict):
                    analysis["_db_mode"] = prev_mode
                deployment = self.store.update(
                    deployment_id,
                    analysis=analysis,
                    primary_component=select_build_target(analysis),
                    remediation_status="applied",
                )
            else:
                deployment = self.store.update(deployment_id, remediation_status="not_needed")
        elif deployment.remediation_status == "approved":
            # The agent changed files: re-analyse so build target and secrets reflect them.
            prev_mode = (deployment.analysis or {}).get("_db_mode") or deployment.db_mode
            analysis = await self.services.scan(deployment)
            if prev_mode and isinstance(analysis, dict):
                analysis["_db_mode"] = prev_mode
            deployment = self.store.update(
                deployment_id,
                analysis=analysis,
                primary_component=select_build_target(analysis),
                remediation_status="applied",
            )

        missing = missing_secret_keys(analysis, self.secrets.keys(deployment_id))
        eff_db_mode = deployment.db_mode or (analysis.get("_db_mode") if isinstance(analysis, dict) else None)
        if eff_db_mode in ("provisioned", "none"):
            missing = [k for k in missing if k not in ("DATABASE_URL", "DB_URL")]
        if eff_db_mode == "external" and "DATABASE_URL" in (self.secrets.keys(deployment_id) or []):
            missing = [k for k in missing if k != "DATABASE_URL"]
        if missing:
            _log_step(f"[PIPELINE] Waiting for required secrets: {', '.join(missing)}", level="WARN")
            return self.store.transition(deployment_id, S.AWAITING_SECRETS)

        _ensure_auto_generated_secrets(analysis, self.secrets, deployment_id)

        configured_keys = sorted(set(self.secrets.keys(deployment_id) or []))
        if configured_keys:
            _log_step(
                f"[SECRETS] Injecting {len(configured_keys)} environment variable(s): {', '.join(configured_keys)}"
            )

        verify_fn = getattr(self.services, "verify_in_sandbox", None)
        if verify_fn is not None and deployment.sandbox_id:
            try:
                deployment = self.store.transition(deployment_id, S.INSTALLING)
            except Exception:
                pass
            updated_analysis = await verify_fn(deployment, self.secrets.get_all(deployment_id))
            if updated_analysis:
                analysis = updated_analysis
                deployment = self.store.update(
                    deployment_id,
                    analysis=analysis,
                    primary_component=select_build_target(analysis),
                )

        return await self._build_test_deploy(deployment_id)

    async def _remediate(self, deployment_id: str) -> Deployment:
        deployment = self.store.transition(deployment_id, S.REMEDIATING)
        analysis = deployment.analysis or {}
        issues = (analysis.get("readiness") or {}).get("issues") or []
        try:
            result = await self.services.remediate(deployment, issues, analysis)
        except Exception as exc:
            self.remediation_jobs.save(deployment_id, deployment.sandbox_id, "failed", None, str(exc))
            raise
        self.remediation_jobs.save(deployment_id, deployment.sandbox_id, result.get("status", "completed"), result, result.get("error"))
        return self.store.transition(deployment_id, S.AWAITING_APPROVAL, remediation_status="pending_approval")

    async def _build_test_deploy(self, deployment_id: str, *, skip_initial_build: bool = False) -> Deployment:
        heal_detailed_fn = getattr(self.services, "heal_failure_detailed", None)
        heal_fn = getattr(self.services, "heal_failure", None)
        verify_health_fn = getattr(self.services, "verify_live_health", None)
        snapshot_df_fn = getattr(self.services, "read_dockerfile_snapshot", None)
        restore_df_fn = getattr(self.services, "restore_dockerfile_snapshot", None)
        ctx_hash_fn = getattr(self.services, "compute_context_hash", None)
        provision_db_fn = getattr(self.services, "provision_database", None)
        migrate_db_fn = getattr(self.services, "migrate_database", None)

        max_heal_attempts = 5 if (heal_detailed_fn is not None or heal_fn is not None) else 0
        heal_attempts = 0
        build_oom_retried = False
        low_memory_mode = False
        seen_signatures: set[str] = set()
        attempted_rungs: set[tuple[str, str]] = set()
        llm_preflight_warned = False
        last_sig: str | None = None
        last_category: FailureClass | None = None
        last_rung_id: str | None = None
        last_attempt_instr: str | None = None
        last_attempt_step_num: int | None = None

        cur_dep = self.store.get(deployment_id)
        existing_build = (cur_dep.build_result or {}) if cur_dep else {}
        last_good_build: dict[str, Any] | None = existing_build if existing_build.get("success") and existing_build.get("image") else None
        last_context_hash: str | None = None
        if skip_initial_build and last_good_build and ctx_hash_fn is not None and cur_dep and cur_dep.sandbox_id:
            try:
                last_context_hash = await ctx_hash_fn(cur_dep)
            except Exception:
                last_context_hash = "skip"
        last_good_dockerfile: tuple[str, str] | None = None
        last_attempt_pre_df: tuple[str, str] | None = None
        last_attempt_step: str | None = None
        timeline: list[dict[str, Any]] = list(cur_dep.remediation_timeline if cur_dep else [])

        def _merge_build(res: dict[str, Any] | None) -> dict[str, Any]:
            merged = dict(res or {})
            if timeline:
                merged["_timeline"] = list(timeline)
            return merged

        def _merge_deploy(res: dict[str, Any] | None, *, mode: str | None = None, config: dict[str, Any] | None = None) -> dict[str, Any]:
            dep_obj = self.store.get(deployment_id)
            cur_dep_res = dict((dep_obj.deployment_result if dep_obj else None) or {})
            cur_db = dict(cur_dep_res.get("_db") or {})
            if mode is not None:
                cur_db["mode"] = mode
            if config is not None:
                cur_db["config"] = config
            merged = {**cur_dep_res, **(res or {})}
            if cur_db:
                merged["_db"] = cur_db
            return merged

        _ensure_auto_generated_secrets(
            (cur_dep.analysis or {}) if cur_dep else {},
            self.secrets,
            deployment_id,
        )

        def _emit(msg: str, level: str = "INFO") -> None:
            try:
                from deployment_events import event_broker
                event_broker.record_log(deployment_id, msg, level=level)
            except Exception:
                pass

        def _record_heal_job(entry: dict[str, Any]) -> None:
            try:
                dep_now = self.store.get(deployment_id)
                self.remediation_jobs.save(
                    deployment_id,
                    dep_now.sandbox_id if dep_now else None,
                    entry["outcome"],
                    {
                        "deployment_id": deployment_id,
                        "attempt": entry["attempt"],
                        "failed_stage": entry["stage"],
                        "failure_class": entry["failure_class"],
                        "failure_reason": entry["short_root_cause"],
                        "diagnosis": entry["action"],
                        "files_changed": entry.get("files_changed") or [],
                        "git_diff": entry.get("git_diff") or "",
                        "result": entry["outcome"],
                        "duration_sec": entry.get("duration_sec", 0.0),
                    },
                    None if entry["outcome"] != "failed" else entry["short_root_cause"],
                )
            except Exception:
                pass

        def _persist_timeline() -> None:
            dep_obj = self.store.get(deployment_id)
            cur_br = dict((dep_obj.build_result if dep_obj else None) or {})
            cur_br["_timeline"] = list(timeline)
            self.store.update(deployment_id, build_result=cur_br)

        def _save_timeline(entry: dict[str, Any]) -> None:
            timeline.append(entry)
            _persist_timeline()
            _record_heal_job(entry)

        async def _retain_memory(
            dep_obj: Deployment | None,
            *,
            outcome: str,
            error_class: str = "",
            error_signature: str = "",
            log_excerpt: str = "",
            remediation_action: str = "",
            remediation_worked: bool = False,
            duration_sec: float = 0.0,
            retries: int = 0,
        ) -> None:
            if dep_obj is None:
                return
            analysis_obj = dep_obj.analysis or {}
            comp = dep_obj.primary_component or {}
            framework = str(comp.get("framework") or analysis_obj.get("application_type") or "unknown")
            runtime = str(comp.get("language") or "unknown")
            cfg_summary = {
                "build_command": comp.get("build_command"),
                "start_command": comp.get("start_command"),
                "port": comp.get("port"),
                "db_mode": dep_obj.db_mode,
            }
            try:
                from ai_memory import mask_app_secrets, memory_owner, project_name
                from hindsight_memory import DeploymentMemoryRecord, default_memory_service

                user_id = await asyncio.to_thread(memory_owner, dep_obj.owner_key)
                if user_id is None:
                    return
                # The excerpt can start in the middle of a secret, which masking would then miss.
                if len(log_excerpt) >= 1200:
                    log_excerpt = log_excerpt.partition("\n")[2]
                cfg_summary = await asyncio.to_thread(mask_app_secrets, dep_obj.id, cfg_summary)
                safe = await asyncio.to_thread(
                    mask_app_secrets,
                    dep_obj.id,
                    {
                        "error_signature": error_signature,
                        "log_excerpt": log_excerpt,
                        "remediation_action": remediation_action,
                    },
                )
                rec = DeploymentMemoryRecord(
                    project_id=project_name(dep_obj),
                    framework=framework,
                    runtime=runtime,
                    platform="docker",
                    config_summary=cfg_summary,
                    outcome=outcome,
                    error_class=error_class,
                    **safe,
                    remediation_worked=remediation_worked,
                    duration_sec=duration_sec,
                    retries=retries,
                    deployment_id=dep_obj.id,
                )
                ok = await asyncio.to_thread(default_memory_service.retain_attempt, rec, user_id=user_id)
                if ok:
                    _emit(
                        f"[MEMORY] Retained deploy memory to Hindsight (outcome={outcome}, worked={remediation_worked})"
                    )
            except Exception:
                logger.warning("could not save AI memory", extra={"deployment_id": deployment_id}, exc_info=True)

        def _should_provision_db(dep_obj: Deployment | None) -> bool:
            if not dep_obj:
                return False
            mode = (
                dep_obj.db_mode
                or ((dep_obj.analysis or {}).get("_db_mode"))
                or (((dep_obj.deployment_result or {}).get("_db") or {}).get("mode"))
            )
            if mode != "provisioned":
                return False
            db_info = ((dep_obj.analysis or {}).get("database") or {})
            return bool(db_info.get("detected"))

        migrated_image: str | None = None
        db_ready = False

        while True:
            dep_now = self.store.get(deployment_id)
            cur_ctx_hash: str | None = None
            if ctx_hash_fn is not None and dep_now and dep_now.sandbox_id:
                try:
                    cur_ctx_hash = await ctx_hash_fn(dep_now)
                except Exception:
                    cur_ctx_hash = None

            if (
                skip_initial_build
                and last_good_build is not None
                and last_good_build.get("image")
            ) or (
                last_good_build is not None
                and last_good_build.get("image")
                and cur_ctx_hash is not None
                and cur_ctx_hash == last_context_hash
            ):
                skip_initial_build = False
                build = last_good_build
                _emit(f"[BUILD] Reusing last good image {build.get('image')} (build context unchanged)")
            else:
                skip_initial_build = False
                if dep_now and dep_now.state != S.BUILDING:
                    deployment = self.store.transition(deployment_id, S.BUILDING)
                else:
                    deployment = dep_now or self.store.get(deployment_id)
                try:
                    build = await self.services.build(deployment, low_memory_mode=low_memory_mode)
                except TypeError:
                    build = await self.services.build(deployment)

                if not build.get("success"):
                    reason = build.get("failure_reason") or "Image build failed"
                    raw_logs = build.get("logs") or ""
                    logs = raw_logs[-12000:]
                    classified = classify_failure(
                        "build",
                        reason,
                        raw_logs,
                        exit_code=build.get("exit_code"),
                        oom_killed=bool(build.get("oom_killed")),
                        build_step=build.get("build_step"),
                    )

                    try:
                        from failure_classifier import extract_failing_step_index
                    except ImportError:
                        from apps.backend.failure_classifier import extract_failing_step_index
                    cur_step_num = extract_failing_step_index(raw_logs)

                    # Signature-based + step-progress decision table
                    if last_attempt_pre_df is not None and timeline and timeline[-1].get("outcome") in {"succeeded", "applied"}:
                        made_step_progress = (
                            cur_step_num is not None
                            and last_attempt_step_num is not None
                            and cur_step_num > last_attempt_step_num
                        )
                        same_sig = (last_sig is not None and classified.signature == last_sig)
                        earlier_or_broken = (
                            not made_step_progress
                            and (
                                bool(last_good_dockerfile)
                                or (
                                    last_category is not None
                                    and classified.failure_class != last_category
                                    and classified.failure_class == FailureClass.DOCKERFILE_ERROR
                                )
                                or (
                                    bool(last_attempt_instr)
                                    and bool(classified.failing_instruction)
                                    and classified.failing_instruction != last_attempt_instr
                                    and "FROM " in classified.failing_instruction.upper()
                                )
                            )
                        )
                        if made_step_progress and not same_sig:
                            timeline[-1]["outcome"] = "succeeded"
                            timeline[-1]["result"] = "succeeded"
                            _persist_timeline()
                            _record_heal_job(timeline[-1])
                            await _retain_memory(
                                dep_now,
                                outcome="success",
                                error_class=str(timeline[-1].get("failure_class") or ""),
                                error_signature=str(timeline[-1].get("short_root_cause") or ""),
                                log_excerpt=raw_logs[-1200:],
                                remediation_action=str(timeline[-1].get("action") or ""),
                                remediation_worked=True,
                                duration_sec=float(timeline[-1].get("duration_sec") or 0.0),
                                retries=heal_attempts,
                            )
                            last_attempt_pre_df = None
                        elif same_sig or earlier_or_broken:
                            if restore_df_fn is not None:
                                snap_to_restore = last_good_dockerfile or last_attempt_pre_df
                                await restore_df_fn(deployment, snap_to_restore[0], snap_to_restore[1])
                            timeline[-1]["outcome"] = "reverted"
                            timeline[-1]["result"] = "reverted"
                            why = "same failure signature" if same_sig else "patch caused earlier/broken failure"
                            timeline[-1]["action"] = (
                                f"{timeline[-1].get('action', '')} — reverted ({why}: {classified.short_root_cause})"
                            ).strip()
                            _persist_timeline()
                            _record_heal_job(timeline[-1])
                            await _retain_memory(
                                dep_now,
                                outcome="failure",
                                error_class=str(timeline[-1].get("failure_class") or classified.failure_class.value),
                                error_signature=classified.short_root_cause,
                                log_excerpt=raw_logs[-1200:],
                                remediation_action=str(timeline[-1].get("action") or ""),
                                remediation_worked=False,
                                duration_sec=float(timeline[-1].get("duration_sec") or 0.0),
                                retries=heal_attempts,
                            )
                            last_attempt_pre_df = None
                            low_memory_mode = False
                            # If the reverted patch caused a different failure (e.g. DOCKERFILE_ERROR),
                            # continue the ORIGINAL category's ladder instead of switching to LLM.
                            if last_category is not None and classified.failure_class != last_category:
                                try:
                                    from dataclasses import replace as _dc_replace
                                    classified = _dc_replace(classified, failure_class=last_category)
                                except Exception:
                                    pass

                    # Fix 5: BUILD_OOM — zero LLM calls, serialize + lower parallelism retry once
                    if classified.failure_class == FailureClass.BUILD_OOM:
                        if not build_oom_retried:
                            build_oom_retried = True
                            low_memory_mode = True
                            _emit("[PIPELINE] Build killed by OOM (exit 137); retrying once with reduced build parallelism (no LLM)...", level="WARN")
                            _save_timeline({
                                "attempt": heal_attempts,
                                "stage": "build",
                                "failure_class": FailureClass.BUILD_OOM.value,
                                "short_root_cause": classified.short_root_cause,
                                "action": "Retry build with NEXT_BUILD_WORKERS=1 and bumped memory cap",
                                "files_changed": [],
                                "git_diff": "",
                                "outcome": "succeeded",
                                "duration_sec": float(build.get("duration") or 0.0),
                            })
                            continue
                        oom_msg = "Build ran out of memory. Increase Docker memory to 6 GB."
                        _emit(f"[PIPELINE] {oom_msg}", level="ERROR")
                        _save_timeline({
                            "attempt": heal_attempts,
                            "stage": "build",
                            "failure_class": FailureClass.BUILD_OOM.value,
                            "short_root_cause": oom_msg,
                            "action": "Stopped after OOM retry exhaustion (Docker memory limit too low)",
                            "files_changed": [],
                            "git_diff": "",
                            "outcome": "failed",
                            "duration_sec": float(build.get("duration") or 0.0),
                        })
                        failed = self.store.transition(
                            deployment_id,
                            S.FAILED,
                            build_result=_merge_build({**build, "failure_class": FailureClass.BUILD_OOM.value}),
                            error=oom_msg,
                        )
                        await self._cleanup(deployment_id)
                        return failed

                    try:
                        from playbooks import PLAYBOOK_REGISTRY
                        from failure_classifier import build_diagnosis_input
                    except ImportError:
                        from apps.backend.playbooks import PLAYBOOK_REGISTRY
                        from apps.backend.failure_classifier import build_diagnosis_input

                    playbook_rungs = PLAYBOOK_REGISTRY.get(classified.failure_class, ())
                    has_untried_rung = any(
                        (classified.failure_class.value, r.__name__.lstrip("_")) not in attempted_rungs
                        for r in playbook_rungs
                    )

                    # Fix 1: Non-code failures do NOT invoke LLM (unless a deterministic playbook exists for this class)
                    if not classified.is_code_fixable and not has_untried_rung:
                        _save_timeline({
                            "attempt": heal_attempts,
                            "stage": "build",
                            "failure_class": classified.failure_class.value,
                            "short_root_cause": classified.short_root_cause,
                            "action": "Skipped AI code remediation (config/infrastructure failure)",
                            "files_changed": [],
                            "git_diff": "",
                            "outcome": "skipped-infra",
                            "duration_sec": float(build.get("duration") or 0.0),
                        })
                        failed = self.store.transition(
                            deployment_id,
                            S.FAILED,
                            build_result=_merge_build({**build, "failure_class": classified.failure_class.value}),
                            error=classified.short_root_cause,
                        )
                        await self._cleanup(deployment_id)
                        return failed

                    # Duplicate failure signature -> stop only if no untried playbook rungs remain
                    if classified.signature in seen_signatures and not has_untried_rung:
                        stop_msg = f"Stopped remediation: identical failure recurred ({classified.short_root_cause})"
                        _emit(f"[PIPELINE] {stop_msg}", level="ERROR")
                        _save_timeline({
                            "attempt": heal_attempts,
                            "stage": "build",
                            "category": classified.failure_class.value,
                            "failure_class": classified.failure_class.value,
                            "rung_id": "exhausted",
                            "signature_hash": hashlib.sha256(classified.signature.encode()).hexdigest()[:12],
                            "short_root_cause": classified.short_root_cause,
                            "evidence_line": classified.evidence_line,
                            "action": "Stopped on duplicate failure signature (no progress)",
                            "files_changed": [],
                            "git_diff": "",
                            "patch_diff": "",
                            "outcome": "failed",
                            "result": "failed",
                            "duration_sec": 0.0,
                        })
                        failed = self.store.transition(
                            deployment_id,
                            S.FAILED,
                            build_result=_merge_build({**build, "failure_class": classified.failure_class.value}),
                            error=stop_msg,
                        )
                        await self._cleanup(deployment_id)
                        return failed
                    seen_signatures.add(classified.signature)

                    if max_heal_attempts > 0 and heal_attempts < max_heal_attempts:
                        if not llm_preflight_warned and not (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")):
                            llm_preflight_warned = True
                            _emit(
                                "[REMEDIATE] LLM fallback disabled: no API key (deterministic playbooks still run).",
                                level="WARN",
                            )
                        heal_attempts += 1
                        if snapshot_df_fn is not None:
                            last_attempt_pre_df = await snapshot_df_fn(deployment)
                        last_attempt_step = build.get("build_step")
                        last_attempt_step_num = cur_step_num
                        last_sig = classified.signature
                        last_category = classified.failure_class
                        last_attempt_instr = classified.failing_instruction
                        diag_summary = build_diagnosis_input("build", reason, raw_logs, max_chars=8000)
                        _emit(
                            f"[PIPELINE] Build failed ({classified.failure_class.value}: {classified.short_root_cause}); "
                            f"starting remediation attempt {heal_attempts}/{max_heal_attempts}...",
                            level="WARN",
                        )
                        deployment = self.store.transition(
                            deployment_id,
                            S.REMEDIATING,
                            build_result={**build, "failure_class": classified.failure_class.value},
                        )
                        t_heal = time.monotonic()
                        if heal_detailed_fn is not None:
                            try:
                                heal_res = await heal_detailed_fn(
                                    deployment,
                                    "build",
                                    diag_summary,
                                    attempt=heal_attempts,
                                    max_attempts=max_heal_attempts,
                                    attempted_rungs=attempted_rungs,
                                    logs_text=raw_logs,
                                    failure_class=classified.failure_class.value,
                                )
                            except TypeError:
                                heal_res = await heal_detailed_fn(
                                    deployment,
                                    "build",
                                    diag_summary,
                                    attempt=heal_attempts,
                                    max_attempts=max_heal_attempts,
                                )
                            healed = bool(heal_res.get("changed"))
                        else:
                            healed = await heal_fn(deployment, "build", diag_summary)
                            heal_res = {"changed": healed, "files_changed": [], "git_diff": "", "diagnosis": reason}
                        dur = round(time.monotonic() - t_heal, 2)
                        rung_id = heal_res.get("rung_id") or ("llm_fallback" if healed else "none")
                        last_rung_id = rung_id
                        if rung_id and rung_id != "none":
                            attempted_rungs.add((classified.failure_class.value, rung_id))
                        sig_hash = hashlib.sha256(classified.signature.encode()).hexdigest()[:12]
                        _save_timeline({
                            "attempt": heal_attempts,
                            "stage": "build",
                            "category": classified.failure_class.value,
                            "failure_class": classified.failure_class.value,
                            "rung_id": rung_id,
                            "preflight": heal_res.get("preflight"),
                            "signature_hash": sig_hash,
                            "short_root_cause": classified.short_root_cause,
                            "evidence_line": classified.evidence_line,
                            "warning": heal_res.get("warning"),
                            "action": heal_res.get("diagnosis") or "Edited Dockerfile / app config",
                            "files_changed": heal_res.get("files_changed") or [],
                            "git_diff": heal_res.get("git_diff") or "",
                            "patch_diff": heal_res.get("git_diff") or "",
                            "outcome": "succeeded" if healed else "failed",
                            "result": "applied" if healed else "failed",
                            "duration_sec": dur,
                        })
                        if healed:
                            try:
                                prev_mode = (deployment.analysis or {}).get("_db_mode") or deployment.db_mode
                                refreshed = await self.services.scan(deployment)
                                if prev_mode and isinstance(refreshed, dict):
                                    refreshed["_db_mode"] = prev_mode
                                self.store.update(
                                    deployment_id,
                                    analysis=refreshed,
                                    primary_component=select_build_target(refreshed),
                                )
                            except Exception:
                                pass
                            last_context_hash = None
                            continue
                        has_more_rungs = any(
                            (classified.failure_class.value, r.__name__.lstrip("_")) not in attempted_rungs
                            for r in playbook_rungs
                        )
                        if has_more_rungs and heal_attempts < max_heal_attempts:
                            _emit(
                                f"[PIPELINE] Remediation rung {rung_id} failed/rejected; advancing to next rung...",
                                level="WARN",
                            )
                            continue
                        failed = self.store.transition(
                            deployment_id,
                            S.FAILED,
                            build_result=_merge_build({**build, "failure_class": classified.failure_class.value}),
                            error=reason or classified.short_root_cause,
                        )
                        await self._cleanup(deployment_id)
                        return failed

                    # Exhausted all rungs and attempts -> escalate with structured report
                    tried_summary = ", ".join(f"{t.get('rung_id')}->{t.get('signature_hash')}" for t in timeline if t.get("rung_id"))
                    escalation_msg = (
                        f"Remediation exhausted ({classified.failure_class.value}). "
                        f"Root cause: {classified.evidence_line or classified.short_root_cause}. "
                        f"Rungs tried: [{tried_summary or 'none'}]."
                    )
                    _emit(f"[PIPELINE] {escalation_msg}", level="ERROR")
                    failed = self.store.transition(
                        deployment_id,
                        S.FAILED,
                        build_result=_merge_build({**build, "failure_class": classified.failure_class.value}),
                        error=reason or classified.short_root_cause,
                    )
                    await self._cleanup(deployment_id)
                    return failed

                # Build succeeded — snapshot last good image, context hash & Dockerfile
                low_memory_mode = False
                last_good_build = build
                last_attempt_pre_df = None
                if snapshot_df_fn is not None and deployment.sandbox_id:
                    last_good_dockerfile = await snapshot_df_fn(deployment)
                if ctx_hash_fn is not None and deployment.sandbox_id:
                    last_context_hash = await ctx_hash_fn(deployment)

            # Fix 2a: Provision (or reattach to) the Postgres container & run Prisma migrations if selected
            dep_for_db = self.store.get(deployment_id)
            if _should_provision_db(dep_for_db) and provision_db_fn is not None:
                if not db_ready:
                    prev_config = getattr(dep_for_db, "db_config", None) or {}
                    db_info = await provision_db_fn(dep_for_db)
                    self.secrets.set_many(deployment_id, {"DATABASE_URL": db_info["database_url"]})
                    # Seed once per database. A database that already existed is only seeded if an
                    # earlier run recorded that it never got that far.
                    seeded = False if db_info.get("created", True) else bool(prev_config.get("seeded", True))
                    dep_for_db = self.store.update(
                        deployment_id,
                        deployment_result=_merge_deploy(
                            None,
                            mode="provisioned",
                            config={
                                "container_name": db_info["container_name"],
                                "network_name": db_info["network_name"],
                                "volume_name": db_info["volume_name"],
                                "masked_url": db_info["masked_url"],
                                "seeded": seeded,
                            },
                        ),
                    )
                    db_ready = True
                if migrate_db_fn is not None and build.get("image") and migrated_image != build.get("image"):
                    db_url = self.secrets.get_all(deployment_id).get("DATABASE_URL", "")
                    if db_url:
                        db_config = dict(dep_for_db.db_config or {})
                        migration = await migrate_db_fn(
                            dep_for_db,
                            build["image"],
                            db_url,
                            db_config.get("network_name"),
                            run_seed=not db_config.get("seeded"),
                        )
                        if not (migration.get("migrated") or migration.get("skipped")):
                            detail = next(
                                (ln.strip() for ln in reversed((migration.get("output") or "").splitlines()) if ln.strip()),
                                "no output",
                            )
                            _emit(
                                "[PIPELINE] Database migration failed; stopping before the new version goes live. "
                                "No data-loss changes were forced.",
                                level="ERROR",
                            )
                            failed = self.store.transition(
                                deployment_id,
                                S.FAILED,
                                build_result=_merge_build(build),
                                error=f"Database migration failed: {detail[:300]}",
                            )
                            await self._cleanup(deployment_id)
                            return failed
                        migrated_image = build.get("image")
                        if migration.get("migrated") and not db_config.get("seeded"):
                            dep_for_db = self.store.update(
                                deployment_id,
                                deployment_result=_merge_deploy(None, config={**db_config, "seeded": True}),
                            )

            dep_testing = self.store.get(deployment_id)
            if dep_testing and dep_testing.state != S.TESTING:
                deployment = self.store.transition(deployment_id, S.TESTING, build_result=_merge_build(build))
            else:
                deployment = self.store.update(deployment_id, build_result=_merge_build(build))
            env = self.secrets.get_all(deployment_id)
            test_result = await self.services.test(deployment, env)
            if not test_result.get("passed", False):
                reason = test_result.get("failure_reason") or test_result.get("error") or "Docker test service reported a failed test run"
                logs = (test_result.get("logs") or test_result.get("test_output") or "")[-4000:]
                classified = classify_failure("test", reason, logs)

                # Fix 1 & 2: Infrastructure/config failure NEVER calls LLM and preserves last good image!
                if not classified.is_code_fixable:
                    _emit(
                        f"[PIPELINE] Test stopped with {classified.failure_class.value}: {classified.short_root_cause} (skipping LLM & preserving built image)",
                        level="ERROR",
                    )
                    _save_timeline({
                        "attempt": heal_attempts,
                        "stage": "test",
                        "failure_class": classified.failure_class.value,
                        "short_root_cause": classified.short_root_cause,
                        "action": "Skipped AI code remediation (fix DB/secret config and Retry from last good image)",
                        "files_changed": [],
                        "git_diff": "",
                        "outcome": "skipped-infra",
                        "duration_sec": float(test_result.get("duration") or 0.0),
                    })
                    failed = self.store.transition(
                        deployment_id,
                        S.FAILED,
                        test_result={**test_result, "failure_class": classified.failure_class.value},
                        error=classified.short_root_cause,
                    )
                    await self._cleanup(deployment_id)
                    return failed

                if classified.signature in seen_signatures:
                    stop_msg = f"Stopped remediation: identical runtime failure recurred ({classified.short_root_cause})"
                    _emit(f"[PIPELINE] {stop_msg}", level="ERROR")
                    _save_timeline({
                        "attempt": heal_attempts,
                        "stage": "test",
                        "failure_class": classified.failure_class.value,
                        "short_root_cause": classified.short_root_cause,
                        "action": "Stopped on duplicate failure signature (no progress)",
                        "files_changed": [],
                        "git_diff": "",
                        "outcome": "failed",
                        "duration_sec": 0.0,
                    })
                    failed = self.store.transition(
                        deployment_id,
                        S.FAILED,
                        test_result={**test_result, "failure_class": classified.failure_class.value},
                        error=stop_msg,
                    )
                    await self._cleanup(deployment_id)
                    return failed
                seen_signatures.add(classified.signature)

                if max_heal_attempts > 0 and heal_attempts < max_heal_attempts:
                    heal_attempts += 1
                    _emit(
                        f"[PIPELINE] Smoke test failed ({classified.failure_class.value}: {classified.short_root_cause}); "
                        f"triggering AI remediation attempt {heal_attempts}/{max_heal_attempts}...",
                        level="WARN",
                    )
                    deployment = self.store.transition(
                        deployment_id,
                        S.REMEDIATING,
                        test_result={**test_result, "failure_class": classified.failure_class.value},
                    )
                    t_heal = time.monotonic()
                    if heal_detailed_fn is not None:
                        heal_res = await heal_detailed_fn(
                            deployment,
                            "test",
                            f"{reason}\n\n{logs}".strip(),
                            attempt=heal_attempts,
                            max_attempts=max_heal_attempts,
                        )
                        healed = bool(heal_res.get("changed"))
                    else:
                        healed = await heal_fn(deployment, "test", f"{reason}\n\n{logs}".strip())
                        heal_res = {"changed": healed, "files_changed": [], "git_diff": "", "diagnosis": reason}
                    dur = round(time.monotonic() - t_heal, 2)
                    _save_timeline({
                        "attempt": heal_attempts,
                        "stage": "test",
                        "failure_class": classified.failure_class.value,
                        "short_root_cause": classified.short_root_cause,
                        "action": heal_res.get("diagnosis") or "Patched startup / runtime configuration",
                        "files_changed": heal_res.get("files_changed") or [],
                        "git_diff": heal_res.get("git_diff") or "",
                        "outcome": "succeeded" if healed else "failed",
                        "duration_sec": dur,
                    })
                    if healed:
                        try:
                            refreshed = await self.services.scan(deployment)
                            self.store.update(
                                deployment_id,
                                analysis=refreshed,
                                primary_component=select_build_target(refreshed),
                            )
                        except Exception:
                            pass
                        last_context_hash = None
                        continue
                    failed = self.store.transition(
                        deployment_id,
                        S.FAILED,
                        test_result={**test_result, "failure_class": classified.failure_class.value},
                        error=reason or classified.short_root_cause,
                    )
                    await self._cleanup(deployment_id)
                    return failed

                failed = self.store.transition(
                    deployment_id,
                    S.FAILED,
                    test_result={**test_result, "failure_class": classified.failure_class.value},
                    error=reason or classified.short_root_cause,
                )
                await self._cleanup(deployment_id)
                return failed

            self.store.transition(deployment_id, S.PASSED, test_result=test_result)
            deployment = self.store.transition(deployment_id, S.DEPLOYING)
            try:
                raw_dep = await self.services.deploy(deployment, env)
            except Exception as exc:
                c_logs = str(getattr(exc, "container_logs", "") or "")
                is_timeout = bool(getattr(exc, "timed_out", False))
                prev_kept = bool(getattr(exc, "previous_revision_kept", False))
                _save_timeline({
                    "attempt": heal_attempts,
                    "stage": "deploy",
                    "failure_class": FailureClass.APP_RUNTIME_ERROR.value if not is_timeout else "DEPLOY_STARTUP_TIMEOUT",
                    "short_root_cause": str(exc)[:500],
                    "action": "Replacement container failed startup check",
                    "container_logs": c_logs,
                    "previous_revision_kept": prev_kept,
                    "files_changed": [],
                    "git_diff": "",
                    "outcome": "failed",
                    "duration_sec": 0.0,
                })
                if is_timeout:
                    _emit("[DEPLOY] Replacement container startup timed out; retrying once with double timeout (120s)...", level="WARN")
                    try:
                        retry_env = {**env, "_DEPLOY_STARTUP_TIMEOUT_SECONDS": "120"}
                        raw_dep = await self.services.deploy(deployment, retry_env)
                    except Exception as retry_exc:
                        c_logs2 = str(getattr(retry_exc, "container_logs", "") or c_logs)
                        err_msg = str(retry_exc)
                        _save_timeline({
                            "attempt": heal_attempts,
                            "stage": "deploy",
                            "failure_class": FailureClass.APP_RUNTIME_ERROR.value,
                            "short_root_cause": err_msg[:500],
                            "action": "Replacement container startup timed out after double-timeout retry",
                            "container_logs": c_logs2,
                            "previous_revision_kept": bool(getattr(retry_exc, "previous_revision_kept", prev_kept)),
                            "files_changed": [],
                            "git_diff": "",
                            "outcome": "failed",
                            "duration_sec": 0.0,
                        })
                        failed = self.store.transition(
                            deployment_id,
                            S.FAILED,
                            deployment_result=_merge_deploy({"failure_class": FailureClass.APP_RUNTIME_ERROR.value, "container_logs": c_logs2, "previous_revision_kept": True}),
                            error=err_msg,
                        )
                        await self._cleanup(deployment_id)
                        return failed
                else:
                    # Container exited early or failed non-timeout check -> classify as APP_RUNTIME_ERROR
                    classified_dep = classify_failure("test", str(exc), c_logs)
                    fc_val = FailureClass.APP_RUNTIME_ERROR.value if c_logs or getattr(exc, "exit_code", None) is not None else classified_dep.failure_class.value
                    failed = self.store.transition(
                        deployment_id,
                        S.FAILED,
                        deployment_result=_merge_deploy({"failure_class": fc_val, "container_logs": c_logs, "previous_revision_kept": prev_kept}),
                        error=str(exc),
                    )
                    await self._cleanup(deployment_id)
                    return failed
            deployment_result = _merge_deploy(raw_dep)

            clean_live_result = {
                k: v
                for k, v in deployment_result.items()
                if k not in {"failure_class", "previous_revision_kept", "rolled_back", "rollback_result"}
            }
            if verify_health_fn is not None:
                deployment = self.store.transition(
                    deployment_id, S.HEALTH_CHECKING, deployment_result=deployment_result, url=deployment_result.get("url")
                )
                health = await verify_health_fn(deployment, deployment_result)
                if not health.get("healthy", False):
                    reason = health.get("error") or "Post-deploy health check did not return HTTP 2xx"
                    classified = classify_failure("health_check", reason, reason)
                    prev_image = deployment_result.get("previous_image")
                    if prev_image and hasattr(self.services, "rollback"):
                        try:
                            rb_res = await self.services.rollback(deployment, prev_image, env)
                            deployment_result = _merge_deploy({
                                **deployment_result,
                                "rolled_back": True,
                                "rollback_result": rb_res,
                            })
                        except Exception as rb_exc:
                            logger.warning("Auto-rollback failed for %s: %s", deployment_id, rb_exc)
                    _save_timeline({
                        "attempt": heal_attempts,
                        "stage": "health_check",
                        "failure_class": classified.failure_class.value,
                        "short_root_cause": classified.short_root_cause,
                        "action": "Verify app /api/health route, port binding (0.0.0.0), or Traefik route",
                        "files_changed": [],
                        "git_diff": "",
                        "outcome": "failed",
                        "duration_sec": 0.0,
                    })
                    failed = self.store.transition(
                        deployment_id,
                        S.FAILED,
                        deployment_result=_merge_deploy({**deployment_result, "health_check": health, "failure_class": classified.failure_class.value}),
                        error=classified.short_root_cause,
                    )
                    await self._cleanup(deployment_id)
                    return failed
                live_state = S.LIVE if health.get("use_live_state") else S.RUNNING
                live_payload = {
                    k: v
                    for k, v in _merge_deploy({**clean_live_result, "health_check": health}).items()
                    if k not in {"failure_class", "previous_revision_kept", "rolled_back", "rollback_result"}
                }
                live = self.store.transition(
                    deployment_id,
                    live_state,
                    deployment_result=live_payload,
                    url=deployment_result.get("url"),
                )
                last_tl = timeline[-1] if timeline else {}
                await _retain_memory(
                    live,
                    outcome="success",
                    error_class=str(last_tl.get("failure_class") or ""),
                    error_signature=str(last_tl.get("short_root_cause") or ""),
                    remediation_action=str(last_tl.get("action") or "Initial deploy succeeded"),
                    remediation_worked=bool(timeline),
                    duration_sec=float(last_tl.get("duration_sec") or 0.0),
                    retries=heal_attempts,
                )
                await self._cleanup(deployment_id)
                return live

            running_payload = {
                k: v
                for k, v in clean_live_result.items()
                if k not in {"failure_class", "previous_revision_kept", "rolled_back", "rollback_result"}
            }
            running = self.store.transition(
                deployment_id, S.RUNNING, deployment_result=running_payload, url=deployment_result.get("url")
            )
            last_tl = timeline[-1] if timeline else {}
            await _retain_memory(
                running,
                outcome="success",
                error_class=str(last_tl.get("failure_class") or ""),
                error_signature=str(last_tl.get("short_root_cause") or ""),
                remediation_action=str(last_tl.get("action") or "Initial deploy succeeded"),
                remediation_worked=bool(timeline),
                duration_sec=float(last_tl.get("duration_sec") or 0.0),
                retries=heal_attempts,
            )
            await self._cleanup(deployment_id)
            return running

    async def retry_from_last_good_image(self, deployment_id: str) -> Deployment:
        """Re-run TESTING -> DEPLOYING -> HEALTH_CHECKING using the last built image without rebuilding."""
        lock = _get_deployment_lock(deployment_id)
        async with lock:
            deployment = self.store.get(deployment_id)
            if deployment is None:
                raise KeyError(deployment_id)
            build_res = deployment.build_result or {}
            if not build_res.get("success") or not build_res.get("image"):
                raise InvalidStateTransition("No successful built image available; run full redeploy instead.")
            if deployment.state not in {S.FAILED, S.ERROR, S.TESTING}:
                raise InvalidStateTransition(f"Cannot retry test from state {deployment.state}")
            return await self._build_test_deploy(deployment_id, skip_initial_build=True)

    async def _cleanup(self, deployment_id: str) -> None:
        """Destroy the workspace sandbox; never let a cleanup failure mask the real outcome."""
        deployment = self.store.get(deployment_id)
        if not deployment or not deployment.sandbox_id:
            return
        try:
            await self.services.cleanup(deployment)
        except Exception as exc:
            logger.warning("workspace cleanup failed", extra={"deployment_id": deployment_id, "error": str(exc)})
            return
        self.store.update(deployment_id, sandbox_id=None)

    # -- user actions ---------------------------------------------------------

    def approve(self, deployment_id: str) -> Deployment:
        self._require_state(deployment_id, {S.AWAITING_APPROVAL})
        return self.store.transition(deployment_id, S.CONFIGURATION_READY, remediation_status="approved")

    async def reject(self, deployment_id: str) -> Deployment:
        self._require_state(deployment_id, {S.AWAITING_APPROVAL})
        rejected = self.store.transition(
            deployment_id, S.ERROR, error="Remediation rejected by user", remediation_status="rejected"
        )
        await self._cleanup(deployment_id)
        return rejected

    async def cancel(self, deployment_id: str) -> Deployment:
        self._require_state(deployment_id, set(IN_FLIGHT_STATES) | set(WAITING_STATES))
        try:
            from pipeline_queue import get_pipeline_queue
            get_pipeline_queue().revoke(deployment_id)
        except Exception:
            pass
        cancelled = self.store.transition(deployment_id, S.ERROR, error="Deployment cancelled by user")
        await self._cleanup(deployment_id)
        return cancelled

    def request_remediation_rerun(self, deployment_id: str) -> Deployment:
        self._require_state(deployment_id, {S.AWAITING_APPROVAL})
        return self.store.transition(deployment_id, S.CONFIGURATION_READY, remediation_status=None)

    def secrets_submitted(self, deployment_id: str) -> Deployment:
        """Reconcile stored secrets into analysis and resume the pipeline once missing secrets are satisfied."""
        deployment = self.store.get(deployment_id)
        if not deployment:
            return deployment
        keys = self.secrets.keys(deployment_id)
        analysis = deployment.analysis or {}
        if analysis:
            try:
                from deployment_services import reconcile_analysis_with_secrets
                analysis = reconcile_analysis_with_secrets(analysis, keys, db_mode=deployment.db_mode)
                deployment = self.store.update(deployment_id, analysis=analysis)
            except Exception:
                pass
        if deployment.state == S.AWAITING_SECRETS:
            eff_db_mode = deployment.db_mode or (analysis.get("_db_mode") if isinstance(analysis, dict) else None)
            missing = missing_secret_keys(analysis, keys)
            if eff_db_mode in ("provisioned", "none"):
                missing = [k for k in missing if k not in ("DATABASE_URL", "DB_URL")]
            if eff_db_mode == "external" and "DATABASE_URL" in (keys or []):
                missing = [k for k in missing if k != "DATABASE_URL"]
            if not missing:
                return self.store.transition(deployment_id, S.CONFIGURATION_READY)
        return deployment

    async def stop(self, deployment_id: str) -> Deployment:
        deployment = self._require_state(deployment_id, {S.RUNNING})
        await self.services.stop_app(deployment)
        return self.store.transition(deployment_id, S.STOPPED)

    async def start(self, deployment_id: str) -> Deployment:
        deployment = self._require_state(deployment_id, {S.STOPPED})
        await self.services.start_app(deployment)
        return self.store.transition(deployment_id, S.RUNNING)

    async def prepare_redeploy(self, deployment_id: str) -> Deployment:
        """Reset to REPOSITORIES_UPLOADED; the next ``run`` clones the latest commit."""
        deployment = self._require_state(deployment_id, set(REDEPLOYABLE_STATES))
        # The database outlives a single revision: forgetting its settings would detach the app from its data.
        db_meta = {
            key: value for key, value in (("mode", deployment.db_mode), ("config", deployment.db_config)) if value
        }
        await self._cleanup(deployment_id)
        return self.store.transition(
            deployment_id,
            S.REPOSITORIES_UPLOADED,
            error=None,
            analysis=None,
            primary_component=None,
            build_result=None,
            test_result=None,
            deployment_result={"_db": db_meta} if db_meta else None,
            remediation_status=None,
            sandbox_id=None,
            commit_sha=None,
        )

    async def destroy(self, deployment_id: str, *, strict: bool = False) -> None:
        """Remove an app and everything it owns.

        With ``strict``, anything left behind raises before the records are deleted, so the app
        can still be found and removed later.
        """
        deployment = self.store.get(deployment_id)
        if deployment is None:
            return
        if strict:
            await self.services.cleanup(deployment)
            await self.services.remove_app_strict(deployment)
        else:
            await self._cleanup(deployment_id)
            cleanup_db_fn = getattr(self.services, "cleanup_database", None)
            if cleanup_db_fn is not None:
                try:
                    await cleanup_db_fn(deployment)
                except Exception:
                    pass
            await self.services.remove_app(deployment)
        self.secrets.delete_all(deployment_id)
        delete_jobs = getattr(self.remediation_jobs, "delete_for", None)
        if delete_jobs:
            delete_jobs(deployment_id)
        self.store.delete(deployment_id)

    def _require_state(self, deployment_id: str, allowed: set[DeploymentState]) -> Deployment:
        deployment = self.store.get(deployment_id)
        if deployment is None:
            raise KeyError(deployment_id)
        if deployment.state not in allowed:
            raise InvalidStateTransition(
                f"Deployment is {deployment.state}; this action needs one of {sorted(str(s) for s in allowed)}"
            )
        return deployment
