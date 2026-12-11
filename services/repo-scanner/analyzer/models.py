"""
models.py
---------
Pydantic models for the full Deployment Readiness Analysis output.

Schema hierarchy:
  DeploymentReadinessAnalysis   ← top-level result
    .components                 list[ComponentInfo]
    .database                   DatabaseInfo
    .infrastructure             InfrastructureOutput
    .environment                EnvironmentOutput
    .readiness                  ReadinessOutput

Back-compat: .frontend and .backend properties are preserved.
"""

from typing import Optional, Any
from pydantic import BaseModel, Field, computed_field


# ---------------------------------------------------------------------------
# Existing component models (unchanged)
# ---------------------------------------------------------------------------

class ComponentInfo(BaseModel):
    """
    A single detected application component within the repository.

    Attributes
    ----------
    type : str
        Component category: "frontend" | "backend" | "worker" | "cli".
    root : str
        Path to the component root relative to the repository root.
        "." means the component lives at the repository root itself.
    framework : str | None
        Detected framework name (e.g. "React", "FastAPI").
    language : str | None
        Primary language (e.g. "python", "typescript").
    package_manager : str | None
        Detected package manager (e.g. "npm", "pip", "go").
    build_command : str | None
        Build script extracted from the manifest.
    start_command : str | None
        Start/dev script extracted from the manifest.
    port : int | None
        Port the component binds to, if detectable.
    confidence : float
        Detection confidence in [0, 1].
    score : float
        Raw additive evidence score before normalisation.
    evidence : list[dict]
        Serialised DetectionEvidence objects explaining the classification.
    """

    type: str
    root: str = "."
    framework: Optional[str] = None
    language: Optional[str] = None
    package_manager: Optional[str] = None
    build_command: Optional[str] = None
    start_command: Optional[str] = None
    port: Optional[int] = None
    health_endpoint: Optional[str] = None
    confidence: float = 0.0
    score: float = 0.0
    evidence: list[dict] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Infrastructure models
# ---------------------------------------------------------------------------

class DockerfileInfo(BaseModel):
    path: str
    base_image: Optional[str] = None
    stages: int = 1
    exposed_ports: list[int] = Field(default_factory=list)
    build_args: list[str] = Field(default_factory=list)
    has_healthcheck: bool = False


class ComposeServiceInfo(BaseModel):
    name: str
    image: Optional[str] = None
    build_context: Optional[str] = None
    ports: list[str] = Field(default_factory=list)
    volumes: list[str] = Field(default_factory=list)
    depends_on: list[str] = Field(default_factory=list)
    environment_keys: list[str] = Field(default_factory=list)


class ComposeInfo(BaseModel):
    path: str
    services: list[ComposeServiceInfo] = Field(default_factory=list)
    named_volumes: list[str] = Field(default_factory=list)
    networks: list[str] = Field(default_factory=list)


class InfrastructureOutput(BaseModel):
    dockerfile_detected: bool = False
    dockerfile_status: str = "missing"     # "present" | "missing"
    dockerfile_required: bool = True
    dockerfiles: list[DockerfileInfo] = Field(default_factory=list)

    compose_detected: bool = False
    compose_status: str = "optional"
    compose_required: bool = False
    compose_files: list[ComposeInfo] = Field(default_factory=list)

    nginx_detected: bool = False
    nginx_ports: list[int] = Field(default_factory=list)

    procfile_detected: bool = False
    procfile_dyno_types: list[str] = Field(default_factory=list)


# Legacy DockerInfo — kept for back-compat
class DockerInfo(BaseModel):
    dockerfile: bool = False
    compose: bool = False
    dockerfile_paths: list[str] = Field(default_factory=list)
    compose_paths: list[str] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Database models
# ---------------------------------------------------------------------------

class MigrationInfo(BaseModel):
    detected: bool = False
    tool: Optional[str] = None
    tool_display: Optional[str] = None
    path: Optional[str] = None


class DatabaseInfo(BaseModel):
    detected: bool = False
    engine: Optional[str] = None
    engine_display: Optional[str] = None
    orm: Optional[str] = None
    orm_display: Optional[str] = None
    migrations: MigrationInfo = Field(default_factory=MigrationInfo)
    schema_source: Optional[str] = None
    evidence: list[str] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Environment models
