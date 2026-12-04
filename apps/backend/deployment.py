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
import logging
import posixpath
import re
from dataclasses import dataclass, field
from datetime import timezone, datetime
from enum import StrEnum
from threading import RLock
from typing import Any, Protocol
from uuid import uuid4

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
    S.FAILED: {S.REPOSITORIES_UPLOADED, S.REMEDIATING},
    S.DEPLOYING: {S.HEALTH_CHECKING, S.RUNNING, S.LIVE, S.REMEDIATING, S.FAILED, S.ERROR},
    S.HEALTH_CHECKING: {S.LIVE, S.RUNNING, S.REMEDIATING, S.FAILED, S.ERROR},
    S.LIVE: {S.STOPPED, S.ERROR, S.REPOSITORIES_UPLOADED, S.REMEDIATING},
    S.RUNNING: {S.STOPPED, S.ERROR, S.REPOSITORIES_UPLOADED, S.REMEDIATING},
    S.STOPPED: {S.RUNNING, S.LIVE, S.REPOSITORIES_UPLOADED, S.ERROR},
    S.ERROR: {S.REPOSITORIES_UPLOADED, S.REMEDIATING},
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
        }


def make_slug(repository_name: str, deployment_id: str) -> str:
    base = re.sub(r"[^a-z0-9-]+", "-", (repository_name or "app").lower()).strip("-")[:30].strip("-") or "app"
    return f"{base}-{deployment_id.replace('-', '')[:6]}"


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
            if target == DeploymentState.REPOSITORIES_UPLOADED:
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
            if deployment.state in {S.FAILED, S.ERROR, S.RUNNING, S.LIVE}:
                heal_fn = getattr(self.services, "heal_failure", None)
                if not deployment.sandbox_id:
                    workspace = await self.services.clone(deployment)
                    deployment = self.store.update(
                        deployment_id,
                        sandbox_id=workspace.get("sandbox_id"),
                        commit_sha=workspace.get("commit_sha") or deployment.commit_sha,
                    )
                if heal_fn is not None:
                    failure_msg = deployment.error or "Triggered remediation for failed deployment"
                    deployment = self.store.transition(deployment_id, S.REMEDIATING)
                    healed = await heal_fn(deployment, "manual_remediation", failure_msg)
                    if healed:
                        refreshed = await self.services.scan(deployment)
                        self.store.update(
                            deployment_id,
                            analysis=refreshed,
                            primary_component=select_build_target(refreshed),
                        )
                        self.store.transition(deployment_id, S.CONFIGURATION_READY, remediation_status="applied")
                        return await self._build_test_deploy(deployment_id)
                return self.store.transition(deployment_id, S.FAILED, error=deployment.error or "Remediation could not resolve the failure")
            raise InvalidStateTransition(f"Cannot run remediation from state {deployment.state}")

    async def _clone_and_scan(self, deployment_id: str) -> None:
        deployment = self.store.transition(deployment_id, S.CLONING)
        workspace = await self.services.clone(deployment)
        deployment = self.store.transition(
            deployment_id, S.SCANNING, sandbox_id=workspace.get("sandbox_id"), commit_sha=workspace.get("commit_sha")
        )
        analysis = await self.services.scan(deployment)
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

        if deployment.remediation_status is None:
            if agent_fixable_blocking_issues(analysis):
                _log_step("[PIPELINE] Blocking issues detected; starting AI remediation...")
                remediated = await self._remediate(deployment_id)
                if require_manual_approval:
                    _log_step("[PIPELINE] Remediation ready — awaiting manual approval", level="WARN")
                    return remediated
                # Auto-approve when manual approval is not requested
                self.store.transition(deployment_id, S.CONFIGURATION_READY, remediation_status="approved")
                deployment = self.store.get(deployment_id)
                analysis = await self.services.scan(deployment)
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
            analysis = await self.services.scan(deployment)
            deployment = self.store.update(
                deployment_id,
                analysis=analysis,
                primary_component=select_build_target(analysis),
                remediation_status="applied",
            )

        missing = missing_secret_keys(analysis, self.secrets.keys(deployment_id))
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

    async def _build_test_deploy(self, deployment_id: str) -> Deployment:
        heal_fn = getattr(self.services, "heal_failure", None)
        verify_health_fn = getattr(self.services, "verify_live_health", None)
        max_heal_attempts = 3 if heal_fn is not None else 0
        heal_attempts = 0
        env = self.secrets.get_all(deployment_id)
        _ensure_auto_generated_secrets(
            (self.store.get(deployment_id).analysis or {}) if self.store.get(deployment_id) else {},
            self.secrets,
            deployment_id,
        )
        env = self.secrets.get_all(deployment_id)

        def _record_heal_job(attempt: int, stage: str, reason: str, logs_text: str, status: str) -> None:
            try:
                self.remediation_jobs.save(
                    deployment_id,
                    (self.store.get(deployment_id) or deployment).sandbox_id,
                    status,
                    {
                        "deployment_id": deployment_id,
                        "attempt": attempt,
                        "failed_stage": stage,
                        "failure_reason": reason,
                        "diagnosis": f"Detected failure during {stage}: {reason}",
                        "logs_excerpt": logs_text[-1500:],
                        "result": status,
                    },
                    None if status != "failed" else reason,
                )
            except Exception:
                pass

        while True:
            def _emit(msg: str, level: str = "INFO") -> None:
                try:
                    from deployment_events import event_broker
                    event_broker.record_log(deployment_id, msg, level=level)
                except Exception:
                    pass

            deployment = self.store.transition(deployment_id, S.BUILDING)
            build = await self.services.build(deployment)
            if not build.get("success"):
                reason = build.get("failure_reason") or "Image build failed"
                logs = (build.get("logs") or "")[-3000:]
                if heal_fn is not None and heal_attempts < max_heal_attempts:
                    heal_attempts += 1
                    _emit(f"[PIPELINE] Build failed ({reason}); triggering AI self-healing attempt {heal_attempts}/{max_heal_attempts}...", level="WARN")
                    deployment = self.store.transition(deployment_id, S.REMEDIATING, build_result=build)
                    healed = await heal_fn(deployment, "build", f"{reason}\n\n{logs}".strip())
                    _record_heal_job(heal_attempts, "build", reason, logs, "retrying" if healed else "failed")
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
                        continue
                    failed = self.store.transition(deployment_id, S.FAILED, build_result=build, error=reason)
                    await self._cleanup(deployment_id)
                    return failed
                failed = self.store.transition(deployment_id, S.FAILED, build_result=build, error=reason)
                await self._cleanup(deployment_id)
                return failed

            deployment = self.store.transition(deployment_id, S.TESTING, build_result=build)
            env = self.secrets.get_all(deployment_id)
            test_result = await self.services.test(deployment, env)
            if not test_result.get("passed", False):
                reason = test_result.get("failure_reason") or test_result.get("error") or "Docker test service reported a failed test run"
                logs = (test_result.get("logs") or test_result.get("test_output") or "")[-3000:]
                if heal_fn is not None and heal_attempts < max_heal_attempts:
                    heal_attempts += 1
                    _emit(f"[PIPELINE] Smoke test failed ({reason}); triggering AI self-healing attempt {heal_attempts}/{max_heal_attempts}...", level="WARN")
                    deployment = self.store.transition(deployment_id, S.REMEDIATING, test_result=test_result)
                    healed = await heal_fn(deployment, "test", f"{reason}\n\n{logs}".strip())
                    _record_heal_job(heal_attempts, "test", reason, logs, "retrying" if healed else "failed")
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
                        continue
                    failed = self.store.transition(deployment_id, S.FAILED, test_result=test_result, error=reason)
                    await self._cleanup(deployment_id)
                    return failed
                failed = self.store.transition(deployment_id, S.FAILED, test_result=test_result, error=reason)
                await self._cleanup(deployment_id)
                return failed

            self.store.transition(deployment_id, S.PASSED, test_result=test_result)
            deployment = self.store.transition(deployment_id, S.DEPLOYING)
            deployment_result = await self.services.deploy(deployment, env)

            if verify_health_fn is not None:
                deployment = self.store.transition(
                    deployment_id, S.HEALTH_CHECKING, deployment_result=deployment_result, url=deployment_result.get("url")
                )
                health = await verify_health_fn(deployment, deployment_result)
                if not health.get("healthy", False):
                    reason = health.get("error") or "Post-deploy health check did not return HTTP 2xx"
                    if heal_fn is not None and heal_attempts < max_heal_attempts:
                        heal_attempts += 1
                        deployment = self.store.transition(deployment_id, S.REMEDIATING, error=reason)
                        healed = await heal_fn(deployment, "health_check", reason)
                        _record_heal_job(heal_attempts, "health_check", reason, reason, "retrying" if healed else "failed")
                        if healed:
                            continue
                    failed = self.store.transition(deployment_id, S.FAILED, deployment_result=deployment_result, error=reason)
                    await self._cleanup(deployment_id)
                    return failed
                live_state = S.LIVE if health.get("use_live_state") else S.RUNNING
                live = self.store.transition(
                    deployment_id,
                    live_state,
                    deployment_result={**deployment_result, "health_check": health},
                    url=deployment_result.get("url"),
                )
                await self._cleanup(deployment_id)
                return live

            running = self.store.transition(
                deployment_id, S.RUNNING, deployment_result=deployment_result, url=deployment_result.get("url")
            )
            await self._cleanup(deployment_id)
            return running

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
        cancelled = self.store.transition(deployment_id, S.ERROR, error="Deployment cancelled by user")
        await self._cleanup(deployment_id)
        return cancelled

    def request_remediation_rerun(self, deployment_id: str) -> Deployment:
        self._require_state(deployment_id, {S.AWAITING_APPROVAL})
        return self.store.transition(deployment_id, S.CONFIGURATION_READY, remediation_status=None)

    def secrets_submitted(self, deployment_id: str) -> Deployment:
        """Resume the pipeline once every missing secret has a value."""
        deployment = self.store.get(deployment_id)
        if deployment and deployment.state == S.AWAITING_SECRETS:
            if not missing_secret_keys(deployment.analysis or {}, self.secrets.keys(deployment_id)):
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
        self._require_state(deployment_id, set(REDEPLOYABLE_STATES))
        await self._cleanup(deployment_id)
        return self.store.transition(
            deployment_id,
            S.REPOSITORIES_UPLOADED,
            analysis=None,
            primary_component=None,
            build_result=None,
            test_result=None,
            remediation_status=None,
            sandbox_id=None,
            commit_sha=None,
        )

    async def destroy(self, deployment_id: str) -> None:
        deployment = self.store.get(deployment_id)
        if deployment is None:
            return
        await self._cleanup(deployment_id)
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
