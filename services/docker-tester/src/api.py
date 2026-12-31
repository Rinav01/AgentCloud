"""docker-tester API: the only AgentCloud service with access to the Docker socket.

Every route except ``/healthz`` requires ``Authorization: Bearer $DOCKER_TESTER_TOKEN``.
The Traefik route feed uses its own ``TRAEFIK_PROVIDER_TOKEN`` because Traefik's HTTP
provider can only be pointed at a URL.
"""

from __future__ import annotations

import hmac
import logging
import threading
import asyncio
from contextlib import asynccontextmanager
from typing import Any

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query, Request
from fastapi.responses import JSONResponse, PlainTextResponse, StreamingResponse
from pydantic import BaseModel, Field

from app_inspector import AppInspector
from app_runtime import AppDeployer, AppTester, DatabaseProvisioner, reconcile_orphans
from auth import require_service_token
from builder import BuildRequestError, ImageBuilder
from observability_routes import router as observability_router
from sandbox.config import SandboxConfig
from sandbox.exceptions import MaxSandboxesExceededError, SandboxNotFoundError
from sandbox.manager import SandboxManager
from server_observability import ServerObservabilityStore
from settings import TesterSettings, settings as default_settings
from workspaces import WorkspaceError, WorkspaceService

logger = logging.getLogger("agentcloud.docker_tester.api")


# ---------------------------------------------------------------------------
# Request models
# ---------------------------------------------------------------------------

class WorkspaceCreate(BaseModel):
    repo_full_name: str
    clone_url: str
    ref: str | None = None
    github_token: str = Field(default="", repr=False)


class ExecRequest(BaseModel):
    argv: list[str] = Field(..., min_length=1)
    timeout: int = Field(default=60, ge=1, le=600)
    workdir: str | None = None


class FileWrite(BaseModel):
    path: str
    content: str


class BuildRequest(BaseModel):
    deployment_id: str = Field(..., pattern=r"^[a-z0-9-]{1,64}$")
    commit_sha: str = Field(default="latest", pattern=r"^[A-Za-z0-9._-]{1,64}$")
    context: str = "."
    dockerfile: str = "Dockerfile"
    low_memory_mode: bool = False


class AppTestRequest(BaseModel):
    image: str = Field(..., pattern=r"^agentcloud/app-[a-z0-9-]{1,64}:[A-Za-z0-9._-]{1,64}$")
    deployment_id: str = ""
    env: dict[str, str] = Field(default_factory=dict, repr=False)
    port: int | None = Field(default=None, ge=1, le=65535)
    exposed_ports: list[int] = Field(default_factory=list)
    test_command: str | None = None
    health_endpoint: str | None = None
    db_network: str | None = None


class DeployRequest(BaseModel):
    image: str = Field(..., pattern=r"^agentcloud/app-[a-z0-9-]{1,64}:[A-Za-z0-9._-]{1,64}$")
    slug: str
    port: int = Field(..., ge=1, le=65535)
    deployment_id: str = ""
    env: dict[str, str] = Field(default_factory=dict, repr=False)
    tenant_id: str | None = None
    db_network: str | None = None
    startup_timeout_seconds: float | None = Field(default=None, ge=1, le=600)
    health_endpoint: str | None = None


class IdlePolicyRequest(BaseModel):
    enabled: bool


class ProvisionDatabaseRequest(BaseModel):
    deployment_id: str = Field(..., pattern=r"^[a-z0-9-]{1,64}$")
    db_name: str = "app"


class MigrateDatabaseRequest(BaseModel):
    deployment_id: str = Field(..., pattern=r"^[a-z0-9-]{1,64}$")
    image: str = Field(..., pattern=r"^agentcloud/app-[a-z0-9-]{1,64}:[A-Za-z0-9._-]{1,64}$")
    database_url: str = Field(..., repr=False)
    db_network: str | None = None
    seed_command: str | None = None
    run_seed: bool = True


# ---------------------------------------------------------------------------
# App factory
# ---------------------------------------------------------------------------

def _docker_client_provider():
    lock = threading.Lock()
    holder: dict[str, Any] = {}

    def provider():
        with lock:
            if "client" not in holder:
                import docker

                holder["client"] = docker.from_env()
            return holder["client"]

    return provider


