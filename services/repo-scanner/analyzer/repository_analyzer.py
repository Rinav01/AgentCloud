"""
repository_analyzer.py
-----------------------
Phase 2: Deployment Readiness Analyzer -- top-level orchestrator.

Pipeline:
  RootDetector -> EvidenceCollector -> [FrontendDetector, BackendDetector]
                                                 |
                                       ComponentClassifier
                                                 |
                               [DatabaseDetector, InfrastructureDetector,
                                EnvironmentDetector]
                                                 |
                                        ReadinessEngine
                                                 |
                                 DeploymentReadinessAnalysis
"""

from __future__ import annotations

import sys
from pathlib import Path

# sys.path bootstrap — makes `python repository_analyzer.py` work without PYTHONPATH
_PACKAGE_PARENT = Path(__file__).resolve().parent.parent
if str(_PACKAGE_PARENT) not in sys.path:
    sys.path.insert(0, str(_PACKAGE_PARENT))

from analyzer.models import (  # noqa: E402
    DeploymentReadinessAnalysis,
    DatabaseInfo,
    InfrastructureOutput,
    DockerfileInfo,
    ComposeInfo,
    ComposeServiceInfo,
    EnvironmentOutput,
    EnvVariableInfo,
    MigrationInfo,
    ReadinessOutput,
    ReadinessIssueInfo,
    ResolutionInfo,
)
from analyzer.component_classifier import ComponentClassifier  # noqa: E402
from analyzer.database_detector import DatabaseDetector  # noqa: E402
from analyzer.infrastructure_detector import InfrastructureDetector  # noqa: E402
from analyzer.environment_detector import EnvironmentDetector  # noqa: E402
from analyzer.readiness_engine import ReadinessEngine  # noqa: E402


# Directories excluded from Docker / env-file scans
_SCAN_EXCLUDES: frozenset[str] = frozenset({
    "node_modules", ".venv", "venv", "env",
    ".git", "dist", "build", ".next", ".cache",
})

# Language map from package manager
_PM_LANGUAGE: dict[str, str] = {
    "pip": "python",
    "npm": "javascript",
    "yarn": "javascript",
    "pnpm": "javascript",
    "bun": "javascript",
    "go": "go",
    "maven": "java",
    "gradle": "java",
    "cargo": "rust",
    "composer": "php",
    "gem": "ruby",
}