# ---------------------------------------------------------------------------

class EnvVariableInfo(BaseModel):
    key: str
    category: str = "config"
    secret: bool = False
    auto_generatable: bool = False
    provided: bool = False
    default: Optional[str] = None
    sources: list[str] = Field(default_factory=list)


class EnvironmentOutput(BaseModel):
    files: list[str] = Field(default_factory=list)
    has_example: bool = False
    required_variables: list[EnvVariableInfo] = Field(default_factory=list)
    missing_secrets: list[str] = Field(default_factory=list)
    auto_generated_secrets: list[str] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Readiness models
# ---------------------------------------------------------------------------

class ResolutionInfo(BaseModel):
    type: str
    agent_allowed: bool = False
    target_path: Optional[str] = None
    actions: list[str] = Field(default_factory=list)
    description: Optional[str] = None


class ReadinessIssueInfo(BaseModel):
    id: str
    severity: str                   # "error" | "warning" | "info"
    deployment_blocking: bool
    component: str
    message: str
    resolution: ResolutionInfo


class ReadinessOutput(BaseModel):
    deployment_ready: bool = False
    status: str = "unknown"         # "ready" | "blocked" | "warnings_only"
    blocking_count: int = 0
    warning_count: int = 0
    issues: list[ReadinessIssueInfo] = Field(default_factory=list)
    checklist: list[dict[str, Any]] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Top-level analysis model
# ---------------------------------------------------------------------------

class DeploymentReadinessAnalysis(BaseModel):
    """
    Full Deployment Readiness Analysis output.

    This is the Phase 2 replacement for RepositoryAnalysis.
    All fields match the standardised schema from the spec.
    """

    repository_name: str

    repository_type: str = "single_project"
    # "single_project" | "monorepo"

    application_type: str = "unknown"
    # "frontend" | "backend" | "full_stack" | "unknown"

    languages: list[str] = Field(default_factory=list)

    components: list[ComponentInfo] = Field(default_factory=list)

    database: DatabaseInfo = Field(default_factory=DatabaseInfo)

    infrastructure: InfrastructureOutput = Field(default_factory=InfrastructureOutput)

    environment: EnvironmentOutput = Field(default_factory=EnvironmentOutput)

    health_endpoint: Optional[str] = None

    readiness: ReadinessOutput = Field(default_factory=ReadinessOutput)

    # ------------------------------------------------------------------
    # Back-compat properties
    # ------------------------------------------------------------------

    @property
    def frontend(self) -> dict[str, Any]:
        fe = next((c for c in self.components if c.type == "frontend"), None)
        if fe is None:
            return {"detected": False}
        return {
            "detected": True,
            "framework": fe.framework,
            "language": fe.language,
            "root": fe.root,
            "package_manager": fe.package_manager,
            "build_command": fe.build_command,
            "start_command": fe.start_command,
            "port": fe.port,
        }

    @property
    def backend(self) -> dict[str, Any]:
        be = next((c for c in self.components if c.type == "backend"), None)
        if be is None:
            return {"detected": False}
        return {
            "detected": True,
            "framework": be.framework,
            "language": be.language,
            "root": be.root,
            "package_manager": be.package_manager,
            "start_command": be.start_command,
            "port": be.port,
        }

    # Back-compat: legacy docker field
    @property
    def docker(self) -> DockerInfo:
        infra = self.infrastructure
        return DockerInfo(
            dockerfile=infra.dockerfile_detected,
            compose=infra.compose_detected,
            dockerfile_paths=[d.path for d in infra.dockerfiles],
            compose_paths=[c.path for c in infra.compose_files],
        )

    # Back-compat: legacy environment_files field
    @property
    def environment_files(self) -> list[str]:
        return self.environment.files


# ---------------------------------------------------------------------------
# Legacy alias — keeps existing code that imports RepositoryAnalysis working
# ---------------------------------------------------------------------------
RepositoryAnalysis = DeploymentReadinessAnalysis