def create_app(
    settings: TesterSettings | None = None,
    manager: SandboxManager | None = None,
    client_provider=None,
    reconcile_on_startup: bool = True,
) -> FastAPI:
    settings = settings or default_settings
    client_provider = client_provider or _docker_client_provider()
    manager = manager or SandboxManager(
        default_config=SandboxConfig(
            base_image=settings.sandbox_image,
            workspace_root=settings.workspace_root,
            max_concurrent_sandboxes=settings.max_concurrent_sandboxes,
            memory_limit=settings.sandbox_memory_limit,
            run_as_user=settings.sandbox_run_as_user,
        )
    )

    server_obs = ServerObservabilityStore(client_provider)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if reconcile_on_startup:
            try:
                report = reconcile_orphans(client_provider(), settings.workspace_root)
                logger.info("startup reconciliation", extra={"report": report})
            except Exception as exc:  # Docker not reachable yet; /readyz will report it
                logger.warning("startup reconciliation skipped: %s", exc)
        if reconcile_on_startup:
            try:
                logger.info("startup edge repair: %s", app.state.deployer.repair_networks())
            except Exception as exc:
                logger.warning("startup edge repair skipped: %s", exc)
        try:
            server_obs.start()
        except Exception as exc:
            logger.warning("failed to start server observability sampler: %s", exc)

        async def _edge_heal_loop() -> None:
            # Recreating app-router (or any compose edge container) drops its tenant-network
            # attachments; re-attach + re-register routes every 30s so no manual step is ever needed.
            while True:
                await asyncio.sleep(30)
                try:
                    report = await asyncio.to_thread(app.state.deployer.repair_networks)
                    if report["healed_networks"] or report["router_attached"]:
                        logger.warning("edge self-heal: %s", report)
                except Exception as exc:
                    logger.debug("edge self-heal skipped: %s", exc)

        heal_task = asyncio.create_task(_edge_heal_loop()) if reconcile_on_startup else None
        yield
        if heal_task:
            heal_task.cancel()
        server_obs.stop()

    app = FastAPI(title="AgentCloud docker-tester", lifespan=lifespan)
    app.state.settings = settings
    app.state.manager = manager
    app.state.workspaces = WorkspaceService(manager, settings)
    app.state.builder = ImageBuilder(client_provider, settings, manager.get_observability_store())
    app.state.tester = AppTester(client_provider, settings)
    app.state.deployer = AppDeployer(client_provider, settings)
    app.state.databases = DatabaseProvisioner(client_provider, settings)
    app.state.inspector = AppInspector(client_provider)
    app.state.server_observability = server_obs
    app.state.client_provider = client_provider

    @app.exception_handler(SandboxNotFoundError)
    async def _not_found(_: Request, exc: SandboxNotFoundError):
        return JSONResponse(status_code=404, content={"detail": str(exc)})

    @app.exception_handler(WorkspaceError)
    async def _workspace_error(_: Request, exc: WorkspaceError):
        return JSONResponse(status_code=exc.status_code, content={"detail": str(exc)})

    @app.exception_handler(MaxSandboxesExceededError)
    async def _capacity(_: Request, exc: MaxSandboxesExceededError):
        return JSONResponse(status_code=429, content={"detail": str(exc)})

    @app.exception_handler(BuildRequestError)
    async def _bad_build(_: Request, exc: BuildRequestError):
        return JSONResponse(status_code=400, content={"detail": str(exc)})

    @app.exception_handler(LookupError)
    async def _lookup(_: Request, exc: LookupError):
        return JSONResponse(status_code=404, content={"detail": str(exc)})

    @app.get("/healthz")
    def healthz() -> dict[str, str]:
        return {"status": "ok"}

    app.include_router(_build_router())
    app.include_router(observability_router)
    return app


