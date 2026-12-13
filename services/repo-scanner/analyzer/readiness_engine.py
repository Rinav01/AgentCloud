"""
readiness_engine.py
-------------------
Produces a structured ReadinessReport from the complete analysis output.

The engine applies a deterministic rule set to decide:
  - Whether deployment is blocked
  - Which issues must be resolved before deploying (severity=error)
  - Which issues are warnings (severity=warning)
  - For each issue: whether the agent can auto-fix it or needs user input

Issue IDs are stable strings (e.g. "DOCKERFILE_MISSING") so the frontend
and agent can act on them programmatically.

Resolution types
----------------
  "auto_generate"         — Agent can create the file without user input
  "user_input_required"   — Needs a secret / credential from the user
  "user_choice"           — Multiple options, user must pick one
  "manual_fix"            — Agent guidance only, user must apply
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional, Any


# ---------------------------------------------------------------------------
# Result dataclasses
# ---------------------------------------------------------------------------

@dataclass
class Resolution:
    type: str                          # "auto_generate" | "user_input_required" | …
    agent_allowed: bool = False
    target_path: Optional[str] = None  # For auto_generate
    actions: list[str] = field(default_factory=list)
    description: Optional[str] = None


@dataclass
class ReadinessIssue:
    id: str                            # Stable issue code, e.g. "DOCKERFILE_MISSING"
    severity: str                      # "error" | "warning" | "info"
    deployment_blocking: bool
    component: str                     # "backend" | "frontend" | "database" | "environment" | "infrastructure"
    message: str
    resolution: Resolution


@dataclass
class ReadinessReport:
    deployment_ready: bool
    status: str                        # "ready" | "blocked" | "warnings_only"
    blocking_count: int
    warning_count: int
    issues: list[ReadinessIssue] = field(default_factory=list)
    checklist: list[dict[str, Any]] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "deployment_ready": self.deployment_ready,
            "status": self.status,
            "blocking_count": self.blocking_count,
            "warning_count": self.warning_count,
            "issues": [_issue_to_dict(i) for i in self.issues],
            "checklist": self.checklist,
        }


def _issue_to_dict(issue: ReadinessIssue) -> dict[str, Any]:
    return {
        "id": issue.id,
        "severity": issue.severity,
        "deployment_blocking": issue.deployment_blocking,
        "component": issue.component,
        "message": issue.message,
        "resolution": {
            "type": issue.resolution.type,
            "agent_allowed": issue.resolution.agent_allowed,
            **({"target_path": issue.resolution.target_path}
               if issue.resolution.target_path else {}),
            **({"actions": issue.resolution.actions}
               if issue.resolution.actions else {}),
            **({"description": issue.resolution.description}
               if issue.resolution.description else {}),
        },
    }


# ---------------------------------------------------------------------------
# Engine
# ---------------------------------------------------------------------------

class ReadinessEngine:
    """
    Apply rules to a full analysis payload and produce a ReadinessReport.

    Parameters
    ----------
    analysis : dict
        The full model_dump() output of DeploymentReadinessAnalysis.
    """

    def __init__(self, analysis: dict[str, Any]) -> None:
        self.analysis = analysis

    def evaluate(self) -> ReadinessReport:
        issues: list[ReadinessIssue] = []

        self._check_infrastructure(issues)
        self._check_components(issues)
        self._check_database(issues)
        self._check_environment(issues)

        blocking = [i for i in issues if i.deployment_blocking]
        warnings = [i for i in issues if not i.deployment_blocking and i.severity == "warning"]

        if blocking:
            status = "blocked"
            ready = False
        elif warnings:
            status = "warnings_only"
            ready = True
        else:
            status = "ready"
            ready = True

        return ReadinessReport(
            deployment_ready=ready,
            status=status,
            blocking_count=len(blocking),
            warning_count=len(warnings),
            issues=issues,
            checklist=build_readiness_checklist(self.analysis, issues),
        )

    # ------------------------------------------------------------------
    # Infrastructure rules
    # ------------------------------------------------------------------

    def _check_infrastructure(self, issues: list[ReadinessIssue]) -> None:
        infra = self.analysis.get("infrastructure", {})
        components = self.analysis.get("components", [])
        application_type = self.analysis.get("application_type", "unknown")

        # ── RULE: Dockerfile missing ──────────────────────────────────
        if not infra.get("dockerfile_detected", False):
            # Pure frontend SPAs (React/Vite/Vue/Angular) compile to static assets and do not require
            # a user-authored Dockerfile; AgentCloud containerizes them automatically at build time.
            is_frontend_only = application_type == "frontend"
            if application_type in ("backend", "full_stack"):
                be = next((c for c in components if c.get("type") == "backend"), None)
                framework = (be or {}).get("framework", "application")
                component_root = (be or {}).get("root", ".")
                target = f"{component_root}/Dockerfile" if component_root != "." else "Dockerfile"
                msg = f"No Dockerfile found for {framework} backend."
            elif is_frontend_only:
                fe = next((c for c in components if c.get("type") == "frontend"), None)
                framework = (fe or {}).get("framework", "application")
                component_root = (fe or {}).get("root", ".")
                target = f"{component_root}/Dockerfile" if component_root != "." else "Dockerfile"
                msg = f"No Dockerfile in {framework} frontend (optional — AgentCloud auto-containerizes static/frontend builds)."
            else:
                target = "Dockerfile"
                msg = "No Dockerfile found."

            issues.append(ReadinessIssue(
                id="DOCKERFILE_MISSING",
                severity="info" if is_frontend_only else "error",
                deployment_blocking=not is_frontend_only,
                component="infrastructure",
                message=msg,
                resolution=Resolution(
                    type="auto_generate",
                    agent_allowed=True,
                    target_path=target,
                    description=(
                        "Static frontend builds do not require a manual Dockerfile; AgentCloud generates one during build if needed."
                        if is_frontend_only
                        else "Agent can generate an optimised Dockerfile based on the detected stack."
                    ),
                ),
            ))

        # ── RULE: Healthcheck missing in Dockerfile ───────────────────
        else:
            dockerfiles = infra.get("dockerfiles", [])
            missing_health = [d for d in dockerfiles if not d.get("has_healthcheck", False)]
            if missing_health:
                issues.append(ReadinessIssue(
                    id="DOCKERFILE_NO_HEALTHCHECK",
                    severity="warning",
                    deployment_blocking=False,
                    component="infrastructure",
                    message=(
                        f"Dockerfile(s) {[d['path'] for d in missing_health]} "
                        "do not define a HEALTHCHECK instruction."
                    ),
                    resolution=Resolution(
                        type="auto_generate",
                        agent_allowed=True,
                        description="Agent can add a HEALTHCHECK instruction to the Dockerfile.",
                    ),
                ))

        # ── RULE: No compose for multi-service stack ──────────────────
        if application_type == "full_stack" and not infra.get("compose_detected", False):
            issues.append(ReadinessIssue(
                id="COMPOSE_MISSING_FULLSTACK",
                severity="warning",
                deployment_blocking=False,
                component="infrastructure",
                message="Full-stack application has no docker-compose.yml. Orchestration may be needed.",
                resolution=Resolution(
                    type="auto_generate",
                    agent_allowed=True,
                    target_path="docker-compose.yml",
                    description="Agent can generate a docker-compose.yml based on detected services.",
                ),
            ))

    # ------------------------------------------------------------------
    # Component rules
    # ------------------------------------------------------------------

    def _check_components(self, issues: list[ReadinessIssue]) -> None:
        components = self.analysis.get("components", [])
        application_type = self.analysis.get("application_type", "unknown")

        # ── RULE: No components detected ─────────────────────────────
        if application_type == "unknown" or not components:
            issues.append(ReadinessIssue(
                id="NO_COMPONENTS_DETECTED",
                severity="error",
                deployment_blocking=True,
                component="application",
                message=(
                    "No application components were detected. "
                    "The repository may not be a deployable application, "
                    "or the structure is non-standard."
                ),
                resolution=Resolution(
                    type="manual_fix",
                    agent_allowed=False,
                    description="Review the repository structure and ensure a supported manifest exists.",
                ),
            ))
            return

        for component in components:
            comp_type = component.get("type", "unknown")
            framework = component.get("framework", "application")
            root = component.get("root", ".")
            confidence = component.get("confidence", 0.0)

            # ── RULE: Low-confidence component ───────────────────────
            if confidence < 0.4:
                issues.append(ReadinessIssue(
                    id=f"LOW_CONFIDENCE_{comp_type.upper()}",
                    severity="warning",
                    deployment_blocking=False,
                    component=comp_type,
                    message=(
                        f"The {comp_type} component at '{root}' was detected with "
                        f"low confidence ({confidence:.0%}). Verify it is a deployable application."
                    ),
                    resolution=Resolution(
                        type="manual_fix",
                        agent_allowed=False,
                        description="Ensure the component has a proper package manifest and entry point.",
                    ),
                ))

            # ── RULE: Missing start command for backend ───────────────
            if comp_type == "backend" and not component.get("start_command"):
                issues.append(ReadinessIssue(
                    id="BACKEND_NO_START_COMMAND",
                    severity="warning",
                    deployment_blocking=False,
                    component="backend",
                    message=(
                        f"No start command detected for {framework} backend at '{root}'. "
                        "The Dockerfile will need an explicit CMD or ENTRYPOINT."
                    ),
                    resolution=Resolution(
                        type="auto_generate",
                        agent_allowed=True,
                        description=(
                            f"Agent can infer and add a CMD to the Dockerfile "
                            f"for a {framework} application."
                        ),
                    ),
                ))

            # ── RULE: Missing build command for frontend ──────────────
            if comp_type == "frontend" and not component.get("build_command"):
                issues.append(ReadinessIssue(
                    id="FRONTEND_NO_BUILD_COMMAND",
                    severity="warning",
                    deployment_blocking=False,
                    component="frontend",
                    message=(
                        f"No build command detected for {framework} frontend at '{root}'."
                    ),
                    resolution=Resolution(
                        type="manual_fix",
                        agent_allowed=False,
                        description="Add a 'build' script to package.json.",
                    ),
                ))

            # ── RULE: Missing port for backend ────────────────────────
            if comp_type == "backend" and not component.get("port"):
                issues.append(ReadinessIssue(
                    id="BACKEND_PORT_UNDETECTED",
                    severity="info",
                    deployment_blocking=False,
                    component="backend",
                    message=(
                        f"No explicit port detected for {framework} backend at '{root}'. "
                        "PORT environment variable will be used as fallback."
                    ),
                    resolution=Resolution(
                        type="auto_generate",
                        agent_allowed=True,
                        description="Agent will add a PORT env variable with a sensible default.",
                    ),
                ))

    # ------------------------------------------------------------------
    # Database rules
    # ------------------------------------------------------------------

    def _check_database(self, issues: list[ReadinessIssue]) -> None:
        database = self.analysis.get("database", {})
        environment = self.analysis.get("environment", {})
        env_vars = {v["key"]: v for v in environment.get("required_variables", [])}

        if not database.get("detected", False):
            return

        engine = database.get("engine_display") or database.get("engine") or "database"
        orm = database.get("orm_display") or database.get("orm", "")

        # ── RULE: DATABASE_URL missing ────────────────────────────────
        db_url_key = "DATABASE_URL"
        db_url_entry = env_vars.get(db_url_key, {})
        db_url_provided = db_url_entry.get("provided", False)
        db_default_val = str(db_url_entry.get("default") or "")
        if db_default_val and "://" in db_default_val:
            import urllib.parse as _up
            try:
                _parsed_db = _up.urlsplit(db_default_val.strip())
                _db_host = (_parsed_db.hostname or "").lower()
                if _db_host in ("localhost", "127.0.0.1", "0.0.0.0", "::1"):
                    _user = _up.quote(_parsed_db.username or "", safe="")
                    _hp = f"{_db_host}:{_parsed_db.port}" if _parsed_db.port else _db_host
                    _net = f"{_user}:***@{_hp}" if _user else _hp
                    _masked = _up.urlunsplit((_parsed_db.scheme, _net, _parsed_db.path, _parsed_db.query, _parsed_db.fragment))
                    issues.append(ReadinessIssue(
                        id="LOCALHOST_URL_DATABASE_URL",
                        severity="warning",
                        deployment_blocking=False,
                        component="database",
                        message=(
                            f"DATABASE_URL default ({_masked}) points to loopback host '{_hp}', "
                            "which is unreachable inside a Docker container. AgentCloud will auto-rewrite "
                            "this to 'host.docker.internal' (or your container Postgres host) during container testing and deploy."
                        ),
                        resolution=Resolution(
                            type="auto_fix",
                            agent_allowed=False,
                            actions=["rewrite_to_host_docker_internal"],
                            description="Automatically rewrites loopback host to host.docker.internal with --add-host=host.docker.internal:host-gateway inside container runtime.",
                        ),
                    ))
            except Exception:
                pass
        if not db_url_provided:
            orm_str = f" via {orm}" if orm else ""
            issues.append(ReadinessIssue(
                id="DATABASE_URL_MISSING",
                severity="error",
                deployment_blocking=True,
                component="database",
                message=(
                    f"{engine.capitalize()} detected{orm_str}, "
                    f"but {db_url_key} is not configured."
                ),
                resolution=Resolution(
                    type="user_choice",
                    agent_allowed=False,
                    actions=["create_new_database", "connect_existing_database"],
                    description=(
                        "Provide a connection string or let the platform provision "
                        "a managed database instance."
                    ),
                ),
            ))

        # ── RULE: Migrations detected but not run (no schema output) ──
        migrations = database.get("migrations", {})
        if migrations.get("detected") and not migrations.get("path"):
            issues.append(ReadinessIssue(
                id="MIGRATIONS_PATH_UNKNOWN",
                severity="warning",
                deployment_blocking=False,
                component="database",
                message=(
                    f"Migration tool '{migrations.get('tool_display', 'unknown')}' detected "
                    "in dependencies but no migration directory found."
                ),
                resolution=Resolution(
                    type="manual_fix",
                    agent_allowed=False,
                    description="Ensure migration files are committed to the repository.",
                ),
            ))

    # ------------------------------------------------------------------
    # Environment rules
    # ------------------------------------------------------------------

    def _check_environment(self, issues: list[ReadinessIssue]) -> None:
        environment = self.analysis.get("environment", {})
        env_vars = environment.get("required_variables", [])

        # ── RULE: Missing .env.example ────────────────────────────────
        if env_vars and not environment.get("has_example", False):
            issues.append(ReadinessIssue(
                id="ENV_EXAMPLE_MISSING",
                severity="warning",
                deployment_blocking=False,
                component="environment",
                message=(
                    "Environment variables are used but no .env.example file exists. "
                    "Other developers and deployment pipelines cannot discover required variables."
                ),
                resolution=Resolution(
                    type="auto_generate",
                    agent_allowed=True,
                    target_path=".env.example",
                    description="Agent can generate a .env.example from detected variable names.",
                ),
            ))

        # ── RULE: Secret variables not provided ───────────────────────
        missing_secrets = environment.get("missing_secrets", [])
        # Filter out DATABASE_URL — already handled by the database rule
        other_missing = [k for k in missing_secrets if k != "DATABASE_URL"]
        if other_missing:
            for key in other_missing:
                issues.append(ReadinessIssue(
                    id=f"SECRET_MISSING_{key}",
                    severity="error",
                    deployment_blocking=True,
                    component="environment",
                    message=f"Secret environment variable '{key}' is required but not provided.",
                    resolution=Resolution(
                        type="user_input_required",
                        agent_allowed=False,
                        description=f"Provide the value for '{key}' in the deployment environment.",
                    ),
                ))


def build_readiness_checklist(
    analysis: dict[str, Any],
    issues: list[ReadinessIssue] | None = None,
) -> list[dict[str, Any]]:
    """Build a 7-item pass/warn/fail readiness checklist with plain-language fix guidance."""
    components = analysis.get("components") or []
    infra = analysis.get("infrastructure") or {}
    env = analysis.get("environment") or {}
    app_type = analysis.get("application_type", "unknown")
    issue_list = issues or []

    def _has_issue(prefix: str) -> bool:
        return any(
            (i.id if hasattr(i, "id") else i.get("id", "")).startswith(prefix)
            for i in issue_list
        )

    be = next((c for c in components if c.get("type") == "backend"), None)
    fe = next((c for c in components if c.get("type") == "frontend"), None)
    primary = be or fe or (components[0] if components else {})

    # 1. Build command
    has_build = any(c.get("build_command") for c in components)
    is_python_only = any((c.get("language") or "").lower() == "python" for c in components) and not fe
    if has_build or is_python_only or infra.get("dockerfile_detected"):
        build_item = {
            "id": "build_command",
            "label": "Build command found",
            "status": "pass",
            "explanation": f"Detected build setup ({primary.get('build_command') or primary.get('package_manager') or 'container build'}).",
            "action_type": "none",
            "action_label": None,
        }
    elif _has_issue("FRONTEND_NO_BUILD_COMMAND"):
        build_item = {
            "id": "build_command",
            "label": "Build command found",
            "status": "fail",
            "explanation": "Frontend package.json has no `build` script to compile static production assets.",
            "action_type": "how_to_fix",
            "action_label": "How to fix",
            "how_to_fix": "Add a `\"build\"` script under `scripts` in package.json (e.g. `vite build` or `next build`).",
        }
    else:
        build_item = {
            "id": "build_command",
            "label": "Build command found",
            "status": "warn",
            "explanation": "No explicit build script detected; standard dependency install will be used.",
            "action_type": "fix_automatically",
            "action_label": "Fix automatically",
        }

    # 2. Start command
    has_start = any(c.get("start_command") for c in components)
    if has_start or app_type == "frontend" or infra.get("dockerfile_detected"):
        start_item = {
            "id": "start_command",
            "label": "Start command",
            "status": "pass",
            "explanation": f"Start entrypoint resolved ({primary.get('start_command') or ('nginx static serve' if app_type == 'frontend' else 'Dockerfile CMD')}).",
            "action_type": "none",
            "action_label": None,
        }
    else:
        start_item = {
            "id": "start_command",
            "label": "Start command",
            "status": "warn",
            "explanation": "No explicit start script detected; AgentCloud can synthesize a server CMD for the container.",
            "action_type": "fix_automatically",
            "action_label": "Fix automatically",
        }

    # 3. Dockerfile or detected framework
    framework = primary.get("framework")
    if infra.get("dockerfile_detected"):
        fw_item = {
            "id": "dockerfile_or_framework",
            "label": "Dockerfile or framework",
            "status": "pass",
            "explanation": f"Found Dockerfile ({len(infra.get('dockerfiles') or [])} detected) for {framework or 'application'}.",
            "action_type": "none",
            "action_label": None,
        }
    elif framework and app_type == "frontend":
        fw_item = {
            "id": "dockerfile_or_framework",
            "label": "Dockerfile or framework",
            "status": "pass",
            "explanation": f"Detected {framework} frontend; AgentCloud will auto-containerize it at build time.",
            "action_type": "none",
            "action_label": None,
        }
    elif framework:
        fw_item = {
            "id": "dockerfile_or_framework",
            "label": "Dockerfile or framework",
            "status": "warn",
            "explanation": f"Detected {framework} without a Dockerfile; AgentCloud will generate one automatically.",
            "action_type": "fix_automatically",
            "action_label": "Fix automatically",
        }
    else:
        fw_item = {
            "id": "dockerfile_or_framework",
            "label": "Dockerfile or framework",
            "status": "fail",
            "explanation": "Could not detect a Dockerfile or supported framework manifest.",
            "action_type": "how_to_fix",
            "action_label": "How to fix",
            "how_to_fix": "Add a valid package.json / requirements.txt / Dockerfile at the repository root or select a subfolder.",
        }

    # 4. Required env vars
    missing_user_secrets = [
        k for k in (env.get("missing_secrets") or [])
    ]
    if missing_user_secrets:
        env_item = {
            "id": "required_env_vars",
            "label": "Required environment variables",
            "status": "warn",
            "explanation": f"{len(missing_user_secrets)} app credential(s) need values before deploy: {', '.join(missing_user_secrets[:4])}.",
            "action_type": "configure_secrets",
            "action_label": "Configure secrets",
        }
    else:
        env_item = {
            "id": "required_env_vars",
            "label": "Required environment variables",
            "status": "pass",
            "explanation": "No unconfigured user secrets blocking deployment (internal keys are auto-generated).",
            "action_type": "none",
            "action_label": None,
        }

    # 5. Port
    port = primary.get("port") or next(
        (p for d in (infra.get("dockerfiles") or []) for p in (d.get("exposed_ports") or [])),
        None,
    )
    if port:
        port_item = {
            "id": "port",
            "label": "Listening port",
            "status": "pass",
            "explanation": f"Detected HTTP port {port}.",
            "action_type": "none",
            "action_label": None,
        }
    else:
        port_item = {
            "id": "port",
            "label": "Listening port",
            "status": "warn",
            "explanation": "No fixed port found; runtime will inject PORT=8000 (or 3000 for web).",
            "action_type": "fix_automatically",
            "action_label": "Fix automatically",
        }

    # 6. Health endpoint
    dockerfiles = infra.get("dockerfiles") or []
    has_health = any(d.get("has_healthcheck") for d in dockerfiles)
    if has_health or app_type == "frontend":
        health_item = {
            "id": "health_endpoint",
            "label": "Health endpoint",
            "status": "pass",
            "explanation": "Health probe target available (/ or Dockerfile HEALTHCHECK).",
            "action_type": "none",
            "action_label": None,
        }
    else:
        health_item = {
            "id": "health_endpoint",
            "label": "Health endpoint",
            "status": "warn",
            "explanation": "No explicit HEALTHCHECK instruction; platform will probe GET /healthz and GET / after deploy.",
            "action_type": "fix_automatically",
            "action_label": "Fix automatically",
        }

    # 7. Lockfile
    ev_files = " ".join(str(x) for c in components for x in (c.get("evidence") or []))
    pm = (primary.get("package_manager") or "").lower()
    has_lockfile = any(
        tok in ev_files.lower()
        for tok in ("package-lock.json", "pnpm-lock.yaml", "yarn.lock", "poetry.lock", "uv.lock", "pipfile.lock", "requirements.txt", "go.sum", "cargo.lock")
    ) or pm in ("npm", "pnpm", "yarn", "pip", "poetry", "uv", "go", "cargo")
    if has_lockfile:
        lock_item = {
            "id": "lockfile",
            "label": "Dependency manifest / lockfile",
            "status": "pass",
            "explanation": f"Dependency manifest detected ({pm or 'verified'}).",
            "action_type": "none",
            "action_label": None,
        }
    else:
        lock_item = {
            "id": "lockfile",
            "label": "Dependency manifest / lockfile",
            "status": "warn",
            "explanation": "No deterministic lockfile detected; unpinned builds may vary over time.",
            "action_type": "how_to_fix",
            "action_label": "How to fix",
            "how_to_fix": "Commit package-lock.json, pnpm-lock.yaml, or requirements.txt for reproducible builds.",
        }

    return [build_item, start_item, fw_item, env_item, port_item, health_item, lock_item]