class RepositoryAnalyzer:

    def __init__(self, repository_root: Path) -> None:
        self.repository_root = repository_root

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def analyze(self) -> DeploymentReadinessAnalysis:

        repository_name = self.repository_root.name

        # ── 1. Component classification (existing pipeline) ─────────────
        components = ComponentClassifier(self.repository_root).classify()
        components.sort(key=lambda c: c.confidence, reverse=True)

        # Enrich components with language field
        for comp in components:
            if not comp.language and comp.package_manager:
                comp.language = _PM_LANGUAGE.get(comp.package_manager)
            # TypeScript detection from evidence
            if comp.language == "javascript":
                for ev in comp.evidence:
                    val = ev.get("value", "")
                    if ".tsx" in val or ".ts" in val:
                        comp.language = "typescript"
                        break

        # ── 2. Derive top-level type fields ────────────────────────────
        detected_types = {c.type for c in components}
        roots_used = {c.root for c in components}

        if "frontend" in detected_types and "backend" in detected_types:
            application_type = "full_stack"
        elif "frontend" in detected_types:
            application_type = "frontend"
        elif "backend" in detected_types:
            application_type = "backend"
        else:
            application_type = "unknown"

        repository_type = "monorepo" if len(roots_used) > 1 else "single_project"

        # ── 3. Languages ───────────────────────────────────────────────
        languages = self._derive_languages(components)

        # ── 4. Infrastructure (deep) ───────────────────────────────────
        raw_docker = self._raw_docker_paths()
        infra_detector = InfrastructureDetector(
            repo_root=self.repository_root,
            dockerfile_paths=raw_docker["dockerfiles"],
            compose_paths=raw_docker["compose"],
        )
        infra_result = infra_detector.detect()
        infrastructure = self._map_infrastructure(infra_result)

        # ── 5. Database detection ──────────────────────────────────────
        # Use the first backend component's evidence bag if available
        database = DatabaseInfo()
        for comp in components:
            if comp.type == "backend":
                from analyzer.evidence_collector import EvidenceCollector
                comp_root = self.repository_root if comp.root == "." else self.repository_root / comp.root
                bag = EvidenceCollector(comp_root).collect()
                db_result = DatabaseDetector(bag, repo_root=self.repository_root).detect()
                database = self._map_database(db_result)
                break
        else:
            # No backend — try scanning repo root anyway
            from analyzer.evidence_collector import EvidenceCollector
            bag = EvidenceCollector(self.repository_root).collect()
            db_result = DatabaseDetector(bag, repo_root=self.repository_root).detect()
            if db_result.detected:
                database = self._map_database(db_result)

        # ── 6. Environment scanning ────────────────────────────────────
        env_result = EnvironmentDetector(self.repository_root).detect()
        environment = self._map_environment(env_result)

        # ── 7. Assemble intermediate result for readiness engine ────────
        exposed_port = next(
            (int(p) for df in infrastructure.dockerfiles for p in (df.exposed_ports or []) if p),
            None,
        )
        health_endpoint = self._detect_health_endpoint(raw_docker.get("dockerfiles", []))
        for comp in components:
            if exposed_port and (comp.port is None or len(components) == 1):
                comp.port = exposed_port
            if not comp.health_endpoint:
                comp.health_endpoint = health_endpoint

        analysis = DeploymentReadinessAnalysis(
            repository_name=repository_name,
            repository_type=repository_type,
            application_type=application_type,
            languages=languages,
            components=components,
            database=database,
            infrastructure=infrastructure,
            environment=environment,
            health_endpoint=health_endpoint,
        )

        # ── 8. Readiness engine ────────────────────────────────────────
        readiness_report = ReadinessEngine(analysis.model_dump()).evaluate()
        analysis.readiness = self._map_readiness(readiness_report)

        return analysis

    def _detect_health_endpoint(self, dockerfile_paths: list[str]) -> str:
        """Detect actual health route from framework routes/code or Dockerfile HEALTHCHECK, fallback to '/'."""
        # 1. Explicit file-based API routes (Next.js App/Pages router, SvelteKit, etc.)
        route_candidates = [
            ("src/app/api/health/route", "/api/health"),
            ("app/api/health/route", "/api/health"),
            ("src/pages/api/health", "/api/health"),
            ("pages/api/health", "/api/health"),
            ("src/app/api/healthz/route", "/api/healthz"),
            ("app/api/healthz/route", "/api/healthz"),
            ("src/app/healthz/route", "/healthz"),
            ("app/healthz/route", "/healthz"),
            ("src/app/health/route", "/health"),
            ("app/health/route", "/health"),
        ]
        for rel_stem, endpoint in route_candidates:
            for ext in (".ts", ".tsx", ".js", ".jsx", ".mjs"):
                if (self.repository_root / f"{rel_stem}{ext}").is_file():
                    return endpoint

        # 2. Explicit route strings inside source files (FastAPI/Flask/Express)
        import re as _re
        route_re = _re.compile(r"""['"](/api/health|/healthz|/health)['"]""")
        for path in self._iter_repo_files(extra_excludes={"tests", "test", "e2e", "scripts"}):
            if path.suffix.lower() not in {".py", ".ts", ".js", ".go"}:
                continue
            try:
                text = path.read_text(encoding="utf-8", errors="replace")[:32_000]
            except OSError:
                continue
            match = route_re.search(text)
            if match:
                return match.group(1)

        # 3. Dockerfile HEALTHCHECK path
        for rel_df in dockerfile_paths:
            df_path = self.repository_root / rel_df
            if df_path.is_file():
                try:
                    df_text = df_path.read_text(encoding="utf-8", errors="replace")
                    if "HEALTHCHECK" in df_text:
                        hc_match = _re.search(r"HEALTHCHECK[^\n]*?https?://[^/\s]+(/[^\s'\"]*)", df_text)
                        if hc_match:
                            return hc_match.group(1)
                except OSError:
                    pass

        return "/"

    # ------------------------------------------------------------------
    # Language inference (unchanged from v1, extended)
    # ------------------------------------------------------------------

    def _derive_languages(self, components) -> list[str]:
        languages: set[str] = set()
        for component in components:
            pm = component.package_manager
            lang = _PM_LANGUAGE.get(pm or "")
            if lang:
                languages.add(lang)
            if lang == "javascript":
                for ev in component.evidence:
                    val = ev.get("value", "")
                    if ".tsx" in val or ".ts" in val:
                        languages.add("typescript")
        return sorted(languages)

    # ------------------------------------------------------------------
    # Raw docker path scan (feeds InfrastructureDetector)
    # ------------------------------------------------------------------

    def _iter_repo_files(
        self,
        *,
        max_files: int = 5000,
        max_depth: int = 10,
        extra_excludes: set[str] | None = None,
    ):
        import os as _os

        excludes = _SCAN_EXCLUDES | (extra_excludes or set())
        seen = 0
        root_str = str(self.repository_root)
        for dirpath, dirnames, filenames in _os.walk(root_str, followlinks=False):
            rel_dir = Path(dirpath).relative_to(self.repository_root)
            if len(rel_dir.parts) >= max_depth:
                dirnames[:] = []
            else:
                dirnames[:] = [d for d in dirnames if d not in excludes and not d.startswith(".git")]
            for fname in filenames:
                seen += 1
                if seen > max_files:
                    return
                yield Path(dirpath) / fname

    def _raw_docker_paths(self) -> dict[str, list[str]]:
        dockerfiles: list[str] = []
        compose_files: list[str] = []

        for path in self._iter_repo_files():
            try:
                relative = path.relative_to(self.repository_root)
            except ValueError:
                continue
            if path.name == "Dockerfile" or path.name.startswith("Dockerfile."):
                dockerfiles.append(str(relative))
            if path.name in {"docker-compose.yml", "docker-compose.yaml",
                              "compose.yml", "compose.yaml"}:
                compose_files.append(str(relative))

        return {"dockerfiles": dockerfiles, "compose": compose_files}

    # ------------------------------------------------------------------
    # Dataclass → Pydantic model mappers
    # ------------------------------------------------------------------

    def _map_infrastructure(self, r) -> InfrastructureOutput:
        dockerfiles = [
            DockerfileInfo(
                path=d.path,
                base_image=d.base_image,
                stages=d.stages,
                exposed_ports=d.exposed_ports,
                build_args=d.build_args,
                has_healthcheck=d.has_healthcheck,
            )
            for d in r.dockerfiles
        ]
        compose_files = [
            ComposeInfo(
                path=c.path,
                services=[
                    ComposeServiceInfo(
                        name=s.name,
                        image=s.image,
                        build_context=s.build_context,
                        ports=s.ports,
                        volumes=s.volumes,
                        depends_on=s.depends_on,
                        environment_keys=s.environment_keys,
                    )
                    for s in c.services
                ],
                named_volumes=c.named_volumes,
                networks=c.networks,
            )
            for c in r.compose_files
        ]
        return InfrastructureOutput(
            dockerfile_detected=r.dockerfile_detected,
            dockerfile_status=r.dockerfile_status,
            dockerfile_required=r.dockerfile_required,
            dockerfiles=dockerfiles,
            compose_detected=r.compose_detected,
            compose_status=r.compose_status,
            compose_required=r.compose_required,
            compose_files=compose_files,
            nginx_detected=r.nginx_detected,
            nginx_ports=r.nginx_ports,
            procfile_detected=r.procfile_detected,
            procfile_dyno_types=r.procfile_dyno_types,
        )

    def _map_database(self, r) -> DatabaseInfo:
        return DatabaseInfo(
            detected=r.detected,
            engine=r.engine,
            engine_display=r.engine_display,
            orm=r.orm,
            orm_display=r.orm_display,
            migrations=MigrationInfo(
                detected=r.migrations.detected,
                tool=r.migrations.tool,
                tool_display=r.migrations.tool_display,
                path=r.migrations.path,
            ),
            schema_source=r.schema_source,
            evidence=r.evidence,
        )

    def _map_environment(self, r) -> EnvironmentOutput:
        return EnvironmentOutput(
            files=r.files,
            has_example=r.has_example,
            required_variables=[
                EnvVariableInfo(
                    key=v.key,
                    category=v.category,
                    secret=v.secret,
                    auto_generatable=getattr(v, "auto_generatable", False),
                    provided=v.provided,
                    default=v.default,
                    sources=v.sources,
                )
                for v in r.required_variables
            ],
            missing_secrets=r.missing_secrets,
            auto_generated_secrets=getattr(r, "auto_generated_secrets", []),
        )

    def _map_readiness(self, r) -> ReadinessOutput:
        return ReadinessOutput(
            deployment_ready=r.deployment_ready,
            status=r.status,
            blocking_count=r.blocking_count,
            warning_count=r.warning_count,
            checklist=getattr(r, "checklist", []),
            issues=[
                ReadinessIssueInfo(
                    id=i.id,
                    severity=i.severity,
                    deployment_blocking=i.deployment_blocking,
                    component=i.component,
                    message=i.message,
                    resolution=ResolutionInfo(
                        type=i.resolution.type,
                        agent_allowed=i.resolution.agent_allowed,
                        target_path=i.resolution.target_path,
                        actions=i.resolution.actions,
                        description=i.resolution.description,
                    ),
                )
                for i in r.issues
            ],
        )


# ---------------------------------------------------------------------------
# CLI entry point
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    import json

    _USAGE = (
        "Usage:\n"
        "  python -m analyzer.repository_analyzer <path_to_repository>\n"
        "  python /opt/agentcloud/analyzer/repository_analyzer.py <path_to_repository>\n"
        "\n"
        "Output:\n"
        "  Prints a Deployment Readiness Analysis JSON object."
    )

    if len(sys.argv) < 2 or sys.argv[1] in ("-h", "--help"):
        print(_USAGE)
        sys.exit(0 if sys.argv[1:] and sys.argv[1] in ("-h", "--help") else 1)

    repo_path = Path(sys.argv[1]).resolve()
    if not repo_path.exists() or not repo_path.is_dir():
        print(f"Error: '{sys.argv[1]}' is not a valid directory.", file=sys.stderr)
        print(_USAGE, file=sys.stderr)
        sys.exit(1)

    analyzer = RepositoryAnalyzer(repo_path)
    result = analyzer.analyze()
    print(json.dumps(result.model_dump(), indent=2, default=str))
