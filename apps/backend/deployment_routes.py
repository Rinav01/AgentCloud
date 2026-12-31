from __future__ import annotations

import asyncio
from dataclasses import asdict, is_dataclass
from datetime import datetime, timezone
from enum import Enum
import hashlib
import json
import logging
import os
import sys
from typing import Any, Optional
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Query, Request, status
from fastapi.responses import PlainTextResponse, StreamingResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.exc import SQLAlchemyError

from config import settings
from dependencies import (
    get_database,
    get_deployment_store,
    get_docker_tester,
    get_durable_deployment_store,
    get_orchestrator,
    get_remediation_store,
    get_secret_store,
    get_session_store,
)
from deployment_store_sql import PostgresDeploymentStore
from deployment import (
    IN_FLIGHT_STATES,
    Deployment,
    DeploymentOrchestrator,
    DeploymentState,
    InvalidStateTransition,
    make_slug,
    missing_secret_keys,
    set_deployment_db_meta,
)
from docker_tester_client import DockerTesterClient, DockerTesterError
import repo_access
from github_auth import GitHubError, format_repository, get_installation_repository, get_installation_token, open_pull_request
from pipeline_queue import PipelineQueue, get_pipeline_queue
from rate_limit import rate_limited, rate_limited_ip
from session_auth import get_current_session, get_linked_installation_ids, get_owned_deployment, get_stream_session, require_admin
from stores import SecretsUnavailableError, SessionRecord

from adapters.contracts import (
    AnalyzerAdapter,
    DeployerAdapter,
    DeploymentHandle,
    IssueSeverity,
    NormalizedIssue,
    SandboxHandle,
    ValidatedScanReport,
)
from adapters.mock_adapters import MockAgentAdapter, MockSandboxAdapter, MockTesterAdapter
from adapters.service_adapters import RealAnalyzerAdapter, RealDockerTesterAdapter, RealAgentAdapter
from deployment_events import event_broker
from deployment_state import ALLOWED_TRANSITIONS, DeploymentState as DurableDeploymentState, DurableDeploymentStore
from orchestrator import PipelineOrchestrator, OrchestratorConfig

try:
    from apps.backend.services.preview_preflight import check_deployment_preview_preflight
except ImportError:
    from services.preview_preflight import check_deployment_preview_preflight

logger = logging.getLogger("agentcloud.backend.deployment_routes")

from approval_policy import REFUSALS, block_reason, is_approvable  # noqa: E402

router = APIRouter(prefix="/deployments", tags=["deployments"])

# Shared durable deployment store (PostgreSQL at runtime, isolated in-memory under pytest)
class _DurableStoreProxy:
    def __getattr__(self, name: str):
        return getattr(get_durable_deployment_store(), name)


deployment_store = _DurableStoreProxy()


class DeploymentRequest(BaseModel):
    repository_id: int


class SecretsRequest(BaseModel):
    values: dict[str, str] = Field(default_factory=dict, repr=False)


class ConnectionTestRequest(BaseModel):
    key: str = "DATABASE_URL"
    value: str = Field(..., min_length=1, repr=False)


def summarize(d: Deployment) -> dict[str, Any]:
    repo = d.repository if isinstance(d.repository, dict) else {}
    return {
        "id": d.id,
        "repository": {"full_name": repo.get("full_name"), "id": repo.get("id")},
        "slug": d.slug,
        "state": d.state,
        "url": d.url,
        "error": d.error,
        "created_at": d.created_at,
        "updated_at": d.updated_at,
    }