def _build_router() -> APIRouter:
    router = APIRouter(dependencies=[Depends(require_service_token)])

    def ws(request: Request) -> WorkspaceService:
        return request.app.state.workspaces

    @router.get("/readyz")
    def readyz(request: Request) -> dict[str, Any]:
        try:
            request.app.state.client_provider().ping()
        except Exception:
            raise HTTPException(status_code=503, detail="Docker daemon unreachable")
        return {"status": "ready", "active_sandboxes": request.app.state.manager.active_sandboxes_count}

    # -- Workspaces ---------------------------------------------------------

    @router.get("/workspaces")
    def list_workspaces(request: Request) -> dict[str, Any]:
        manager: SandboxManager = request.app.state.manager
        return {"workspaces": manager.list_sandboxes_info()}

    @router.post("/workspaces/reap")
    def reap_workspaces(request: Request, idle_seconds: int = Query(default=300, ge=0, le=86400)) -> dict[str, Any]:
        manager: SandboxManager = request.app.state.manager
        cleaned = manager.cleanup_stale_sandboxes(idle_ttl_seconds=float(idle_seconds))
        return {"cleaned": cleaned, "active_sandboxes": manager.active_sandboxes_count}

    @router.post("/workspaces", status_code=201)
    def create_workspace(body: WorkspaceCreate, request: Request) -> dict[str, Any]:
        return ws(request).create(body.repo_full_name, body.clone_url, body.ref, body.github_token)

    @router.post("/workspaces/{sandbox_id}/analyze")
    def analyze_workspace(sandbox_id: str, request: Request) -> dict[str, Any]:
        return ws(request).analyze(sandbox_id)

    @router.post("/workspaces/{sandbox_id}/exec")
    def exec_in_workspace(sandbox_id: str, body: ExecRequest, request: Request) -> dict[str, Any]:
        return ws(request).exec(sandbox_id, body.argv, body.timeout, body.workdir)

    @router.get("/workspaces/{sandbox_id}/files")
    def read_file(sandbox_id: str, request: Request, path: str = Query(...), max_bytes: int = Query(default=512_000, ge=1, le=2_000_000)) -> dict[str, Any]:
        return ws(request).read_file(sandbox_id, path, max_bytes)

    @router.put("/workspaces/{sandbox_id}/files")
    def write_file(sandbox_id: str, body: FileWrite, request: Request) -> dict[str, Any]:
        return ws(request).write_file(sandbox_id, body.path, body.content)

    @router.delete("/workspaces/{sandbox_id}/files")
    def delete_file(sandbox_id: str, request: Request, path: str = Query(...)) -> dict[str, Any]:
        return ws(request).delete_file(sandbox_id, path)

    @router.get("/workspaces/{sandbox_id}/diff")
    def workspace_diff(sandbox_id: str, request: Request) -> dict[str, Any]:
        return ws(request).diff(sandbox_id)

    @router.get("/workspaces/{sandbox_id}/changes")
    def workspace_changes(sandbox_id: str, request: Request) -> dict[str, Any]:
        return {"changes": ws(request).changes(sandbox_id)}

    @router.post("/workspaces/{sandbox_id}/build")
    def build_image(sandbox_id: str, body: BuildRequest, request: Request) -> dict[str, Any]:
        manager: SandboxManager = request.app.state.manager
        if not manager.owns(sandbox_id):
            raise SandboxNotFoundError(f"Workspace '{sandbox_id}' not found.")
        tag = f"agentcloud/app-{body.deployment_id}:{body.commit_sha[:12].lower()}"
        return request.app.state.builder.build(
            repo_root=manager.get_workspace_path(sandbox_id) / "repository",
            context=body.context,
            dockerfile=body.dockerfile,
            tag=tag,
            log_key=sandbox_id,
            labels={"agentcloud.deployment.id": body.deployment_id},
            low_memory_mode=body.low_memory_mode,
        )

    @router.get("/workspaces/{sandbox_id}/build/logs")
    def build_logs(sandbox_id: str, request: Request, offset: int = Query(default=0, ge=0)) -> dict[str, Any]:
        manager: SandboxManager = request.app.state.manager
        if not manager.owns(sandbox_id):
            raise SandboxNotFoundError(f"Workspace '{sandbox_id}' not found.")
        return request.app.state.builder.get_build_logs(sandbox_id, offset=offset)

    @router.delete("/workspaces/{sandbox_id}")
    def delete_workspace(sandbox_id: str, request: Request) -> dict[str, str]:
        ws(request).delete(sandbox_id)
        return {"status": "deleted", "sandbox_id": sandbox_id}

    @router.delete("/sandboxes/{sandbox_id}")
    def cleanup_sandbox(sandbox_id: str, request: Request) -> dict[str, str]:
        manager: SandboxManager = request.app.state.manager
        if not manager.owns(sandbox_id):
            return {"status": "skipped", "message": "Sandbox already cleaned or not found"}
        manager.destroy_sandbox(sandbox_id)
        return {"status": "success", "message": "Sandbox destroyed"}

    # -- Test & deploy ------------------------------------------------------

    @router.post("/test")
    def run_test(body: AppTestRequest, request: Request) -> dict[str, Any]:
        try:
            return request.app.state.tester.run(
                image=body.image,
                env=body.env,
                port=body.port,
                exposed_ports=body.exposed_ports,
                test_command=body.test_command,
                deployment_id=body.deployment_id,
                health_endpoint=body.health_endpoint,
                db_network=body.db_network,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @router.post("/deploy")
    def run_deploy(body: DeployRequest, request: Request) -> Any:
        from app_runtime import ReplacementStartupError

        try:
            return request.app.state.deployer.deploy(
                slug=body.slug,
                image=body.image,
                port=body.port,
                env=body.env,
                deployment_id=body.deployment_id,
                tenant_id=body.tenant_id,
                db_network=body.db_network,
                startup_timeout_seconds=body.startup_timeout_seconds,
                health_endpoint=body.health_endpoint,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        except ReplacementStartupError as exc:
            return JSONResponse(
                status_code=503,
                content={
                    "error": "REPLACEMENT_STARTUP_FAILED",
                    "detail": exc.detail,
                    "container_logs": exc.container_logs,
                    "exit_code": exc.exit_code,
                    "timed_out": exc.timed_out,
                    "previous_revision_kept": exc.previous_revision_kept,
                },
            )
        except Exception as exc:
            return JSONResponse(
                status_code=500,
                content={
                    "error": "DEPLOY_INTERNAL_ERROR",
                    "detail": str(exc),
                    "container_logs": "",
                    "previous_revision_kept": True,
                },
            )

    @router.post("/databases/provision")
    def provision_database(body: ProvisionDatabaseRequest, request: Request) -> dict[str, Any]:
        try:
            return request.app.state.databases.provision(body.deployment_id, db_name=body.db_name)
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc))

    @router.post("/databases/migrate")
    def migrate_database(body: MigrateDatabaseRequest, request: Request) -> dict[str, Any]:
        try:
            return request.app.state.databases.migrate(
                deployment_id=body.deployment_id,
                image=body.image,
                database_url=body.database_url,
                db_network=body.db_network,
                seed_command=body.seed_command,
                run_seed=body.run_seed,
            )
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc))

    @router.delete("/databases/{deployment_id}")
    def delete_database(deployment_id: str, request: Request) -> dict[str, Any]:
        return request.app.state.databases.cleanup(deployment_id)

    @router.get("/apps")
    def list_apps(request: Request) -> dict[str, Any]:
        return {"apps": request.app.state.deployer.list_apps()}

    @router.post("/apps/repair-networks")
    def repair_networks(request: Request) -> dict[str, Any]:
        return request.app.state.deployer.repair_networks()

    @router.post("/apps/{slug}/stop")
    def stop_app(slug: str, request: Request) -> dict[str, Any]:
        return request.app.state.deployer.stop(slug)

    @router.post("/apps/{slug}/sleep")
    def sleep_app(slug: str, request: Request) -> dict[str, Any]:
        return request.app.state.deployer.sleep(slug)

    @router.put("/apps/{slug}/idle-policy")
    def set_idle_policy(slug: str, body: IdlePolicyRequest, request: Request) -> dict[str, Any]:
        return request.app.state.deployer.set_idle_policy(slug, body.enabled)

    @router.post("/apps/{slug}/rollback")
    def rollback_app(slug: str, body: dict[str, Any], request: Request) -> dict[str, Any]:
        try:
            return request.app.state.deployer.rollback(
                slug=slug,
                previous_image=str(body["previous_image"]),
                port=int(body["port"]),
                env=body.get("env"),
                deployment_id=str(body["deployment_id"]),
                tenant_id=body.get("tenant_id"),
                db_network=body.get("db_network"),
            )
        except (KeyError, ValueError) as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @router.post("/apps/{slug}/start")
    def start_app(slug: str, request: Request) -> dict[str, Any]:
        return request.app.state.deployer.start(slug)

    @router.delete("/apps/{slug}")
    def delete_app(slug: str, request: Request, remove_image: bool = True) -> dict[str, Any]:
        try:
            return request.app.state.deployer.remove(slug, remove_image=remove_image)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @router.get("/apps/{slug}/logs")
    def app_logs(slug: str, request: Request, tail: int = Query(default=200, ge=1, le=5000), follow: bool = False):
        deployer: AppDeployer = request.app.state.deployer
        if not follow:
            return PlainTextResponse(deployer.logs(slug, tail))
        stream = deployer.follow_logs(slug, tail)

        def _sse():
            for chunk in stream:
                for line in chunk.decode("utf-8", errors="replace").splitlines():
                    yield f"data: {line}\n\n"

        return StreamingResponse(_sse(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})

    @router.get("/apps/{target_id}/inspect")
    def inspect_app(
        target_id: str,
        request: Request,
        repo_name: str | None = Query(default=None),
        public_url: str = Query(default=""),
        health_endpoint: str | None = Query(default=None),
    ) -> dict[str, Any]:
        result = request.app.state.inspector.inspect(
            target_id, repo_name=repo_name, public_url=public_url, health_endpoint=health_endpoint
        )
        if result is None:
            raise HTTPException(status_code=404, detail=f"App container for '{target_id}' not found")
        return result

    @router.get("/apps/{target_id}/metrics")
    def app_metrics(
        target_id: str,
        request: Request,
        repo_name: str | None = Query(default=None),
        limit: int = Query(default=50, ge=1, le=200),
    ) -> dict[str, Any]:
        history = request.app.state.inspector.metrics_history(target_id, repo_name=repo_name, limit=limit)
        if history is None:
            raise HTTPException(status_code=404, detail=f"App container for '{target_id}' not running")
        return {"history": history}

    @router.get("/apps/{target_id}/processes")
    def app_processes(
        target_id: str,
        request: Request,
        repo_name: str | None = Query(default=None),
    ) -> dict[str, Any]:
        procs = request.app.state.inspector.processes(target_id, repo_name=repo_name)
        if procs is None:
            raise HTTPException(status_code=404, detail=f"App container for '{target_id}' not running")
        return {"processes": procs}

    @router.get("/apps/{target_id}/security")
    def app_security(
        target_id: str,
        request: Request,
        repo_name: str | None = Query(default=None),
    ) -> dict[str, Any]:
        controls = request.app.state.inspector.security_controls(target_id, repo_name=repo_name)
        if controls is None:
            raise HTTPException(status_code=404, detail=f"App container for '{target_id}' not found")
        return {"controls": controls}

    # -- Server & Multi-Component Deployment Observability ------------------

    @router.get("/metrics/server")
    def get_server_metrics(
        request: Request,
        history: bool = Query(default=True),
        limit: int = Query(default=60, ge=1, le=200),
    ) -> dict[str, Any]:
        store: ServerObservabilityStore = getattr(request.app.state, "server_observability", None)
        if not store:
            raise HTTPException(status_code=503, detail="Server observability store not initialized")
        if history:
            return store.get_history(limit=limit)
        return store.get_snapshot()

    @router.get("/metrics/components")
    def get_components_metrics(request: Request) -> dict[str, Any]:
        store: ServerObservabilityStore = getattr(request.app.state, "server_observability", None)
        if not store:
            raise HTTPException(status_code=503, detail="Server observability store not initialized")
        return store.get_snapshot()

    @router.get("/metrics/components/{name}/processes")
    def get_component_processes(name: str, request: Request) -> dict[str, Any]:
        store: ServerObservabilityStore = getattr(request.app.state, "server_observability", None)
        if not store:
            raise HTTPException(status_code=503, detail="Server observability store not initialized")
        return {"name": name, "processes": store.get_component_processes(name)}

    return router


app = create_app()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=9999)