class OrchestrationRequest(BaseModel):
    repository: dict[str, Any]
    access_token: str
    target_revision: Optional[str] = None
    require_manual_approval: bool = False
    architecture: Optional[str] = None
    backend_dir: Optional[str] = None
    frontend_dir: Optional[str] = None
    frontend_repository: Optional[dict[str, Any]] = None
    frontend_revision: Optional[str] = None
    db_mode: Optional[str] = None

    @field_validator("backend_dir", "frontend_dir")
    @classmethod
    def _validate_subdir(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            return None
        if (
            len(cleaned) > 200
            or cleaned.startswith("/")
            or "\\" in cleaned
            or ".." in cleaned.split("/")
            or any(ord(ch) < 32 or ord(ch) == 127 for ch in cleaned)
        ):
            raise ValueError("Directory path must be a safe relative path within the repository")
        return cleaned


class DatabaseChoiceRequest(BaseModel):
    mode: str = Field(..., pattern=r"^(provisioned|external|none)$")
    database_url: Optional[str] = Field(default=None, repr=False)


class ApprovalRequest(BaseModel):
    approver: str = Field(..., description="User or system entity approving deployment")
    artifact_hash: Optional[str] = Field(default=None, description="Cryptographic SHA-256 hash of approved workspace")
    repairs_fingerprint: Optional[str] = Field(
        default=None,
        description="Fingerprint of the repairs the user reviewed (from GET /remediate/{id}/changes)",
    )


def _warn_unbound_approval(kind: str, deployment_id: str) -> None:
    """An approval arrived without proof of what was reviewed.

    Warn-only by default (logged so we can see which clients still do this);
    refused when APPROVAL_PROOF_ENFORCED is on.
    """
    proof = "repairs fingerprint" if kind == "repairs" else "build digest"
    if settings.APPROVAL_PROOF_ENFORCED:
        logger.warning("approval.refused kind=%s deployment=%s: no %s", kind, deployment_id, proof)
        raise HTTPException(
            status_code=409,
            detail="This approval isn't tied to what you reviewed. Reload the page, review again and approve.",
        )
    logger.warning(
        "approval.unbound kind=%s deployment=%s: approved without a %s; accepted for now, "
        "will be refused once APPROVAL_PROOF_ENFORCED is on",
        kind,
        deployment_id,
        proof,
    )


def _verify_repairs_fingerprint(deployment: Deployment, body: Optional["ApprovalRequest"], jobs) -> None:
    """Refuse the approval if the repairs changed after the user reviewed them."""
    import hmac as _hmac
    from remediation_routes import current_changes_payload

    supplied = body.repairs_fingerprint if body is not None else None
    if not supplied:
        _warn_unbound_approval("repairs", deployment.id)
        return
    current = current_changes_payload(deployment, jobs).get("fingerprint") or ""
    if not _hmac.compare_digest(supplied, current):
        raise HTTPException(
            status_code=409,
            detail="The repairs changed after you reviewed them. Review the latest changes and approve again.",
        )


class DeploymentStatusResponse(BaseModel):
    id: str
    state: str
    version: int = 1
    initial_commit_sha: Optional[str] = None
    approved_artifact_hash: Optional[str] = None
    sandbox_id: Optional[str] = None
    error: Optional[str] = None
    remediation_attempts_count: int = 0
    events: list[dict[str, Any]] = []
    warnings: list[dict[str, str]] = []


_DEMO_REPO_SPECS: dict[str, dict[str, Any]] = {
    "noteflow-api": {
        "framework": "Express",
        "language": "TypeScript (Node.js)",
        "port": 4000,
        "entry_point": "src/server.ts",
        "build_command": "npm run build",
        "start_command": "node dist/server.js",
        "database": {
            "detected": True,
            "engine": "postgresql",
            "engine_display": "PostgreSQL",
            "orm": "prisma",
            "orm_display": "Prisma ORM",
        },
        "env_vars": ["DATABASE_URL", "JWT_SECRET", "PORT"],
        "dependencies": ["express", "prisma", "@prisma/client", "zod", "cors"],
    },
    "tasktrack": {
        "framework": "React + FastAPI",
        "language": "Python / TypeScript",
        "port": 8000,
        "entry_point": "backend/main.py",
        "build_command": "pip install -r requirements.txt && npm run build",
        "start_command": "uvicorn backend.main:app --host 0.0.0.0 --port 8000",
        "database": {
            "detected": True,
            "engine": "postgresql",
            "engine_display": "PostgreSQL",
            "orm": "sqlalchemy",
            "orm_display": "SQLAlchemy",
        },
        "env_vars": ["DATABASE_URL", "SECRET_KEY", "PORT"],
        "dependencies": ["fastapi", "uvicorn", "sqlalchemy", "react", "vite"],
    },
    "shopfront": {
        "framework": "Next.js",
        "language": "TypeScript",
        "port": 3000,
        "entry_point": "app/page.tsx",
        "build_command": "npm run build",
        "start_command": "npm run start",
        "database": {
            "detected": True,
            "engine": "postgresql",
            "engine_display": "PostgreSQL",
            "orm": "drizzle",
            "orm_display": "Drizzle ORM",
        },
        "env_vars": ["STRIPE_SECRET_KEY", "DATABASE_URL", "NEXT_PUBLIC_APP_URL"],
        "dependencies": ["next", "react", "stripe", "tailwindcss"],
    },
}

_active_background_runs: set[str] = set()


def _is_demo_repo(repo: dict[str, Any] | None) -> bool:
    if not isinstance(repo, dict):
        return False
    full_name = str(repo.get("full_name") or "").strip().lower()
    clone_url = str(repo.get("clone_url") or "").strip().lower()
    return (
        full_name.startswith("acme/")
        or full_name.startswith("agentcloud/demo-")
        or "github.com/acme/" in clone_url
        or "github.com/agentcloud/demo-" in clone_url
    )


def _build_demo_scan_report(repo: dict[str, Any], target_revision: Optional[str]) -> ValidatedScanReport:
    full_name = str(repo.get("full_name") or repo.get("name") or "demo-app")
    repo_name = str(repo.get("name") or full_name.split("/")[-1])
    spec = _DEMO_REPO_SPECS.get(
        repo_name.lower(),
        {
            "framework": "Express",
            "language": "TypeScript (Node.js)",
            "port": 3000,
            "entry_point": "src/index.ts",
            "build_command": "npm run build",
            "start_command": "npm start",
            "database": {"detected": False},
            "env_vars": ["PORT"],
            "dependencies": ["express", "typescript"],
        },
    )
    port = int(spec["port"])
    issues = [
        NormalizedIssue(
            id="HEALTHCHECK_RECOMMENDED",
            severity=IssueSeverity.WARNING,
            deployment_blocking=False,
            component="runtime",
            message=f"Verify HTTP /health readiness probe on port {port} for {repo_name}",
            remediable_by_agent=True,
            target_path=str(spec["entry_point"]),
            actions=[
                f"Expose runtime port {port} in container manifest",
                "Serve HTTP 200 OK on /health readiness probe",
            ],
        )
    ]
    raw_analysis = {
        "components": [
            {
                "name": repo_name,
                "framework": spec["framework"],
                "language": spec["language"],
                "confidence": 0.96,
                "root": "./",
                "entry_point": spec["entry_point"],
                "port": port,
                "build_command": spec["build_command"],
                "start_command": spec["start_command"],
                "dockerfile_present": True,
                "evidence": [
                    {"signal": "dependency", "value": dep, "source": "package.json"}
                    for dep in spec["dependencies"]
                ],
            }
        ],
        "database": dict(spec["database"]),
        "environment": {
            "required_variables": list(spec["env_vars"]),
            "missing_variables": [],
            "missing_secrets": [],
        },
    }
    return ValidatedScanReport(
        repository_name=full_name,
        commit_sha=target_revision or "main",
        deployment_ready=True,
        blocking_count=0,
        warning_count=len(issues),
        issues=issues,
        raw_analysis=raw_analysis,
    )


class _DemoAnalyzerAdapter(AnalyzerAdapter):
    def __init__(self, target_revision: Optional[str]) -> None:
        self.target_revision = target_revision

    async def scan_repository(
        self,
        repository_info: dict[str, Any],
        target_revision: Optional[str] = None,
        timeout_seconds: int = 120,
    ) -> ValidatedScanReport:
        return _build_demo_scan_report(repository_info, target_revision or self.target_revision)


class _DemoDeployerAdapter(DeployerAdapter):
    def __init__(self, deployment_id: str, repo_name: str, port: int = 3000) -> None:
        self.deployment_id = deployment_id
        self.repo_name = repo_name
        self.port = port

    async def deploy_artifact(
        self,
        sandbox: SandboxHandle,
        artifact_hash: str,
        analysis: ValidatedScanReport,
        timeout_seconds: int = 120,
    ) -> DeploymentHandle:
        slug = make_slug(self.repo_name, self.deployment_id)
        return DeploymentHandle(
            deployment_id=self.deployment_id,
            artifact_hash=artifact_hash,
            container_id=f"demo-{self.deployment_id[:8]}",
            url=settings.get_app_url(slug),
            health_status="HEALTHY",
            metadata={"port": self.port, "mode": "demo"},
        )

    async def verify_health(
        self,
        deployment_handle: DeploymentHandle,
        timeout_seconds: int = 60,
    ) -> bool:
        return True


def _build_durable_deployment_handle(record) -> DeploymentHandle:
    repo = record.repository if isinstance(record.repository, dict) else {}
    repo_name = repo.get("name") or repo.get("full_name") or "app"
    slug = make_slug(str(repo_name), record.id)
    prefix = "demo" if _is_demo_repo(repo) else "ctr"
    return DeploymentHandle(
        deployment_id=record.id,
        artifact_hash=getattr(record, "approved_artifact_hash", None) or hashlib.sha256(record.id.encode()).hexdigest(),
        container_id=f"{prefix}-{record.id[:8]}",
        url=getattr(record, "url", None) or settings.get_app_url(slug),
        health_status="HEALTHY",
    )


def _build_scan_report_from_analysis(res: Deployment) -> dict[str, Any]:
    analysis = res.analysis or {}
    readiness = analysis.get("readiness") or {}
    raw_issues = readiness.get("issues") or []
    normalized = []
    for i in raw_issues:
        resolution = i.get("resolution") or {}
        normalized.append({
            "id": i.get("id", "ISSUE"),
            "severity": i.get("severity", "warning"),
            "deployment_blocking": bool(i.get("deployment_blocking", False)),
            "component": i.get("component", "general"),
            "message": i.get("message", ""),
            "remediable_by_agent": bool(resolution.get("agent_allowed", False)),
            "target_path": resolution.get("target_path"),
            "actions": resolution.get("actions") or [],
        })
    repo = res.repository or {}
    return {
        "repository_name": analysis.get("repository_name") or repo.get("full_name") or repo.get("name") or "repo",
        "commit_sha": res.commit_sha or "HEAD",
        "deployment_ready": bool(readiness.get("deployment_ready", len([x for x in normalized if x["deployment_blocking"]]) == 0)),
        "blocking_count": int(readiness.get("blocking_count", len([x for x in normalized if x["deployment_blocking"]]))),
        "warning_count": int(readiness.get("warning_count", len([x for x in normalized if not x["deployment_blocking"]]))),
        "issues": normalized,
        "raw_analysis": analysis,
        "scanned_at": datetime.now(timezone.utc).isoformat(),
    }


def _sync_deployment_to_durable(durable_store: Any, res: Deployment, *, error: Optional[str] = None) -> None:
    if not hasattr(durable_store, "update_fields") or res is None:
        return
    state_str = res.state.value if isinstance(res.state, Enum) else str(res.state)
    updates: dict[str, Any] = {
        "state": state_str,
        "sandbox_id": res.sandbox_id,
    }
    if error:
        updates["error"] = error
    elif res.error:
        updates["error"] = res.error
    elif state_str == "RUNNING":
        updates["error"] = None
    if res.analysis:
        updates["scan_report"] = _build_scan_report_from_analysis(res)
    if res.test_result:
        tr = dict(res.test_result)
        passed = bool(tr.get("passed", False))
        updates["last_test_result"] = {
            "passed": passed,
            "exit_code": tr.get("exit_code", 0 if passed else 1),
            "stdout": tr.get("logs") or tr.get("stdout") or "",
            "stderr": tr.get("failure_reason") or tr.get("stderr") or "",
            "port": tr.get("port"),
            "duration_ms": int(float(tr.get("duration", 0) or 0) * 1000),
            **tr,
        }
    if res.url or res.deployment_result:
        dep_res = res.deployment_result or {}
        handle = _build_durable_deployment_handle(res)
        if dep_res.get("container_id"):
            handle.container_id = dep_res["container_id"]
        if res.url:
            handle.url = res.url
        updates["deployment_handle"] = handle
    durable_store.update_fields(res.id, **updates)


class _OrchestratorEventBridgeStore:
    """Wraps PostgresDeploymentStore to forward state transitions and updates to event_broker and deployment_store."""

    def __init__(self, inner_store: Any, durable_store: Any, broker: Any) -> None:
        self._inner = inner_store
        self._durable = durable_store
        self._broker = broker

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    def update(self, deployment_id: str, **data: Any) -> Any:
        res = self._inner.update(deployment_id, **data)
        try:
            _sync_deployment_to_durable(self._durable, res)
        except Exception as exc:
            logger.warning("Failed syncing durable store on update (deployment_id=%s): %s", deployment_id, exc)
        return res

    def transition(self, deployment_id: str, target: Any, *, error: Optional[str] = None, **data: Any) -> Any:
        res = self._inner.transition(deployment_id, target, error=error, **data)
        target_str = target.value if isinstance(target, Enum) else str(target)
        try:
            _sync_deployment_to_durable(self._durable, res, error=error)
        except Exception as exc:
            logger.warning("Failed updating durable store fields (deployment_id=%s, target=%s): %s", deployment_id, target_str, exc)
        try:
            self._broker.record_log(
                deployment_id,
                f"[PIPELINE] State -> {target_str}" + (f" ({error})" if error else ""),
                level="ERROR" if target_str in {"FAILED", "ERROR"} else "INFO",
            )
            loop = asyncio.get_running_loop()
            loop.create_task(self._broker.publish(
                deployment_id,
                "STATE_CHANGED",
                {"state": target_str, "error": error},
            ))
        except Exception as exc:
            logger.warning("Failed publishing STATE_CHANGED to event_broker (deployment_id=%s): %s", deployment_id, exc)
        return res


async def _run_pipeline_background(deployment_id: str, access_token: str, require_manual_approval: bool) -> None:
    if deployment_id in _active_background_runs:
        return
    _active_background_runs.add(deployment_id)
    try:
        record = deployment_store.get(deployment_id)
        if not record:
            return

        if not require_manual_approval and hasattr(deployment_store, "update_fields"):
            deployment_store.update_fields(deployment_id, requires_manual_approval=False)

        if _is_demo_repo(record.repository):
            from env_validation import is_test_mode

            if not is_test_mode():
                from demo_runtime import run_real_demo_pipeline
                from dependencies import get_remediation_store, get_secret_store

                await run_real_demo_pipeline(
                    deployment_id,
                    deployment_store=deployment_store,
                    sql_store=get_deployment_store(),
                    secret_store=get_secret_store(),
                    remediation_jobs=get_remediation_store(),
                    event_broker=event_broker,
                )
                return

            repo_name = str(record.repository.get("name") or record.repository.get("full_name") or "demo-app")
            spec = _DEMO_REPO_SPECS.get(repo_name.lower(), {})
            demo_port = int(spec.get("port", 3000))
            analyzer: AnalyzerAdapter = _DemoAnalyzerAdapter(record.initial_commit_sha)
            sandbox = MockSandboxAdapter()
            tester = MockTesterAdapter(will_pass=True)
            agent = MockAgentAdapter(will_fix=True)
            deployer: DeployerAdapter = _DemoDeployerAdapter(deployment_id, repo_name, port=demo_port)

            orchestrator = PipelineOrchestrator(
                store=deployment_store,
                analyzer=analyzer,
                sandbox=sandbox,
                tester=tester,
                agent=agent,
                deployer=deployer,
                config=OrchestratorConfig(require_manual_approval=require_manual_approval),
            )

            await event_broker.publish(deployment_id, "STATE_CHANGED", {"state": DurableDeploymentState.SCANNING})
            result = await orchestrator.execute(deployment_id)
            await event_broker.publish(
                deployment_id,
                "COMPLETED",
                {
                    "state": result.state,
                    "artifact_hash": result.approved_artifact_hash,
                    "error": result.error,
                },
            )
        else:
            import inspect
            import dependencies
            from deployment_services import register_transient_clone_token

            register_transient_clone_token(deployment_id, access_token)
            event_broker.record_log(
                deployment_id,
                f"[PIPELINE] Execution started for {record.repository.get('full_name') or deployment_id}",
            )
            orch = dependencies.build_orchestrator()
            orch.store = _OrchestratorEventBridgeStore(orch.store, deployment_store, event_broker)
            sig = inspect.signature(orch.run)
            if "require_manual_approval" in sig.parameters:
                dep = await orch.run(deployment_id, require_manual_approval=require_manual_approval)
            else:
                dep = await orch.run(deployment_id)
            state_val = dep.state.value if isinstance(dep.state, Enum) else str(dep.state)
            await event_broker.publish(
                deployment_id,
                "COMPLETED",
                {
                    "state": state_val,
                    "url": dep.url,
                    "error": dep.error,
                },
            )
    except Exception as exc:
        logger.error("Pipeline background execution failed for %s: %s", deployment_id, exc)
        event_broker.record_log(deployment_id, f"[ERROR] Pipeline exception: {exc}", level="ERROR")
        await event_broker.publish(
            deployment_id,
            "ERROR",
            {"state": DurableDeploymentState.ERROR, "error": str(exc)},
        )
    finally:
        _active_background_runs.discard(deployment_id)


def serialize_obj(obj: Any) -> Any:
    if obj is None:
        return None
    if isinstance(obj, datetime):
        return obj.isoformat()
    if isinstance(obj, Enum):
        return obj.value
    if is_dataclass(obj):
        d = asdict(obj)
        return serialize_obj(d)
    if isinstance(obj, dict):
        return {k: serialize_obj(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [serialize_obj(x) for x in obj]
    return obj


def _require_owned_durable(record, session: SessionRecord):
    from session_auth import owns_deployment

    if not record or not owns_deployment(session, record):
        raise HTTPException(status_code=404, detail="Deployment not found")
    return record


def _seed_repo_secrets(
    sql_store: Any,
    secret_store: Any,
    owner_key: str,
    full_name: str,
    target_deployment_id: str,
    durable_record: Any = None,
) -> list[str]:
    """Inherit saved secrets from the owner's most recent prior deployment for the same repo."""
    if not full_name or not owner_key or not sql_store or not secret_store:
        return []
    target_slug = full_name.strip().lower()
    try:
        candidates = list(sql_store.list_for_owner(owner_key) or [])
    except Exception:
        return []

    def _sort_key(d: Any) -> str:
        val = getattr(d, "updated_at", None) or getattr(d, "created_at", None)
        return val.isoformat() if hasattr(val, "isoformat") else str(val or "")

    candidates.sort(key=_sort_key, reverse=True)
    for prev in candidates:
        prev_id = getattr(prev, "id", None)
        if not prev_id or prev_id == target_deployment_id:
            continue
        prev_repo = getattr(prev, "repository", None) or {}
        prev_slug = str(prev_repo.get("full_name") or prev_repo.get("name") or "").strip().lower()
        if prev_slug != target_slug:
            continue
        try:
            prev_values = secret_store.get_all(prev_id)
        except Exception:
            continue
        if prev_values:
            try:
                copied = secret_store.set_many(target_deployment_id, prev_values)
                if durable_record is not None:
                    if not hasattr(durable_record, "secrets") or not isinstance(durable_record.secrets, dict):
                        durable_record.secrets = {}
                    durable_record.secrets.update(prev_values)
                return copied
            except Exception:
                return []
    return []


def _normalize_github_repo_dict(raw_repo: dict[str, Any]) -> tuple[dict[str, Any], Optional[str]]:
    """Normalize pasted GitHub URLs (HTTPS, trailing slash, /tree/<branch>, SSH) into canonical owner/repo."""
    import re as _re
    from urllib.parse import urlparse

    repo = dict(raw_repo or {})
    extracted_branch: Optional[str] = None
    raw_ref = str(repo.get("full_name") or repo.get("clone_url") or repo.get("name") or "").strip()

    if raw_ref and not _is_demo_repo(repo):
        candidate = raw_ref
        # Handle SSH URL: git@github.com:owner/repo.git
        ssh_match = _re.match(r"^git@github\.com:([^/\s]+/[^/\s#?]+?)(?:\.git)?/?$", candidate, _re.IGNORECASE)
        if ssh_match:
            candidate = ssh_match.group(1)
        else:
            if candidate.startswith(("http://", "https://")):
                parsed = urlparse(candidate)
                if (parsed.hostname or "").lower() in {"github.com", "www.github.com"}:
                    candidate = parsed.path.lstrip("/")
            elif candidate.lower().startswith(("github.com/", "www.github.com/")):
                candidate = candidate.split("/", 1)[1]
            # Strip query/fragment if raw string wasn't a full URL
            candidate = candidate.split("?", 1)[0].split("#", 1)[0].strip("/")

            # Handle /owner/repo/tree/<branch> or /owner/repo/blob/<branch>/...
            tree_match = _re.match(r"^([^/]+/[^/]+)/(?:tree|blob)/([^/]+)(?:/.*)?$", candidate)
            if tree_match:
                candidate = tree_match.group(1)
                extracted_branch = tree_match.group(2)

        if candidate.endswith(".git"):
            candidate = candidate[:-4]
        candidate = candidate.strip("/")

        if "/" in candidate:
            owner, name = candidate.split("/", 1)
            owner = owner.strip()
            name = name.split("/", 1)[0].strip()
            if owner and name:
                repo["full_name"] = f"{owner}/{name}"
                repo["name"] = name
                repo["clone_url"] = f"https://github.com/{owner}/{name}.git"

    full_name = repo.get("full_name") or repo.get("name") or "repo"
    if not repo.get("clone_url"):
        repo["clone_url"] = f"https://github.com/{full_name}.git"
    if not repo.get("name"):
        repo["name"] = full_name.split("/")[-1] if "/" in full_name else full_name
    return repo, extracted_branch


def _candidate_installations(session: SessionRecord, requested: Any, store: Any) -> list[int]:
    """GitHub installations this deployment may use, the session's own first."""
    linked = get_linked_installation_ids(session, db=getattr(store, "db", None))
    if requested is not None and str(requested).strip() != "":
        try:
            requested_id = int(requested)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Invalid installation_id")
        if requested_id <= 0 or requested_id not in linked:
            raise HTTPException(status_code=403, detail="GitHub installation is not linked to your account")
        return [requested_id]
    own = int(getattr(session, "installation_id", None) or 0)
    return sorted(linked, key=lambda inst: (inst != own, inst))


async def _verify_repositories(session: SessionRecord, repo: dict[str, Any], installations: list[int], db: Any) -> int:
    """Pick the installation that may clone ``repo`` (and its frontend repository) for this person.

    The deployment keeps using that installation's token on every redeploy, so both repositories are
    checked even when the caller sent a token, and GitHub's own details replace the submitted ones.
    """
    frontend = repo.get("frontend_repository")
    targets = [repo] + ([frontend] if isinstance(frontend, dict) else [])
    unanswered = False
    for installation_id in installations:
        try:
            found = [await repo_access.resolve_repository(session, installation_id, t, db) for t in targets]
        except repo_access.RepositoryNotAccessible:
            continue
        except GitHubError as exc:
            logger.warning("Repository check unavailable for installation %s: %s", installation_id, exc)
            unanswered = True
            continue
        for target, verified in zip(targets, found):
            # The clone uses default_branch as its ref, so only a branch the caller chose may go there.
            target.update({k: verified[k] for k in ("name", "full_name", "clone_url", "html_url", "private")})
            if target.get("id") is not None:  # an id also groups deployments into one project, so don't add one
                target["id"] = verified["id"]
        return installation_id
    if unanswered:
        raise HTTPException(status_code=502, detail="Couldn't check this repository with GitHub. Please try again.")
    raise HTTPException(
        status_code=403,
        detail="This repository isn't available through your GitHub connection",
    )


def _enforce_deployment_limits(store: Any, owner_key: str) -> None:
    """Apply the per-user app and concurrent-pipeline limits to every way of creating a deployment."""
    if not settings.rate_limiting_active:
        return
    mine = store.list_for_owner(owner_key)
    if sum(1 for d in mine if d.state in IN_FLIGHT_STATES) >= settings.MAX_ACTIVE_PIPELINES_PER_USER:
        raise HTTPException(status_code=429, detail="Too many deployments in progress; wait for one to finish")
    if len(mine) >= settings.MAX_APPS_PER_USER:
        raise HTTPException(status_code=429, detail="Deployment limit reached; delete an existing deployment first")


@router.post(
    "/orchestrate",
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(rate_limited("deployments", lambda: settings.RATE_LIMIT_DEPLOYMENTS_PER_HOUR))],
)
async def start_orchestration(
    request: OrchestrationRequest,
    background_tasks: BackgroundTasks,
    session: SessionRecord = Depends(get_current_session),
    sql_store: PostgresDeploymentStore = Depends(get_deployment_store),
    secrets=Depends(get_secret_store),
) -> dict[str, Any]:
    active_sql_store = sql_store or get_deployment_store()
    _enforce_deployment_limits(active_sql_store, session.owner_key)

    repo, extracted_branch = _normalize_github_repo_dict(request.repository)
    full_name = repo.get("full_name") or repo.get("name") or "repo"
    effective_revision = request.target_revision or extracted_branch
    if request.architecture:
        repo["architecture"] = request.architecture
    if request.backend_dir:
        repo["backend_dir"] = request.backend_dir
    if request.frontend_dir:
        repo["frontend_dir"] = request.frontend_dir
    if request.frontend_repository:
        fe_repo, fe_extracted_branch = _normalize_github_repo_dict(request.frontend_repository)
        if request.frontend_revision or fe_extracted_branch:
            fe_repo["branch"] = request.frontend_revision or fe_extracted_branch
        repo["frontend_repository"] = fe_repo

    # A token in the repository record would be stored with the deployment; only access_token is used.
    for item in (repo, repo.get("frontend_repository")):
        if isinstance(item, dict):
            item.pop("_access_token", None)

    inst_id: Optional[int] = None
    access_token = request.access_token
    if not _is_demo_repo(repo):
        candidates = _candidate_installations(session, repo.get("installation_id"), active_sql_store)
        if candidates:
            inst_id = await _verify_repositories(session, repo, candidates, getattr(active_sql_store, "db", None))
        full_name = repo.get("full_name") or full_name
        if inst_id is not None and (not access_token or access_token == "dummy-token"):
            try:
                access_token = (await get_installation_token(inst_id))["token"]
            except Exception as e:
                logger.warning("Could not mint installation token: %s", e)

    # Never pass placeholder "dummy-token" as a real GitHub Basic Auth header on public repos
    if access_token == "dummy-token":
        access_token = ""

    effective_manual_approval = False if _is_demo_repo(repo) else request.require_manual_approval

    sql_dep = active_sql_store.create(
        repository=repo,
        owner_key=session.owner_key,
        installation_id=int(inst_id) if inst_id else None,
    )
    init_analysis = {"_db_mode": request.db_mode} if request.db_mode in ("provisioned", "external", "none") else None
    update_kwargs: dict[str, Any] = {"commit_sha": effective_revision or "HEAD"}
    if init_analysis is not None:
        update_kwargs["analysis"] = init_analysis
    active_sql_store.update(sql_dep.id, **update_kwargs)

    existing_durable = deployment_store.get(sql_dep.id)
    if existing_durable is not None:
        initial_state = DurableDeploymentState.QUEUED.value if _is_demo_repo(repo) else sql_dep.state.value
        record = deployment_store.update_fields(
            sql_dep.id,
            initial_commit_sha=request.target_revision,
            requires_manual_approval=effective_manual_approval,
            state=initial_state,
        ) or existing_durable
    else:
        record = deployment_store.create(
            repository=repo,
            initial_commit_sha=request.target_revision,
            owner_key=session.owner_key,
            deployment_id=sql_dep.id,
        )
        record.requires_manual_approval = effective_manual_approval
        if hasattr(deployment_store, "update_fields"):
            deployment_store.update_fields(record.id, requires_manual_approval=effective_manual_approval)

    _seed_repo_secrets(
        active_sql_store,
        secrets or get_secret_store(),
        session.owner_key,
        full_name,
        sql_dep.id,
        record,
    )

    if settings.USE_CELERY and not _is_demo_repo(repo):
        if access_token and access_token not in {"dummy-token", "dummy"}:
            try:
                import redis
                r = redis.Redis.from_url(settings.REDIS_URL, socket_connect_timeout=1)
                r.setex(f"agentcloud:clone_token:{record.id}", 600, access_token)
            except Exception:
                pass
        from tasks import run_deployment_pipeline
        async_res = run_deployment_pipeline.delay(
            record.id,
            repo,
            None,
            request.target_revision,
            effective_manual_approval,
        )
        try:
            from pipeline_queue import get_pipeline_queue
            get_pipeline_queue()._record_task_id(record.id, getattr(async_res, "id", None))
        except Exception:
            pass
    else:
        background_tasks.add_task(
            _run_pipeline_background,
            record.id,
            access_token,
            effective_manual_approval,
        )

    state_str = record.state.value if isinstance(record.state, Enum) else str(record.state)
    return {
        "deployment_id": record.id,
        "state": state_str,
        "version": record.version,
        "stream_url": f"/deployments/{record.id}/stream",
    }


def _conflict(exc: InvalidStateTransition) -> HTTPException:
    return HTTPException(status_code=409, detail=str(exc))


@router.post("", status_code=202, dependencies=[Depends(rate_limited("deployments", lambda: settings.RATE_LIMIT_DEPLOYMENTS_PER_HOUR))])
async def create_deployment(
    request: DeploymentRequest,
    session: SessionRecord = Depends(get_current_session),
    store=Depends(get_deployment_store),
    queue: PipelineQueue = Depends(get_pipeline_queue),
):
    _enforce_deployment_limits(store, session.owner_key)

    try:
        repository = await get_installation_repository(session.installation_id, request.repository_id)
        if repository and not await repo_access.can_read(
            session, session.installation_id, repository, getattr(store, "db", None)
        ):
            repository = None
    except GitHubError:
        logger.exception("repository lookup failed")
        raise HTTPException(status_code=502, detail="Unable to reach GitHub")
    if not repository:
        raise HTTPException(status_code=404, detail="Repository not found in this installation")

    deployment = store.create(format_repository(repository), owner_key=session.owner_key, installation_id=session.installation_id)
    queue.enqueue_run(deployment.id)
    return deployment.to_dict()


_LIVE_OVERRIDE_BLOCKED_STATES: frozenset[str] = frozenset({
    "QUEUED",
    "REPOSITORIES_UPLOADED",
    "CLONING",
    "SCANNING",
    "SCAN_COMPLETED",
    "INSTALLING",
    "CONFIGURATION_READY",
    "SANDBOX_PROVISIONING",
    "BUILDING",
    "TESTING",
    "PASSED",
    "REMEDIATION_REQUIRED",
    "REMEDIATING",
    "RE_TESTING",
    "AWAITING_SECRETS",
    "AWAITING_APPROVAL",
    "DEPLOYING",
    "HEALTH_CHECKING",
    "CANCELLING",
    "CANCELLED",
    "STOPPED",
    "FAILED",
    "ERROR",
    "BLOCKED",
})


def _should_promote_live_state(state_str: str) -> bool:
    """Never overwrite an active, waiting, failed, or stopped pipeline state with an old running container."""
    return str(state_str or "").upper() not in _LIVE_OVERRIDE_BLOCKED_STATES


def _ts_epoch(value: Any) -> float:
    """Convert naive/aware datetime or ISO string to comparable UTC epoch seconds."""
    if value is None:
        return 0.0
    if isinstance(value, str):
        try:
            from datetime import datetime, timezone
            dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.timestamp()
        except Exception:
            return 0.0
    if hasattr(value, "timestamp"):
        try:
            from datetime import timezone
            if getattr(value, "tzinfo", None) is None:
                return value.replace(tzinfo=timezone.utc).timestamp()
            return float(value.timestamp())
        except Exception:
            return 0.0
    return 0.0


@router.get("")
async def list_deployments(
    session: SessionRecord = Depends(get_current_session),
    store=Depends(get_deployment_store),
):
    results = []
    seen_ids = set()

    # 1. User-owned SQL deployments (user:<uuid> plus installation:<id> from github_connections)
    from session_auth import accessible_owner_keys, owned_deployments

    store_db = getattr(store, "db", None)
    allowed_keys = accessible_owner_keys(session, db=store_db)
    try:
        if session.is_admin:
            sql_items = store.list_all()
        else:
            sql_items = list(store.list_for_owner(session.owner_key))
            for key in sorted(allowed_keys):
                if key != session.owner_key:
                    sql_items.extend(store.list_for_owner(key))
        for d in await asyncio.to_thread(owned_deployments, session, sql_items, store_db):
            if d.id in seen_ids:
                continue
            seen_ids.add(d.id)
            results.append(summarize(d))
    except SQLAlchemyError:
        pass

    # 2. User-owned durable orchestrated deployments (admins see all durable deployments)
    from live_container_inspector import inspect_live_deployment
    if session.is_admin:
        durable_items = deployment_store.list_all()
    else:
        durable_items = []
        seen_durable_keys: set[str] = set()
        for key in sorted(allowed_keys):
            if key not in seen_durable_keys:
                seen_durable_keys.add(key)
                durable_items.extend(deployment_store.list_for_owner(key))
    durable_items = [d for d in durable_items if d.id not in seen_ids]
    for d in await asyncio.to_thread(owned_deployments, session, durable_items, store_db):
        if d.id in seen_ids:
            continue
        repo_name = d.repository.get("name") or d.repository.get("full_name") or "app"
        slug = make_slug(repo_name, d.id)
        state_str = d.state.value if isinstance(d.state, Enum) else str(d.state)
        app_url = settings.get_app_url(slug)
        from demo_runtime import get_demo_process_info
        demo_proc = get_demo_process_info(d.id)
        if demo_proc and demo_proc.get("alive") and _should_promote_live_state(state_str):
            state_str = "LIVE"
            app_url = demo_proc.get("url") or app_url
        live_info = await asyncio.to_thread(inspect_live_deployment, d.id, repo_name, app_url)
        if live_info and live_info["state"] == "RUNNING" and _should_promote_live_state(state_str):
            state_str = "LIVE"
        seen_ids.add(d.id)
        results.append({
            "id": d.id,
            "slug": slug,
            "state": state_str,
            "repository": d.repository,
            "url": app_url,
            "created_at": d.created_at.isoformat() if hasattr(d, "created_at") and d.created_at else None,
            "updated_at": d.updated_at.isoformat() if hasattr(d, "updated_at") and d.updated_at else None,
        })

    return {"deployments": results}


@router.get("/{deployment_id}")
async def get_deployment(
    deployment_id: str,
    session: SessionRecord = Depends(get_current_session),
    store=Depends(get_deployment_store),
):
    # 1. Check DurableDeploymentStore (used by orchestrator) — strictly read-only
    record = deployment_store.get(deployment_id)
    if record is not None:
        await asyncio.to_thread(_require_owned_durable, record, session)

        from live_container_inspector import inspect_live_deployment
        from demo_runtime import get_demo_process_info
        repo_dict = record.repository if isinstance(record.repository, dict) else {}
        repo_name = repo_dict.get("name") or repo_dict.get("full_name") or "app"
        slug = make_slug(repo_name, record.id)
        app_url = settings.get_app_url(slug)
        scan_dict = serialize_obj(record.scan_report)
        test_dict = serialize_obj(record.last_test_result)
        handle_dict = serialize_obj(record.deployment_handle)
        events_list = serialize_obj(record.events) or []
        state_str = record.state.value if isinstance(record.state, Enum) else str(record.state)
        effective_error = record.error
        sandbox_id = record.sandbox_id

        sql_dep = None
        try:
            sql_dep = store.get(deployment_id)
        except SQLAlchemyError:
            sql_dep = None

        if sql_dep is not None:
            sql_ts = _ts_epoch(getattr(sql_dep, "updated_at", None))
            dur_ts = _ts_epoch(getattr(record, "updated_at", None))
            if sql_ts > dur_ts:
                sql_state = sql_dep.state.value if isinstance(sql_dep.state, Enum) else str(sql_dep.state)
                state_str = sql_state
                effective_error = sql_dep.error

        demo_proc = get_demo_process_info(record.id)
        if demo_proc and demo_proc.get("alive"):
            if _should_promote_live_state(state_str):
                state_str = "LIVE"
            if demo_proc.get("url"):
                app_url = demo_proc["url"]

        live_info = await asyncio.to_thread(inspect_live_deployment, record.id, repo_name, app_url)
        live_container_running = bool(live_info and live_info.get("state") == "RUNNING")
        if live_info:
            sandbox_id = sandbox_id or live_info["sandbox_id"]
            if live_container_running and state_str != "LIVE" and _should_promote_live_state(state_str):
                state_str = "RUNNING"
            test_dict = live_info["last_test_result"]
            handle_dict = live_info["deployment_handle"]
            if isinstance(scan_dict, dict):
                raw_analysis = scan_dict.get("raw_analysis")
                if isinstance(raw_analysis, dict):
                    comps = raw_analysis.get("components")
                    if isinstance(comps, list) and len(comps) > 0 and isinstance(comps[0], dict):
                        if not comps[0].get("port"):
                            comps[0]["port"] = live_info["port"]

        handle_url = (handle_dict or {}).get("url") if isinstance(handle_dict, dict) else getattr(record.deployment_handle, "url", None)
        resolved_url = handle_url or app_url
        extra_meta: dict[str, Any] = {}
        if sql_dep is not None:
            if sql_dep.url:
                resolved_url = sql_dep.url
            if sql_dep.test_result and isinstance(test_dict, dict) and not test_dict.get("port") and sql_dep.test_result.get("port"):
                test_dict["port"] = sql_dep.test_result.get("port")
            br = sql_dep.build_result or {}
            tr = sql_dep.test_result or {}
            dr = sql_dep.deployment_result or {}
            fc = None if state_str in {"RUNNING", "LIVE"} else (tr.get("failure_class") or br.get("failure_class") or dr.get("failure_class"))
            extra_meta = {
                "failure_class": fc,
                "has_good_image": bool(br.get("success") and br.get("image")),
                "db_mode": sql_dep.db_mode,
                "db_config": sql_dep.db_config,
                "remediation_timeline": sql_dep.remediation_timeline,
            }

        is_live_state = state_str in {"RUNNING", "LIVE"}
        live_url = resolved_url if (is_live_state or live_container_running) else None

        return {
            "id": record.id,
            "repository": record.repository,
            "slug": slug,
            "state": state_str,
            "version": record.version,
            "initial_commit_sha": record.initial_commit_sha or "HEAD",
            "sandbox_id": sandbox_id,
            "error": None if is_live_state else effective_error,
            "scan_report": scan_dict,
            "last_test_result": test_dict,
            "deployment_handle": handle_dict,
            "url": resolved_url if is_live_state else "",
            "live_container_running": live_container_running,
            "live_url": live_url,
            "health_verified": is_live_state,
            "approved_artifact_hash": record.approved_artifact_hash,
            "requires_manual_approval": record.requires_manual_approval,
            "block_reason": block_reason(
                state_str, effective_error, at_signoff_stage=record.approval_expires_at is not None
            ),
            "events": events_list,
            "created_at": record.created_at.isoformat() if hasattr(record.created_at, "isoformat") else str(record.created_at),
            "updated_at": record.updated_at.isoformat() if hasattr(record.updated_at, "isoformat") else str(record.updated_at),
            **extra_meta,
        }

    # 2. Check Postgres / SQL store with ownership check
    from session_auth import owns_deployment

    try:
        d = store.get(deployment_id)
        if d is not None and await asyncio.to_thread(owns_deployment, session, d):
            return d.to_dict()
    except SQLAlchemyError:
        pass

    raise HTTPException(status_code=404, detail=f"Deployment {deployment_id} not found")


@router.get("/{deployment_id}/events")
async def stream_deployment_events(
    deployment: Deployment = Depends(get_owned_deployment),
    store=Depends(get_deployment_store),
    max_seconds: float = Query(default=600, gt=0, le=3600),
):
    """SSE of state changes. Reads the database, so it works from any backend replica."""

    async def gen():
        last = None
        loop = asyncio.get_running_loop()
        stop_at = loop.time() + max_seconds
        while loop.time() < stop_at:
            current = store.get(deployment.id)
            if current is None:
                yield "event: deleted\ndata: {}\n\n"
                return
            marker = (current.state, current.updated_at)
            if marker != last:
                last = marker
                payload = {"state": current.state, "error": current.error, "url": current.url, "updated_at": current.updated_at}
                yield f"event: state\ndata: {json.dumps(payload, default=str)}\n\n"
            else:
                yield ": keepalive\n\n"
            await asyncio.sleep(2)

    return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.get("/{deployment_id}/status")
async def get_deployment_status(
    deployment_id: str,
    session: SessionRecord = Depends(get_current_session),
) -> DeploymentStatusResponse:
    record = deployment_store.get(deployment_id)
    await asyncio.to_thread(_require_owned_durable, record, session)

    warnings_list: list[dict[str, str]] = []
    if not (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")):
        warnings_list.append({
            "code": "LLM_DISABLED",
            "message": "LLM fallback disabled: no API key (deterministic playbooks still run)",
        })

    return DeploymentStatusResponse(
        id=record.id,
        state=record.state,
        version=record.version,
        initial_commit_sha=record.initial_commit_sha,
        approved_artifact_hash=record.approved_artifact_hash,
        sandbox_id=record.sandbox_id,
        error=record.error,
        remediation_attempts_count=len(record.remediation_history),
        events=record.events,
        warnings=warnings_list,
    )


@router.get("/{deployment_id}/stream")
async def stream_deployment_progress(
    deployment_id: str,
    session: SessionRecord = Depends(get_stream_session),
) -> StreamingResponse:
    record = deployment_store.get(deployment_id)
    await asyncio.to_thread(_require_owned_durable, record, session)

    async def event_generator():
        from live_container_inspector import inspect_live_deployment
        repo_name = record.repository.get("name") or record.repository.get("full_name") or "app"
        live_info = await asyncio.to_thread(inspect_live_deployment, record.id, repo_name)
        record_state = record.state.value if isinstance(record.state, Enum) else str(record.state)
        live_state = (
            "RUNNING"
            if (live_info and live_info["state"] == "RUNNING" and _should_promote_live_state(record_state))
            else record_state
        )
        initial_payload = {
            "deployment_id": record.id,
            "event": "SNAPSHOT",
            "data": {
                "state": live_state,
                "version": record.version,
                "remediation_history_count": len(record.remediation_history),
                "error": None if live_state in {"RUNNING", "LIVE"} else record.error,
                "message": live_info["raw_logs"] if (live_info and live_state in {"RUNNING", "LIVE"}) else None,
            },
        }
        yield f"data: {json.dumps(initial_payload, default=str)}\n\n"

        async for event in event_broker.subscribe(deployment_id, replay_logs=True, tail=500):
            yield f"data: {json.dumps(event)}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/{deployment_id}/cancel")
async def cancel_deployment(
    deployment_id: str,
    session: SessionRecord = Depends(get_current_session),
    store=Depends(get_deployment_store),
    orchestrator: DeploymentOrchestrator = Depends(get_orchestrator),
) -> dict[str, Any]:
    try:
        sql_dep = store.get(deployment_id)
    except SQLAlchemyError:
        sql_dep = None

    from session_auth import owns_deployment

    if sql_dep is not None and await asyncio.to_thread(owns_deployment, session, sql_dep):
        if sql_dep.state not in IN_FLIGHT_STATES and sql_dep.state not in {DeploymentState.AWAITING_APPROVAL, DeploymentState.AWAITING_SECRETS}:
            raise HTTPException(status_code=409, detail="Only in-flight deployments can be cancelled")
        try:
            updated = await orchestrator.cancel(sql_dep.id)
        except InvalidStateTransition as exc:
            raise _conflict(exc)
        try:
            _sync_deployment_to_durable(deployment_store, updated)
        except Exception:
            pass
        await event_broker.publish(deployment_id, "CANCELLED", {"state": "CANCELLED"})
        return updated.to_dict()

    record = deployment_store.get(deployment_id)
    if record is not None:
        await asyncio.to_thread(_require_owned_durable, record, session)
        analyzer = RealAnalyzerAdapter(access_token="")
        docker_service = RealDockerTesterAdapter(
            docker_tester_url=settings.DOCKER_TESTER_URL or "http://localhost:8001",
            token=settings.DOCKER_TESTER_TOKEN,
        )
        agent = RealAgentAdapter()

        pipeline_orchestrator = PipelineOrchestrator(
            store=deployment_store,
            analyzer=analyzer,
            sandbox=docker_service,
            tester=docker_service,
            agent=agent,
            deployer=docker_service,
        )

        cancelled = await pipeline_orchestrator.cancel(deployment_id)
        await event_broker.publish(deployment_id, "CANCELLED", {"state": cancelled.state})
        return {"deployment_id": cancelled.id, "state": cancelled.state}

    deployment = await asyncio.to_thread(get_owned_deployment, deployment_id, session, store)
    if deployment.state not in IN_FLIGHT_STATES:
        raise HTTPException(status_code=409, detail="Only in-flight deployments can be cancelled")
    try:
        updated = await orchestrator.cancel(deployment.id)
    except InvalidStateTransition as exc:
        raise _conflict(exc)
    return updated.to_dict()


@router.post("/{deployment_id}/approve")
async def approve_deployment(
    deployment_id: str,
    request: Request,
    body: ApprovalRequest | None = None,
    authorization: str = Header(default=""),
    sessions=Depends(get_session_store),
    store=Depends(get_deployment_store),
    orchestrator: DeploymentOrchestrator = Depends(get_orchestrator),
    queue: PipelineQueue = Depends(get_pipeline_queue),
    jobs=Depends(get_remediation_store),
):
    # Browser clients authenticate with the HttpOnly session cookie, not an Authorization header.
    session = get_current_session(request, authorization, sessions)

    record = deployment_store.get(deployment_id)
    if record is not None:
        await asyncio.to_thread(_require_owned_durable, record, session)
        cur_state = record.state.value if isinstance(record.state, Enum) else str(record.state)
        if cur_state != DeploymentState.AWAITING_APPROVAL.value and body is not None and body.approver:
            if record.state in (
                DurableDeploymentState.RUNNING,
                DurableDeploymentState.DEPLOYING,
                DurableDeploymentState.PASSED,
            ):
                return {"deployment_id": record.id, "state": record.state}
            if record.state == DurableDeploymentState.QUEUED and _is_demo_repo(record.repository):
                await _run_pipeline_background(record.id, "", False)
                updated = deployment_store.get(deployment_id)
                return {
                    "deployment_id": record.id,
                    "state": updated.state if updated else DurableDeploymentState.RUNNING,
                }
            if record.state != DurableDeploymentState.BLOCKED:
                raise HTTPException(
                    status_code=400,
                    detail=f"Deployment in state {record.state} cannot be manually approved",
                )
            # Only "waiting for sign-off" is approvable. Security findings, failed
            # tests and a missing build are refused, whoever asks (admins included).
            reason = block_reason(
                record.state, record.error, at_signoff_stage=record.approval_expires_at is not None
            )
            if not is_approvable(reason):
                logger.warning("approval.blocked_refused deployment=%s reason=%s", record.id, reason)
                raise HTTPException(status_code=409, detail=REFUSALS.get(reason or "unknown", REFUSALS["unknown"]))
            if record.approval_expires_at and datetime.now(timezone.utc) > record.approval_expires_at:
                raise HTTPException(status_code=410, detail="Approval request has expired")
            if not body.artifact_hash:
                _warn_unbound_approval("release", record.id)
            if body.artifact_hash and record.approved_artifact_hash:
                import hmac as _hmac
                if not _hmac.compare_digest(body.artifact_hash, record.approved_artifact_hash):
                    raise HTTPException(status_code=409, detail="Approved artifact hash mismatch")

            approved_by = session.github_login or body.approver
            record.approved_by = approved_by
            updated_rec = deployment_store.transition(
                deployment_id,
                DurableDeploymentState.DEPLOYING,
                expected_version=record.version,
                approved_by=approved_by,
            )
            try:
                from audit_logger import record_security_audit_event
                record_security_audit_event(
                    action="deployment.approve",
                    policy_decision="ALLOW",
                    user_id=session.owner_key,
                    project_id=deployment_id,
                    details={"approved_by": approved_by, "artifact_hash": record.approved_artifact_hash},
                )
            except Exception:
                pass
            await event_broker.publish(deployment_id, "APPROVED", {"approved_by": approved_by})
            from env_validation import is_test_mode

            if not is_test_mode() and _is_demo_repo(updated_rec.repository):
                deployment_store.transition(
                    deployment_id,
                    DurableDeploymentState.RUNNING,
                    expected_version=updated_rec.version,
                    deployment_handle=_build_durable_deployment_handle(updated_rec),
                )
                await event_broker.publish(deployment_id, "COMPLETED", {"state": DurableDeploymentState.RUNNING})
            return {"deployment_id": record.id, "state": DurableDeploymentState.DEPLOYING}

    deployment = await asyncio.to_thread(get_owned_deployment, deployment_id, session, store)
    if deployment.state == DeploymentState.AWAITING_APPROVAL:
        _verify_repairs_fingerprint(deployment, body, jobs)
    try:
        updated = orchestrator.approve(deployment.id)
    except InvalidStateTransition as exc:
        raise _conflict(exc)
    if record is not None:
        _sync_deployment_to_durable(deployment_store, updated)
    if settings.USE_CELERY or record is None:
        queue.enqueue_run(deployment.id)
    else:
        asyncio.create_task(_run_pipeline_background(deployment.id, "", False))
    return updated.to_dict()



@router.post("/{deployment_id}/reject")
async def reject_deployment(
    deployment: Deployment = Depends(get_owned_deployment),
    orchestrator: DeploymentOrchestrator = Depends(get_orchestrator),
):
    record = deployment_store.get(deployment.id)
    if deployment.state == DeploymentState.AWAITING_APPROVAL:
        try:
            updated = await orchestrator.reject(deployment.id)
        except InvalidStateTransition as exc:
            raise _conflict(exc)
        if record is not None:
            _sync_deployment_to_durable(deployment_store, updated)
            await event_broker.publish(deployment.id, "REJECTED", {"state": updated.state})
        return updated.to_dict()

    if record is not None:
        allowed = ALLOWED_TRANSITIONS.get(record.state, set())
        target_state = (
            DurableDeploymentState.FAILED
            if DurableDeploymentState.FAILED in allowed
            else DurableDeploymentState.ERROR
            if DurableDeploymentState.ERROR in allowed
            else record.state
        )
        if target_state != record.state:
            record = deployment_store.transition(
                record.id,
                target_state,
                expected_version=record.version,
                error="Remediation rejected by operator",
            )
            await event_broker.publish(record.id, "REJECTED", {"state": record.state})
        repo_name = record.repository.get("name") or record.repository.get("full_name") or "app"
        return {
            "id": record.id,
            "slug": make_slug(str(repo_name), record.id),
            "state": record.state.value if isinstance(record.state, Enum) else str(record.state),
        }

    try:
        return (await orchestrator.reject(deployment.id)).to_dict()
    except InvalidStateTransition as exc:
        raise _conflict(exc)


@router.post("/{deployment_id}/open-pr")
async def open_pr(
    deployment: Deployment = Depends(get_owned_deployment),
    client: DockerTesterClient = Depends(get_docker_tester),
):
    if not settings.ENABLE_OPEN_PR:
        raise HTTPException(status_code=404, detail="Opening pull requests is disabled")
    if deployment.state != DeploymentState.AWAITING_APPROVAL or not deployment.sandbox_id:
        raise HTTPException(status_code=409, detail="A pull request can only be opened while the agent's changes await approval")
    changes = await asyncio.to_thread(client.changes, deployment.sandbox_id)
    if not changes:
        raise HTTPException(status_code=409, detail="The agent made no changes")
    repo = deployment.repository
    try:
        return await open_pull_request(
            deployment.installation_id,
            repo["full_name"],
            repo.get("default_branch") or "main",
            deployment.commit_sha,
            f"agentcloud/fix-{deployment.id[:8]}",
            changes,
            "AgentCloud: deployment readiness fixes",
            "Changes proposed by the AgentCloud remediation agent so this repository can be built and deployed.",
        )
    except GitHubError:
        logger.exception("open-pr failed", extra={"deployment_id": deployment.id})
        raise HTTPException(status_code=502, detail="GitHub rejected the pull request (check contents/pull_requests write permissions)")


@router.post("/{deployment_id}/fix-lockfile-pr")
async def fix_lockfile_pr(
    deployment: Deployment = Depends(get_owned_deployment),
    client: DockerTesterClient = Depends(get_docker_tester),
):
    """Opt-in action: regenerate package-lock.json cleanly and open a PR (never automatic)."""
    if not settings.ENABLE_OPEN_PR:
        raise HTTPException(status_code=404, detail="Opening pull requests is disabled")
    if not deployment.sandbox_id:
        raise HTTPException(status_code=409, detail="Active sandbox workspace is required to regenerate package-lock.json")
    try:
        from agent.sandbox_tools import SandboxTools
        tools = SandboxTools(deployment.sandbox_id, base_url=client.base_url, token=settings.DOCKER_TESTER_TOKEN)
        res = await asyncio.to_thread(
            tools.run_command,
            "npm install --package-lock-only --include=optional --no-audit --no-fund",
            timeout=120,
        )
        if isinstance(res, dict) and res.get("returncode", 0) != 0:
            raise HTTPException(status_code=422, detail=f"Failed to regenerate lockfile: {res.get('stderr') or res.get('stdout')}")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Lockfile regeneration failed: {exc}")

    changes = await asyncio.to_thread(client.changes, deployment.sandbox_id)
    lock_changes = [c for c in (changes or []) if str(c.get("path") or "").endswith("package-lock.json")]
    if not lock_changes:
        raise HTTPException(status_code=409, detail="package-lock.json had no changes after regeneration")
    repo = deployment.repository
    try:
        return await open_pull_request(
            deployment.installation_id,
            repo["full_name"],
            repo.get("default_branch") or "main",
            deployment.commit_sha,
            f"agentcloud/fix-lockfile-{deployment.id[:8]}",
            lock_changes,
            "chore: regenerate package-lock.json with Linux optional binaries",
            "Opt-in lockfile regeneration by AgentCloud so package-lock.json is in sync with package.json and includes Linux native optional dependencies.",
        )
    except GitHubError:
        logger.exception("fix-lockfile-pr failed", extra={"deployment_id": deployment.id})
        raise HTTPException(status_code=502, detail="GitHub rejected the pull request (check contents/pull_requests write permissions)")


# -- secrets -------------------------------------------------------------------------

@router.get("/{deployment_id}/secrets")
async def list_secret_keys(deployment: Deployment = Depends(get_owned_deployment), secrets=Depends(get_secret_store)):
    from secret_catalog import describe_secret, detect_localhost_url_issues, filter_user_required_secrets

    analysis = deployment.analysis or {}
    env_block = analysis.get("environment") or {}
    raw_missing = list(env_block.get("missing_secrets") or [])
    _, auto_keys = filter_user_required_secrets(
        list(env_block.get("auto_generated_secrets") or []) + raw_missing
    )

    keys = secrets.keys(deployment.id)
    eff_db_mode = deployment.db_mode or (analysis.get("_db_mode") if isinstance(analysis, dict) else None)
    if analysis:
        try:
            from deployment_services import reconcile_analysis_with_secrets
            analysis = reconcile_analysis_with_secrets(analysis, keys, db_mode=eff_db_mode)
        except Exception:
            pass
    missing = missing_secret_keys(analysis, keys)
    if eff_db_mode in ("provisioned", "none"):
        missing = [k for k in missing if k not in ("DATABASE_URL", "DB_URL")]
    elif eff_db_mode == "external" and "DATABASE_URL" in (keys or []):
        missing = [k for k in missing if k != "DATABASE_URL"]
    masked_entries = (
        secrets.masked_entries(deployment.id)
        if hasattr(secrets, "masked_entries")
        else [{"key": k, "masked_value": "••••••"} for k in keys]
    )
    unreadable = [entry["key"] for entry in masked_entries if entry.get("unreadable")]
    if unreadable:
        logger.error(
            "Stored secrets cannot be decrypted; was SECRETS_ENCRYPTION_KEY changed? (deployment_id=%s, count=%d)",
            deployment.id,
            len(unreadable),
        )
    items = []
    for entry in masked_entries:
        info = describe_secret(entry["key"])
        items.append(
            {
                "key": entry["key"],
                "masked_value": entry["masked_value"],
                "unreadable": bool(entry.get("unreadable")),
                "updated_at": entry.get("updated_at"),
                "description": info["description"],
                "where_to_get": info["where_to_get"],
            }
        )
    missing_details = [describe_secret(k) for k in missing]
    try:
        saved_map = secrets.get_all(deployment.id) if hasattr(secrets, "get_all") else {}
    except Exception:
        saved_map = {}
    warnings = detect_localhost_url_issues(saved_map)
    return {
        "keys": keys,
        "missing": missing,
        "items": items,
        "missing_details": missing_details,
        "auto_generated_keys": sorted(set(auto_keys)),
        "warnings": warnings,
        "db_mode": eff_db_mode,
        "db_config": deployment.db_config or (analysis.get("_db_config") if isinstance(analysis, dict) else None),
    }


@router.delete("/{deployment_id}/secrets/{secret_key}", status_code=200)
async def delete_secret_key(
    secret_key: str,
    deployment: Deployment = Depends(get_owned_deployment),
    secrets=Depends(get_secret_store),
    orchestrator: DeploymentOrchestrator = Depends(get_orchestrator),
):
    if hasattr(secrets, "delete_key"):
        deleted = secrets.delete_key(deployment.id, secret_key)
    else:
        deleted = False
    keys = secrets.keys(deployment.id)
    analysis = deployment.analysis or {}
    eff_db_mode = deployment.db_mode or (analysis.get("_db_mode") if isinstance(analysis, dict) else None)
    if analysis:
        try:
            from deployment_services import reconcile_analysis_with_secrets
            reconciled = reconcile_analysis_with_secrets(analysis, keys, db_mode=eff_db_mode)
            if "_db_mode" in analysis:
                reconciled["_db_mode"] = analysis["_db_mode"]
            if "_db_config" in analysis:
                reconciled["_db_config"] = analysis["_db_config"]
            analysis = reconciled
            updated = orchestrator.store.update(deployment.id, analysis=analysis)
            durable = deployment_store.get(deployment.id)
            if durable is not None:
                _sync_deployment_to_durable(deployment_store, updated)
        except Exception:
            pass
    return {
        "deleted": deleted,
        "keys": keys,
        "missing": missing_secret_keys(analysis, keys),
        "blocking_count": int(((analysis.get("readiness") or {}).get("blocking_count")) or 0),
    }


@router.post(
    "/{deployment_id}/secrets/test-connection",
    dependencies=[Depends(rate_limited("conn_test", lambda: settings.RATE_LIMIT_CONN_TEST_PER_MINUTE, window_seconds=60))],
)
async def test_secret_connection(
    body: ConnectionTestRequest,
    deployment: Deployment = Depends(get_owned_deployment),
) -> dict[str, Any]:
    """Validate database/cache URI syntax and test TCP reachability without storing or returning credentials."""
    import ipaddress
    import socket
    from urllib.parse import urlparse

    parsed = urlparse(body.value.strip())
    supported = {
        "postgres": 5432,
        "postgresql": 5432,
        "postgresql+psycopg": 5432,
        "mongodb": 27017,
        "mongodb+srv": 27017,
        "redis": 6379,
        "rediss": 6379,
        "mysql": 3306,
    }
    scheme = (parsed.scheme or "").lower()
    if scheme not in supported or not parsed.hostname:
        raise HTTPException(
            status_code=400,
            detail="Unsupported or invalid connection URL (expected postgres://, mongodb://, redis://, or mysql://)",
        )

    port = parsed.port or supported[scheme]
    try:
        addr_infos = await asyncio.to_thread(
            socket.getaddrinfo, parsed.hostname, port, type=socket.SOCK_STREAM
        )
    except OSError as exc:
        return {"reachable": False, "scheme": scheme, "host": parsed.hostname, "port": port, "detail": str(exc)}

    validated_ip: str | None = None
    for info in addr_infos:
        ip_str = info[4][0]
        try:
            ip_obj = ipaddress.ip_address(ip_str)
        except ValueError:
            continue
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
        ):
            raise HTTPException(
                status_code=400,
                detail="Connection testing to private, loopback, or link-local addresses is not allowed",
            )
        if validated_ip is None:
            validated_ip = ip_str

    if not validated_ip:
        raise HTTPException(status_code=400, detail="Could not resolve a valid public host address")

    if scheme == "mongodb+srv":
        return {"reachable": True, "scheme": scheme, "host": parsed.hostname, "detail": "SRV connection URI format valid"}

    try:
        sock = await asyncio.to_thread(socket.create_connection, (validated_ip, port), 2.5)
        sock.close()
        return {"reachable": True, "scheme": scheme, "host": parsed.hostname, "port": port}
    except OSError as exc:
        return {
            "reachable": False,
            "scheme": scheme,
            "host": parsed.hostname,
            "port": port,
            "detail": f"TCP connection failed: {type(exc).__name__}",
        }


@router.post("/{deployment_id}/secrets")
async def submit_secrets(
    body: SecretsRequest,
    deployment: Deployment = Depends(get_owned_deployment),
    secrets=Depends(get_secret_store),
    orchestrator: DeploymentOrchestrator = Depends(get_orchestrator),
    queue: PipelineQueue = Depends(get_pipeline_queue),
):
    if not body.values:
        raise HTTPException(status_code=400, detail="No values supplied")
    try:
        keys = secrets.set_many(deployment.id, body.values)
    except SecretsUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    from secret_catalog import detect_localhost_url_issues

    provided_key_names = ", ".join(sorted(body.values.keys()))
    event_broker.record_log(
        deployment.id,
        f"[SECRETS] Encrypted & saved {len(body.values)} environment variable(s): {provided_key_names}",
    )
    localhost_warnings = detect_localhost_url_issues(body.values)
    for lw in localhost_warnings:
        event_broker.record_log(deployment.id, f"[SECRETS:WARN] {lw['message']}", level="WARN")

    durable = deployment_store.get(deployment.id)
    app_url = ""
    if durable:
        if not hasattr(durable, "secrets") or not isinstance(durable.secrets, dict):
            durable.secrets = {}
        durable.secrets.update(body.values)
        from live_container_inspector import inspect_live_deployment
        repo_name = durable.repository.get("name") or durable.repository.get("full_name") or "app"
        slug = make_slug(repo_name, durable.id)
        app_url = settings.get_app_url(slug)
        live_info = await asyncio.to_thread(inspect_live_deployment, durable.id, repo_name, app_url)
    else:
        live_info = None

    orchestrator.store = _OrchestratorEventBridgeStore(orchestrator.store, deployment_store, event_broker)
    try:
        updated = orchestrator.secrets_submitted(deployment.id)
    except Exception:
        updated = None

    analysis_for_check = (updated.analysis if updated else None) or getattr(deployment, "analysis", None) or {}
    remaining_missing = missing_secret_keys(analysis_for_check, keys)
    if remaining_missing:
        event_broker.record_log(
            deployment.id,
            f"[SECRETS] Still missing required variable(s): {', '.join(remaining_missing)}",
            level="WARN",
        )

    if updated:
        if updated.state == DeploymentState.CONFIGURATION_READY:
            event_broker.record_log(
                deployment.id,
                f"[PIPELINE] All required secrets configured ({', '.join(sorted(keys))}) — resuming pipeline...",
            )
            if durable is not None:
                _sync_deployment_to_durable(deployment_store, updated)
            if settings.USE_CELERY or durable is None:
                queue.enqueue_run(deployment.id)
            else:
                asyncio.create_task(
                    _run_pipeline_background(
                        deployment.id,
                        "",
                        bool(getattr(durable, "requires_manual_approval", False)),
                    )
                )
        current_state = updated.state.value if hasattr(updated.state, "value") else str(updated.state)
        analysis_data = updated.analysis or {}
    else:
        current_state = deployment.state.value if hasattr(deployment.state, "value") else str(deployment.state)
        analysis_data = getattr(deployment, "analysis", {}) or {}

    if live_info and live_info.get("state") == "RUNNING" and _should_promote_live_state(current_state):
        current_state = "RUNNING"

    # Only key names ever leave the server (plus masked localhost warnings when present).
    payload: dict[str, Any] = {
        "keys": keys,
        "missing": missing_secret_keys(analysis_data, keys),
        "state": current_state,
    }
    if localhost_warnings:
        payload["warnings"] = localhost_warnings
    return payload


@router.post("/{deployment_id}/database")
async def configure_database_mode(
    body: DatabaseChoiceRequest,
    deployment: Deployment = Depends(get_owned_deployment),
    secrets=Depends(get_secret_store),
    orchestrator: DeploymentOrchestrator = Depends(get_orchestrator),
    queue: PipelineQueue = Depends(get_pipeline_queue),
):
    """Select (a) platform-provisioned Postgres or (b) user-supplied DATABASE_URL and optionally resume."""
    analysis = dict(deployment.analysis or {})
    analysis["_db_mode"] = body.mode
    if body.mode == "external" and body.database_url:
        from secret_catalog import mask_connection_url, detect_localhost_url_issues
        secrets.set_many(deployment.id, {"DATABASE_URL": body.database_url.strip()})
        event_broker.record_log(
            deployment.id,
            f"[DB] Saved external DATABASE_URL ({mask_connection_url(body.database_url.strip())})",
        )
        for lw in detect_localhost_url_issues({"DATABASE_URL": body.database_url}):
            event_broker.record_log(deployment.id, f"[DB:WARN] {lw['message']}", level="WARN")
    elif body.mode == "none":
        event_broker.record_log(deployment.id, "[DB] Database skipped by user (db_mode=none)")
    else:
        event_broker.record_log(deployment.id, f"[DB] Selected database mode: {body.mode}")

    try:
        from deployment_services import reconcile_analysis_with_secrets
        keys = secrets.keys(deployment.id)
        reconciled = reconcile_analysis_with_secrets(analysis, keys, db_mode=body.mode)
        reconciled["_db_mode"] = body.mode
        if "_db_config" in analysis:
            reconciled["_db_config"] = analysis["_db_config"]
        if "_remediation_timeline" in analysis:
            reconciled["_remediation_timeline"] = analysis["_remediation_timeline"]
        analysis = reconciled
    except Exception:
        pass

    orchestrator.store = _OrchestratorEventBridgeStore(orchestrator.store, deployment_store, event_broker)
    updated = orchestrator.store.update(deployment.id, analysis=analysis)
    updated = set_deployment_db_meta(orchestrator.store, deployment.id, mode=body.mode) or updated
    durable = deployment_store.get(deployment.id)
    if durable is not None:
        _sync_deployment_to_durable(deployment_store, updated)

    if updated.state == DeploymentState.AWAITING_SECRETS:
        updated = orchestrator.secrets_submitted(deployment.id)
        if updated.state == DeploymentState.CONFIGURATION_READY:
            if durable is not None:
                _sync_deployment_to_durable(deployment_store, updated)
            if settings.USE_CELERY or durable is None:
                queue.enqueue_run(deployment.id)
            else:
                asyncio.create_task(
                    _run_pipeline_background(
                        deployment.id,
                        "",
                        bool(getattr(durable, "requires_manual_approval", False)),
                    )
                )

    state_str = updated.state.value if hasattr(updated.state, "value") else str(updated.state)
    return {
        "deployment_id": updated.id,
        "db_mode": body.mode,
        "state": state_str,
        "blocking_count": int(((analysis.get("readiness") or {}).get("blocking_count")) or 0),
        "scan_report": getattr(durable, "scan_report", None) if durable else None,
    }


@router.post("/{deployment_id}/retry-test")
async def retry_from_last_good_image(
    deployment: Deployment = Depends(get_owned_deployment),
    orchestrator: DeploymentOrchestrator = Depends(get_orchestrator),
):
    """Re-run DB migration + TESTING -> DEPLOYING -> HEALTH_CHECKING without rebuilding existing image."""
    orchestrator.store = _OrchestratorEventBridgeStore(orchestrator.store, deployment_store, event_broker)
    build_res = deployment.build_result or {}
    if not build_res.get("success") or not build_res.get("image"):
        raise HTTPException(status_code=409, detail="No built image available to retry; run a full redeploy.")
    if deployment.state not in {DeploymentState.FAILED, DeploymentState.ERROR}:
        raise _conflict(InvalidStateTransition(f"Cannot retry test from state {deployment.state}"))

    # Transition synchronously before returning so immediate status polls never see the stale FAILED state
    orchestrator.store.transition(deployment.id, DeploymentState.TESTING)
    event_broker.record_log(deployment.id, f"[PIPELINE] Retrying TESTING stage from last good image {build_res.get('image')}...")

    if settings.USE_CELERY:
        from pipeline_queue import get_pipeline_queue
        get_pipeline_queue().enqueue_retry_test(deployment.id)
    else:
        async def _run_retry() -> None:
            try:
                await orchestrator.retry_from_last_good_image(deployment.id)
            except Exception as exc:
                logger.warning("retry-test failed for %s: %s", deployment.id, exc)

        asyncio.create_task(_run_retry())
    return {"deployment_id": deployment.id, "state": "TESTING", "reused_image": build_res.get("image")}


# -- runtime control -------------------------------------------------------------------

class IdlePolicyBody(BaseModel):
    sleep_when_idle: bool


def _app_slugs(deployment: Deployment) -> list[str]:
    """The app and, for a monorepo, its backend: they sleep and wake together."""
    backend_slug = (deployment.deployment_result or {}).get("backend_slug")
    return [s for s in (deployment.slug, backend_slug) if s]


@router.get("/{deployment_id}/idle-policy")
async def get_idle_policy(
    deployment: Deployment = Depends(get_owned_deployment),
    client: DockerTesterClient = Depends(get_docker_tester),
):
    apps = await asyncio.to_thread(client.list_apps)
    app = next((a for a in apps if a.get("slug") == deployment.slug), None)
    return {
        "available": app is not None,
        "sleep_when_idle": bool(app and app.get("sleep_when_idle")),
        "sleeping": bool(app and app.get("status") == "sleeping"),
    }


@router.put("/{deployment_id}/idle-policy")
async def set_idle_policy(
    body: IdlePolicyBody,
    deployment: Deployment = Depends(get_owned_deployment),
    client: DockerTesterClient = Depends(get_docker_tester),
):
    apps = await asyncio.to_thread(client.list_apps)
    deployed = {a.get("slug") for a in apps}
    if deployment.slug not in deployed:
        raise HTTPException(status_code=409, detail="This app isn't running yet.")
    for slug in _app_slugs(deployment):
        if slug in deployed:
            await asyncio.to_thread(client.set_idle_policy, slug, body.sleep_when_idle)
    return {"available": True, "sleep_when_idle": body.sleep_when_idle, "sleeping": False}


@router.post("/{deployment_id}/stop")
async def stop_deployment(deployment: Deployment = Depends(get_owned_deployment), orchestrator: DeploymentOrchestrator = Depends(get_orchestrator)):
    from demo_runtime import stop_demo_process
    stop_demo_process(deployment.id)
    try:
        return (await orchestrator.stop(deployment.id)).to_dict()
    except InvalidStateTransition as exc:
        raise _conflict(exc)


@router.post("/{deployment_id}/start")
async def start_deployment(deployment: Deployment = Depends(get_owned_deployment), orchestrator: DeploymentOrchestrator = Depends(get_orchestrator)):
    record = deployment_store.get(deployment.id)
    if record is not None and _is_demo_repo(record.repository):
        if record.state == DurableDeploymentState.QUEUED:
            await _run_pipeline_background(record.id, "", False)
            record = deployment_store.get(deployment.id)

        if record and record.state in {DurableDeploymentState.BLOCKED, DurableDeploymentState.PASSED}:
            record = deployment_store.transition(
                record.id,
                DurableDeploymentState.DEPLOYING,
                expected_version=record.version,
                approved_by=record.approved_by or deployment.owner_key,
            )

        if record and record.state == DurableDeploymentState.DEPLOYING:
            handle = record.deployment_handle or _build_durable_deployment_handle(record)
            record = deployment_store.transition(
                record.id,
                DurableDeploymentState.RUNNING,
                expected_version=record.version,
                deployment_handle=handle,
            )
            await event_broker.publish(record.id, "COMPLETED", {"state": DurableDeploymentState.RUNNING})

        if record is not None:
            repo_name = record.repository.get("name") or record.repository.get("full_name") or "app"
            slug = make_slug(str(repo_name), record.id)
            state_str = record.state.value if isinstance(record.state, Enum) else str(record.state)
            return {
                "id": record.id,
                "repository": record.repository,
                "slug": slug,
                "state": state_str,
                "version": record.version,
                "deployment_handle": serialize_obj(record.deployment_handle),
                "url": settings.get_app_url(slug) if state_str == DurableDeploymentState.RUNNING.value else "",
            }

    try:
        return (await orchestrator.start(deployment.id)).to_dict()
    except InvalidStateTransition as exc:
        raise _conflict(exc)


@router.post("/{deployment_id}/redeploy", status_code=202, dependencies=[Depends(rate_limited("deployments", lambda: settings.RATE_LIMIT_DEPLOYMENTS_PER_HOUR))])
async def redeploy(
    deployment: Deployment = Depends(get_owned_deployment),
    orchestrator: DeploymentOrchestrator = Depends(get_orchestrator),
    queue: PipelineQueue = Depends(get_pipeline_queue),
):
    try:
        updated = await orchestrator.prepare_redeploy(deployment.id)
    except InvalidStateTransition as exc:
        raise _conflict(exc)
    queue.enqueue_run(deployment.id)
    return updated.to_dict()


@router.get(
    "/slugs/check",
    dependencies=[Depends(rate_limited_ip("slugs", lambda: 60, window_seconds=60))],
)
async def check_slug_availability(
    slug: str = Query(..., min_length=1, max_length=63),
    deployment_id: str | None = Query(default=None),
    store=Depends(get_deployment_store),
):
    from slugs import slug_registry

    clean = slug.strip().lower()
    available, reason = slug_registry.check_availability(clean, store=store, exclude_deployment_id=deployment_id)
    return {
        "slug": clean,
        "available": available,
        "reason": reason,
        "url": settings.get_app_url(clean) if available else None,
    }


_SLUG_LOCKED_STATES = frozenset({
    DeploymentState.DEPLOYING,
    DeploymentState.HEALTH_CHECKING,
    DeploymentState.RUNNING,
    DeploymentState.LIVE,
    DeploymentState.STOPPED,
})


@router.patch("/{deployment_id}/slug")
async def update_deployment_slug(
    body: dict[str, Any],
    deployment: Deployment = Depends(get_owned_deployment),
    store=Depends(get_deployment_store),
):
    from slugs import slug_registry

    # The container and its route are named after the slug, so changing it here would strand a deployed app.
    if deployment.url or deployment.state in _SLUG_LOCKED_STATES:
        raise HTTPException(status_code=409, detail="The address can only be changed before the first deployment")

    new_slug = str(body.get("slug") or "").strip().lower()
    available, reason = slug_registry.check_availability(new_slug, store=store, exclude_deployment_id=deployment.id)
    if not available:
        raise HTTPException(status_code=400, detail=reason or "Slug unavailable")
    updated = store.update(deployment.id, slug=new_slug)
    return {"slug": new_slug, "url": settings.get_app_url(new_slug), "deployment": updated.to_dict() if updated else None}


@router.post("/{deployment_id}/suspend", dependencies=[Depends(require_admin)])
async def suspend_deployment_route(
    body: dict[str, Any],
    deployment: Deployment = Depends(get_owned_deployment),
):
    import os as _os
    import httpx as _httpx

    suspended = bool(body.get("suspended", True))
    router_url = _os.getenv("APP_ROUTER_CONTROL_URL", "http://127.0.0.1:8082").rstrip("/")
    token = _os.getenv("APP_ROUTER_TOKEN") or settings.DOCKER_TESTER_TOKEN
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    try:
        async with _httpx.AsyncClient(timeout=5.0) as http:
            resp = await http.post(
                f"{router_url}/_router/routes/{deployment.slug}/suspend",
                json={"suspended": suspended},
                headers=headers,
            )
            if resp.status_code >= 400:
                raise HTTPException(status_code=502, detail=f"App router returned HTTP {resp.status_code}")
            return resp.json()
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not reach app router: {exc}")


async def teardown_deployment_by_id(
    deployment_id: str,
    slug: str | None,
    orchestrator: DeploymentOrchestrator,
    *,
    is_durable: bool = True,
    strict: bool = False,
) -> None:
    """Stop demo process, tear down containers/sandboxes/DBs/secrets, and remove deployment records.

    ``strict`` raises 502 if anything could not be removed, instead of deleting the records anyway.
    """
    from services.alerting import delete_app_records
    from demo_runtime import stop_demo_process
    from slugs import slug_registry

    stop_demo_process(deployment_id)
    dep_obj = orchestrator.store.get(deployment_id)
    try:
        if strict:
            await orchestrator.destroy(deployment_id, strict=True)
        else:
            await orchestrator.destroy(deployment_id)
    except DockerTesterError:
        logger.exception("delete failed", extra={"deployment_id": deployment_id})
        raise HTTPException(status_code=502, detail="Could not remove the app container; try again")
    except Exception:
        if strict:
            logger.exception("delete failed", extra={"deployment_id": deployment_id})
            raise HTTPException(status_code=502, detail="Could not remove everything the app uses; try again")
        if not is_durable:
            raise
        if dep_obj is not None:
            try:
                await orchestrator.services.remove_app(dep_obj)
            except Exception:
                pass
            try:
                cleanup_db_fn = getattr(orchestrator.services, "cleanup_database", None)
                if cleanup_db_fn is not None:
                    await cleanup_db_fn(dep_obj)
            except Exception:
                pass
    try:
        deployment_store.delete(deployment_id)
    except Exception:
        pass
    try:
        await asyncio.to_thread(delete_app_records, deployment_id)
    except Exception:
        logger.warning("could not remove usage records", extra={"deployment_id": deployment_id}, exc_info=True)
    if slug:
        slug_registry.mark_deleted(slug)


@router.delete("/{deployment_id}", status_code=204)
async def delete_deployment(deployment: Deployment = Depends(get_owned_deployment), orchestrator: DeploymentOrchestrator = Depends(get_orchestrator)):
    from sqlalchemy import delete as sa_delete, func, select as sa_select

    is_durable = deployment_store.get(deployment.id) is not None
    if not is_durable and deployment.state in IN_FLIGHT_STATES:
        raise HTTPException(status_code=409, detail="Wait for the pipeline to finish (or fail) before deleting")

    project_id = getattr(deployment, "project_id", None)
    await teardown_deployment_by_id(
        deployment.id,
        deployment.slug,
        orchestrator,
        is_durable=is_durable,
    )

    if project_id:
        try:
            from db_models import DeploymentRow
            from models.project import Project

            db = get_database()
            with db.session() as s:
                remaining = s.execute(
                    sa_select(func.count()).select_from(DeploymentRow).where(DeploymentRow.project_id == str(project_id))
                ).scalar_one()
                if remaining == 0:
                    s.execute(sa_delete(Project).where(Project.id == uuid.UUID(str(project_id))))
                    s.commit()
        except Exception:
            pass


@router.get("/{deployment_id}/logs")
async def deployment_logs(
    deployment: Deployment = Depends(get_owned_deployment),
    client: DockerTesterClient = Depends(get_docker_tester),
    tail: int = Query(default=500, ge=1, le=5000),
    follow: bool = False,
):
    if not follow:
        sections: list[str] = []
        buffered = event_broker.get_logs_text(deployment.id, tail=tail)
        if buffered:
            sections.append(buffered)

        if not buffered:
            # Reconstruct pipeline history from persisted store metadata when broker buffer is empty
            record = deployment_store.get(deployment.id)
            if record:
                for ev in getattr(record, "events", []) or []:
                    if isinstance(ev, dict):
                        stage = ev.get("stage") or ev.get("state") or "PIPELINE"
                        msg = ev.get("message") or ev.get("status") or stage
                        ts_val = str(ev.get("timestamp") or ev.get("at") or "")
                        hhmmss = ts_val[11:19] if len(ts_val) >= 19 else ""
                        sections.append(f"{hhmmss} [{stage}] {msg}".strip())
                build_res = getattr(record, "build_result", None)
                build_logs = build_res.get("logs") if isinstance(build_res, dict) else None
                if build_logs:
                    sections.extend(f"[BUILD] {ln}" for ln in str(build_logs).splitlines()[-tail:] if ln.strip())
                test_res = getattr(record, "test_result", None)
                test_logs = test_res.get("logs") if isinstance(test_res, dict) else None
                if test_logs:
                    sections.extend(f"[TEST] {ln}" for ln in str(test_logs).splitlines()[-tail:] if ln.strip())
                if record.error:
                    sections.append(f"[ERROR] {record.error}")

        if deployment.state in {DeploymentState.RUNNING, DeploymentState.LIVE, DeploymentState.STOPPED}:
            try:
                runtime_logs = await asyncio.to_thread(client.app_logs, deployment.slug, tail)
                if runtime_logs and str(runtime_logs).strip():
                    sections.extend(
                        f"[RUNTIME] {ln}"
                        for ln in str(runtime_logs).splitlines()[-tail:]
                        if ln.strip()
                    )
            except DockerTesterError:
                if not sections:
                    raise HTTPException(status_code=404, detail="App container not found")

        return PlainTextResponse("\n".join(s for s in sections if s))

    if deployment.state not in {DeploymentState.RUNNING, DeploymentState.LIVE, DeploymentState.STOPPED}:
        raise HTTPException(status_code=409, detail="The app is not deployed")

    def relay():
        try:
            for line in client.stream(f"/apps/{deployment.slug}/logs", {"tail": tail, "follow": "true"}):
                yield f"{line}\n" if line else "\n"
        except DockerTesterError:
            yield "event: error\ndata: log stream unavailable\n\n"

    return StreamingResponse(relay(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


@router.get("/{deployment_id}/alerts")
async def deployment_alerts(
    deployment: Deployment = Depends(get_owned_deployment),
    db=Depends(get_database),
    limit: int = Query(default=50, ge=1, le=200),
):
    """Return recent persisted alert events for an owned deployment."""
    try:
        from apps.backend.models.observability import AlertEvent
    except ImportError:
        from models.observability import AlertEvent

    try:
        with db.session() as s:
            rows = (
                s.query(AlertEvent)
                .filter(AlertEvent.target_id == deployment.id)
                .order_by(AlertEvent.created_at.desc())
                .limit(limit)
                .all()
            )
            return {
                "alerts": [
                    {
                        "id": str(r.id),
                        "target_id": r.target_id,
                        "resource": r.resource,
                        "severity": r.severity,
                        "message": r.message,
                        "current_value": r.current_value,
                        "limit_value": r.limit_value,
                        "acknowledged": r.acknowledged,
                        "created_at": r.created_at.isoformat() if r.created_at else None,
                    }
                    for r in rows
                ]
            }
    except Exception as exc:
        logger.debug("Alerts lookup unavailable for '%s': %s", deployment.id, exc)
        return {"alerts": []}


@router.get(
    "/{deployment_id}/preview-preflight",
    dependencies=[Depends(rate_limited("preview_preflight", lambda: 60, window_seconds=60))],
)
async def get_deployment_preview_preflight(
    request: Request,
    refresh: bool = Query(default=False),
    deployment: Deployment = Depends(get_owned_deployment),
) -> dict[str, Any]:
    """Check whether a verified live deployment allows iframe embedding."""
    dep_result = getattr(deployment, "deployment_result", None)
    target_url = (
        getattr(deployment, "url", None)
        or (dep_result.get("url") if isinstance(dep_result, dict) else None)
    )
    raw_state = getattr(deployment, "state", None)
    state_str = str(raw_state.value if hasattr(raw_state, "value") else raw_state or "")

    updated_val = getattr(deployment, "updated_at", None)
    if hasattr(updated_val, "isoformat"):
        updated_str: str | None = updated_val.isoformat()
    elif updated_val:
        updated_str = str(updated_val)
    else:
        updated_str = None

    dashboard_origin = (
        request.headers.get("origin")
        or request.headers.get("referer")
        or settings.FRONTEND_URL
    )

    result = await check_deployment_preview_preflight(
        deployment_id=deployment.id,
        url=target_url,
        deployment_state=state_str,
        updated_at=updated_str,
        dashboard_origin=dashboard_origin,
        refresh=refresh,
    )
    return result.to_dict()
