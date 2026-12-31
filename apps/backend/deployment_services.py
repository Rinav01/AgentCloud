"""Adapters used by the deployment orchestration workflow.

Everything Docker-shaped goes through the docker-tester HTTP API; this process has no Docker
client and no socket. GitHub tokens are minted on demand from the installation ID and are
only ever sent to docker-tester for the one-shot clone.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import posixpath
import re
import sys
from pathlib import Path
from typing import Any, Awaitable, Callable

# Keep this module importable when it is used directly (for example by a test
# runner), rather than only after main.py has configured Python's import path.
repo_scanner_path = Path(__file__).resolve().parents[2] / "services" / "repo-scanner"
if str(repo_scanner_path) not in sys.path:
    sys.path.insert(0, str(repo_scanner_path))

from config import settings
from deployment import Deployment, DeploymentState, make_slug, select_monorepo_components
from docker_tester_client import DockerTesterClient, DockerTesterError

logger = logging.getLogger("agentcloud.backend.deployment_services")

TokenProvider = Callable[[int], Awaitable[str]]
_TRANSIENT_CLONE_TOKENS: dict[str, str] = {}
_FRONTEND_SANDBOX_IDS: dict[str, str] = {}
_DB_NETWORKS: dict[str, str] = {}


def register_transient_clone_token(deployment_id: str, token: str | None) -> None:
    """Keep a caller-supplied clone token in memory for the single clone call without persisting it."""
    clean = (token or "").strip()
    if clean and clean != "dummy-token":
        _TRANSIENT_CLONE_TOKENS[deployment_id] = clean


async def installation_token_provider(installation_id: int) -> str:
    from github_auth import get_installation_token

    return (await get_installation_token(installation_id))["token"]


def _backend_slug_for(deployment: Deployment) -> str:
    repo_name = (deployment.repository or {}).get("name") or "app"
    return make_slug(f"{repo_name}-api", deployment.id)


def _component_id(deployment_id: str, suffix: str) -> str:
    # Fits ImageBuilder tag regex: ^agentcloud/app-[a-z0-9-]{1,64}:...
    clean = "".join(ch for ch in deployment_id.lower() if ch.isalnum() or ch == "-")[:55]
    return f"{clean}-{suffix}"


def _build_inline_run_env(
    build_env_keys: list[str] | None = None,
    *,
    include_database_url: bool = False,
    include_session_secret: bool = False,
    skip_keys: set[str] | frozenset[str] | None = None,
) -> str:
    """Build non-secret inline env bindings for Dockerfile RUN steps (never persisted as ENV).

    ``skip_keys`` are variables that already have a real value via ``ENV`` (public client config such
    as ``VITE_*``). An inline placeholder would override that value, so they are left out here.
    """
    skip = set(skip_keys or ())
    keys: list[str] = []
    if include_database_url:
        keys.append("DATABASE_URL")
    if include_session_secret:
        keys.append("SESSION_SECRET")
    for raw_k in build_env_keys or []:
        k = str(raw_k or "").strip()
        if (
            k
            and k not in keys
            and k not in skip
            and k.replace("_", "").isalnum()
            and (k[0].isalpha() or k[0] == "_")
            and k not in (
                "PATH",
                "HOME",
                "NODE_ENV",
                "PORT",
                "HOSTNAME",
                "PWD",
                "TERM",
                "USER",
                "NEXT_DIST_DIR",
                "NEXT_RUNTIME",
                "NEXT_MANUAL_SIG_HANDLE",
                "TURBOPACK",
                "CI",
                "TZ",
            )
        ):
            keys.append(k)
    pairs: list[str] = []
    for k in keys[:25]:
        if "DATABASE_URL" in k or (k.endswith(("_URL", "_URI")) and "DB" in k):
            val = "postgresql://build:build@localhost:5432/build"
        elif k.endswith(("_URL", "_URI", "_ORIGIN", "_ENDPOINT")):
            val = "http://localhost:3000"
        elif k.endswith(("_ENABLED", "_DISABLED", "_FLAG")) or k.startswith(("ENABLE_", "DISABLE_", "IS_")):
            val = "false"
        else:
            val = "build-placeholder-value"
        pairs.append(f'{k}="{val}"')
    return " ".join(pairs)


def _placeholder_guard(out_dir: str) -> str:
    """Dockerfile step that fails the build if a build-time placeholder leaked into the client bundle."""
    safe_dir = re.sub(r"[^A-Za-z0-9_./-]", "", out_dir or "dist") or "dist"
    return (
        f'RUN if grep -rIl "build-placeholder-value" /app/{safe_dir} >/dev/null 2>&1; then '
        'echo "[BUILD:GUARD] build-placeholder-value found in the client bundle: a public variable '
        '(VITE_*/NEXT_PUBLIC_*/REACT_APP_*) was not provided, so a dummy value would ship to browsers. '
        'Add the real value in the Secrets step and redeploy." >&2; '
        f'grep -rIl "build-placeholder-value" /app/{safe_dir} >&2; exit 1; fi\n'
    )


def _static_nginx_stage(out_dir: str, port: int) -> str:
    """Final stage serving a static SPA with nginx as the non-root user app containers run as.

    The stock config writes its PID and temp files to root-owned paths and listens on port 80.
    Written with printf because the image builder has no heredoc support.
    """
    conf = (
        "worker_processes auto;",
        "error_log /dev/stderr warn;",
        "pid /tmp/nginx.pid;",
        "events {}",
        "http {",
        "  include /etc/nginx/mime.types;",
        "  default_type application/octet-stream;",
        "  access_log /dev/stdout;",
        "  sendfile on;",
        "  client_body_temp_path /tmp/client_body;",
        "  proxy_temp_path /tmp/proxy;",
        "  fastcgi_temp_path /tmp/fastcgi;",
        "  uwsgi_temp_path /tmp/uwsgi;",
        "  scgi_temp_path /tmp/scgi;",
        "  server {",
        f"    listen {port};",
        "    root /usr/share/nginx/html;",
        "    location / { try_files $uri $uri/ /index.html; }",
        "  }",
        "}",
    )
    conf_args = " ".join(f"'{line}'" for line in conf)
    return (
        "FROM nginx:alpine\n"
        f"COPY --from=builder /app/{out_dir} /usr/share/nginx/html\n"
        f"RUN printf '%s\\n' {conf_args} > /etc/nginx/nginx.conf\n"
        f"EXPOSE {port}\n"
        'CMD ["nginx", "-g", "daemon off;"]\n'
    )


def _default_python_start(framework: str, port: int) -> tuple[str, str]:
    """Return (server package, shell command) for a Python app with no detected start command."""
    if framework == "django":
        return "gunicorn", (
            'w=$(ls */wsgi.py 2>/dev/null | head -n 1); '
            f'[ -n "$w" ] && HOME=/tmp exec gunicorn --bind 0.0.0.0:{port} "$(dirname "$w").wsgi"; '
            'echo "No */wsgi.py found; set a start command." >&2; exit 1'
        )
    if framework == "flask":
        return "gunicorn", (
            f"for m in app main wsgi; do [ -f $m.py ] && HOME=/tmp exec gunicorn --bind 0.0.0.0:{port} $m:app; done; "
            'echo "No app.py, main.py or wsgi.py found; set a start command." >&2; exit 1'
        )
    return "uvicorn", (
        "for m in main app app/main src/main; do "
        f'[ -f $m.py ] && exec uvicorn "$(echo $m | tr / .):app" --host 0.0.0.0 --port {port}; done; '
        'echo "No main.py or app.py found; set a start command." >&2; exit 1'
    )


def _should_try_lockfile_first(pm_files: dict[str, str], selection: Any) -> bool:
    """Whether to use the committed lockfile first, regenerating it only if that fails.

    For a flagged lockfile, a build script lets a bad lockfile show itself (the build fails and triggers regeneration).
    Without one, missing Linux binaries would only surface when the app crashes, so a lockfile that
    is in sync but lacks them is regenerated up front.
    """
    if not selection.lockfile:
        return False
    if selection.healthy or '"build"' in pm_files.get("package.json", ""):
        return True
    try:
        from playbooks import check_lockfile_health
    except ImportError:
        from apps.backend.playbooks import check_lockfile_health
    return selection.package_manager == "npm" and not check_lockfile_health(pm_files).in_sync


def _build_default_dockerfile(
    comp: dict[str, Any],
    *,
    is_node: bool,
    start_command: str | None = None,
    port: int | None = None,
    extra_env: dict[str, str] | None = None,
    has_nextjs: bool = False,
    has_prisma: bool = False,
    build_env_keys: list[str] | None = None,
    include_database_url: bool | None = None,
    include_session_secret: bool | None = None,
    lockfile_healthy: bool = True,
    lockfile_try_first: bool = False,
    package_manager: str = "npm",
    pkg_text: str = "",
) -> str:
    env_lines = "\n".join(
        f'ENV {k}="{str(v).replace(chr(34), "").replace(chr(10), "").strip()}"'
        for k, v in (extra_env or {}).items()
        if v is not None and str(v).strip()
    )
    if env_lines:
        env_lines = env_lines + "\n"

    if is_node:
        try:
            from playbooks import detect_node_runtime_and_output
        except ImportError:
            from apps.backend.playbooks import detect_node_runtime_and_output

        rt = detect_node_runtime_and_output(comp, pkg_text)
        fw = str(comp.get("framework") or "").lower()
        is_next = has_nextjs or rt.framework_label == "nextjs" or fw == "nextjs" or "next" in (start_command or "").lower()
        is_static_spa = rt.is_static_spa and not is_next
        raw_keys = [str(k).strip() for k in (build_env_keys or []) if k]
        use_db = has_prisma if include_database_url is None else include_database_url
        if "DATABASE_URL" in raw_keys:
            use_db = True
        use_sess = ("SESSION_SECRET" in raw_keys) if include_session_secret is None else include_session_secret
        run_env_prefix = _build_inline_run_env(
            build_env_keys,
            include_database_url=use_db,
            include_session_secret=use_sess,
            skip_keys={k for k, v in (extra_env or {}).items() if v is not None and str(v).strip()},
        )
        env_sp = f"{run_env_prefix} " if run_env_prefix else ""
        ignore_scripts_flag = " --ignore-scripts" if has_prisma else ""
        prisma_gen_step = (
            f'RUN if [ -d prisma ] || [ -f prisma/schema.prisma ]; then {env_sp}npx --no-install prisma generate; fi\n'
            if has_prisma
            else ""
        )
        arg_lines = (
            "ARG NEXT_BUILD_WORKERS=2\n"
            "ARG UV_THREADPOOL_SIZE=4\n"
            'ARG NODE_OPTIONS="--max-old-space-size=2048"\n'
        )
        # Prisma's engines need OpenSSL, which the slim images don't include.
        openssl_line = (
            "RUN apt-get update && apt-get install -y --no-install-recommends openssl "
            "&& rm -rf /var/lib/apt/lists/*\n"
            if has_prisma
            else ""
        )
        # pnpm refuses to run dependency build scripts unless told to; npm and Yarn run them.
        pnpm_env = (
            "ENV COREPACK_HOME=/opt/corepack\n"
            "ENV pnpm_config_dangerously_allow_all_builds=true npm_config_dangerously_allow_all_builds=true\n"
        )
        if package_manager == "bun":
            builder_from = "FROM oven/bun:1-slim AS builder\n"
            copy_lock = "COPY package.json bun.lock* bun.lockb* ./\n"
            install_line = (
                f"RUN {env_sp}bun install --frozen-lockfile\n"
                if lockfile_healthy
                else f"RUN rm -f bun.lock bun.lockb && {env_sp}bun install\n"
            )
            build_cmd = f"RUN {env_sp}bun run build\n"
        elif package_manager == "pnpm":
            builder_from = "FROM node:22-slim AS builder\n"
            copy_lock = "COPY package.json pnpm-lock.yaml* ./\n"
            # Keep the downloaded pnpm where the non-root runtime user can read it; otherwise
            # corepack tries to fetch it again when the container starts.
            install_line = (
                f"{pnpm_env}"
                f"RUN corepack enable && {env_sp}pnpm install --frozen-lockfile\n"
            )
            build_cmd = f"RUN {env_sp}pnpm run build\n"
        elif package_manager == "yarn":
            builder_from = "FROM node:22-slim AS builder\n"
            copy_lock = "COPY package.json yarn.lock* ./\n"
            install_line = f"RUN {env_sp}yarn install --frozen-lockfile\n"
            build_cmd = f"RUN {env_sp}yarn build\n"
        else:
            builder_from = "FROM node:22-slim AS builder\n"
            copy_lock = "COPY package.json package-lock.json* yarn.lock* pnpm-lock.yaml* ./\n"
            if lockfile_healthy:
                install_line = f"RUN {env_sp}npm ci --include=optional{ignore_scripts_flag} --no-audit --no-fund\n"
            else:
                # Pin npm@11.6.0 in the generated Dockerfile whenever regenerating lockfile to avoid npm 10 edgesOut crash
                install_line = (
                    "RUN npm install -g npm@11.6.0\n"
                    f"RUN rm -f package-lock.json && {env_sp}npm install --include=optional{ignore_scripts_flag} --no-audit --no-fund\n"
                )
            build_cmd = f"RUN {env_sp}npm run build\n"
        # react-scripts 5 predates TypeScript 5, but a fresh resolve can install a much newer one as an
        # optional peer, which breaks its lint step ('Environment key "jest/globals" is unknown').
        ts_pin = ""
        if package_manager == "npm" and '"react-scripts"' in (pkg_text or "") and '"typescript"' not in pkg_text:
            ts_pin = (
                "if node -p 'require(\"typescript/package.json\").version' 2>/dev/null | grep -qvE '^[1-4][.]'; "
                f"then npm install --no-save{ignore_scripts_flag} --no-audit --no-fund typescript@4.9.5; fi"
            )

        # A committed lockfile is used first and regenerated only if installing with it fails. The
        # health check can be wrong either way, so this applies to healthy-looking lockfiles too.
        # For a flagged lockfile, a failed build also triggers regeneration.
        if lockfile_try_first:
            setup = ""
            if package_manager == "pnpm":
                setup = pnpm_env
                install = f"corepack enable && {env_sp}pnpm install --frozen-lockfile"
                regenerate = f"rm -rf node_modules pnpm-lock.yaml && {env_sp}pnpm install --no-frozen-lockfile"
                build = f"{env_sp}pnpm run build"
            elif package_manager == "yarn":
                install = f"{env_sp}yarn install --frozen-lockfile"
                regenerate = f"rm -rf node_modules yarn.lock && {env_sp}yarn install"
                build = f"{env_sp}yarn build"
            elif package_manager == "bun":
                install = f"{env_sp}bun install --frozen-lockfile"
                regenerate = f"rm -rf node_modules bun.lock bun.lockb && {env_sp}bun install"
                build = f"{env_sp}bun run build"
            else:
                install = f"{env_sp}npm ci --include=optional{ignore_scripts_flag} --no-audit --no-fund"
                regenerate = (
                    "npm install -g npm@11.6.0 && rm -rf node_modules package-lock.json && "
                    f"{env_sp}npm install --include=optional{ignore_scripts_flag} --no-audit --no-fund"
                )
                build = f"{env_sp}npm run build"
            install_line = setup + (
                f'RUN {install} || (echo "[BUILD] Install failed with the committed lockfile; '
                f'regenerating it." && {regenerate})\n'
            )
            if has_prisma:
                regenerate += f" && {env_sp}npx --no-install prisma generate"
            if ts_pin:
                regenerate += f" && {{ {ts_pin}; }}"
            # A healthy lockfile that installs but will not build points at the app's own code.
            if not lockfile_healthy:
                build_cmd = (
                    f'RUN {build} || (echo "[BUILD] Build failed with the committed lockfile; '
                    f'regenerating it and retrying." && {regenerate} && {build})\n'
                )

        if ts_pin:
            install_line += f"RUN {ts_pin}\n"

        builder_from += openssl_line
        if is_static_spa:
            resolved_port = int(port or 80)
            out_dir = rt.output_dir or "dist"
            return (
                f"{builder_from}"
                "WORKDIR /app\n"
                f"{arg_lines}"
                f"{env_lines}"
                f"{copy_lock}"
                f"{install_line}"
                "COPY . .\n"
                f"{prisma_gen_step}"
                f"{build_cmd}"
                f"{_placeholder_guard(out_dir)}\n"
                f"{_static_nginx_stage(out_dir, resolved_port)}"
            )

        # SSR frameworks with .output/server/index.mjs (TanStack Start / Nitro / Nuxt)
        if rt.runtime == "node_ssr" and rt.output_dir == ".output":
            resolved_port = int(port or 3000)
            return (
                f"{builder_from}"
                "WORKDIR /app\n"
                f"{arg_lines}"
                f"{env_lines}"
                f"{copy_lock}"
                f"{install_line}"
                "COPY . .\n"
                f"{prisma_gen_step}"
                f"{build_cmd}\n"
                "FROM node:22-slim\n"
                f"{openssl_line}"
                "WORKDIR /app\n"
                "COPY --from=builder /app/.output ./.output\n"
                "ENV NODE_ENV=production\n"
                f"ENV PORT={resolved_port}\n"
                "ENV HOST=0.0.0.0\n"
                'ENV HOSTNAME="0.0.0.0"\n'
                f"EXPOSE {resolved_port}\n"
                'CMD ["node", ".output/server/index.mjs"]\n'
            )

        resolved_port = int(port or 3000)
        cmd = (start_command or rt.start_command or "").strip()
        if is_next and cmd in ("", "next dev", "npm run dev"):
            cmd = "npm run start"
        elif not cmd:
            cmd = "npm start"
        if package_manager == "bun":
            # The Bun image has no npm.
            cmd = re.sub(r"^npm (run )?", "bun run ", cmd)
        cmd_json = json.dumps(["sh", "-c", cmd])
        single_from = "FROM oven/bun:1-slim\n" if package_manager == "bun" else "FROM node:22-slim\n"
        return (
            f"{single_from}"
            f"{openssl_line}"
            "WORKDIR /app\n"
            f"{arg_lines}"
            f"{env_lines}"
            f"{copy_lock}"
            f"{install_line}"
            "COPY . .\n"
            f"{prisma_gen_step}"
            f'RUN if grep -q \'"build"\' package.json; then {build_cmd[4:].strip()}; fi\n'
            # Next.js rewrites its page cache at runtime, as the non-root app user.
            "RUN if [ -d .next ]; then chown -R 10001:10001 .next; fi\n"
            "ENV NODE_ENV=production\n"
            f"ENV PORT={resolved_port}\n"
            "ENV HOST=0.0.0.0\n"
            'ENV HOSTNAME="0.0.0.0"\n'
            f"EXPOSE {resolved_port}\n"
            f"CMD {cmd_json}\n"
        )

    resolved_port = int(port or 8000)
    cmd = start_command
    server_line = ""
    if not cmd:
        server, cmd = _default_python_start(str(comp.get("framework") or "").lower(), resolved_port)
        server_line = f"RUN pip install --no-cache-dir {server}\n"
    cmd_json = json.dumps(["sh", "-c", cmd])
    return (
        "FROM python:3.11-slim\n"
        "WORKDIR /app\n"
        "RUN apt-get update && apt-get install -y --no-install-recommends curl build-essential && rm -rf /var/lib/apt/lists/*\n"
        "COPY requirements*.txt ./\n"
        "RUN if [ -f requirements.txt ]; then pip install --no-cache-dir -r requirements.txt; fi\n"
        f"{server_line}"
        "COPY . .\n"
        f"{env_lines}"
        f"ENV PORT={resolved_port}\n"
        f"EXPOSE {resolved_port}\n"
        f"CMD {cmd_json}\n"
    )


def _dockerfile_copies_host_dist(dockerfile_content: str) -> bool:
    """Return True only when Dockerfile explicitly copies host `dist/` without building inside Docker."""
    if not dockerfile_content:
        return False
    copies_dist = bool(re.search(r"^\s*COPY\s+(?!--from=)\S*\bdist\b", dockerfile_content, re.MULTILINE))
    runs_build = bool(re.search(r"^\s*RUN\s+.*build\b", dockerfile_content, re.MULTILINE))
    return copies_dist and not runs_build


def merge_dockerignore(
    existing_content: str | None,
    *,
    dockerfile_content: str = "",
) -> str:
    """Ensure required ignore patterns exist in .dockerignore without clobbering existing entries."""
    required = ["node_modules", ".next", ".git", ".env", ".env.*", "*.log"]
    if not _dockerfile_copies_host_dist(dockerfile_content):
        required.append("dist")
    required.extend(["__pycache__", ".venv"])

    raw_lines = (existing_content or "").splitlines()
    existing_normalized: set[str] = set()
    for ln in raw_lines:
        stripped = ln.strip()
        if not stripped or stripped.startswith("#"):
            continue
        existing_normalized.add(stripped.lstrip("./").rstrip("/"))

    missing = [
        entry
        for entry in required
        if entry.lstrip("./").rstrip("/") not in existing_normalized
    ]
    out_lines = list(raw_lines)
    if missing:
        if out_lines and out_lines[-1].strip():
            out_lines.append("")
        out_lines.append("# AgentCloud managed exclusions")
        out_lines.extend(missing)
    return "\n".join(out_lines).rstrip() + "\n"


def _normalize_frontend_dockerfile_issue(analysis: dict[str, Any]) -> dict[str, Any]:
    """Normalize readiness payload: mark frontend DOCKERFILE_MISSING non-blocking, filter internal auto-secrets, and ensure checklist."""
    if not isinstance(analysis, dict):
        return analysis
    try:
        from secret_catalog import is_internal_auto_secret
    except ImportError:
        from apps.backend.secret_catalog import is_internal_auto_secret

    readiness = analysis.get("readiness")
    env_block = analysis.get("environment")
    if isinstance(env_block, dict):
        raw_missing = list(env_block.get("missing_secrets") or [])
        user_missing = [k for k in raw_missing if not is_internal_auto_secret(k)]
        auto_secrets = list(env_block.get("auto_generated_secrets") or []) + [
            k for k in raw_missing if is_internal_auto_secret(k)
        ]
        env_block["missing_secrets"] = user_missing
        env_block["auto_generated_secrets"] = sorted(set(auto_secrets))

    if isinstance(readiness, dict):
        issues = list(readiness.get("issues") or [])
        filtered_issues = []
        changed = False
        is_frontend = analysis.get("application_type") == "frontend"
        for issue in issues:
            if not isinstance(issue, dict):
                continue
            issue_id = str(issue.get("id") or "")
            if issue_id.startswith("SECRET_MISSING_"):
                secret_name = issue_id[len("SECRET_MISSING_"):]
                if is_internal_auto_secret(secret_name):
                    changed = True
                    continue
            if is_frontend and issue_id == "DOCKERFILE_MISSING" and issue.get("deployment_blocking"):
                issue["severity"] = "info"
                issue["deployment_blocking"] = False
                issue["message"] = (
                    "No Dockerfile in frontend repository (optional — AgentCloud will auto-containerize the build)."
                )
                changed = True
            filtered_issues.append(issue)

        if changed or len(filtered_issues) != len(issues):
            readiness["issues"] = filtered_issues
            readiness["blocking_count"] = sum(1 for i in filtered_issues if i.get("deployment_blocking"))
            readiness["warning_count"] = sum(1 for i in filtered_issues if i.get("severity") == "warning")
            readiness["deployment_ready"] = readiness["blocking_count"] == 0
            readiness["status"] = "ready" if readiness["blocking_count"] == 0 else "blocked"

        if not readiness.get("checklist"):
            try:
                from analyzer.readiness_engine import build_readiness_checklist
                readiness["checklist"] = build_readiness_checklist(analysis, filtered_issues)
            except Exception:
                pass
    return analysis


def reconcile_analysis_with_secrets(
    analysis: dict[str, Any],
    provided_keys: list[str] | set[str],
    *,
    db_mode: str | None = None,
) -> dict[str, Any]:
    """Reconcile stored encrypted secrets & DB provisioning choice into AST analysis and readiness counts."""
    if not isinstance(analysis, dict):
        return analysis
    updated = _normalize_frontend_dockerfile_issue(json.loads(json.dumps(analysis, default=str)))
    provided = set(provided_keys or [])
    if db_mode == "provisioned":
        provided.add("DATABASE_URL")
    elif db_mode == "none":
        provided.update({"DATABASE_URL", "DB_URL"})
        db_block = updated.get("database")
        if isinstance(db_block, dict):
            db_block["detected"] = False
            db_block["skipped"] = True
        else:
            updated["database"] = {"detected": False, "skipped": True}

    try:
        from secret_catalog import is_internal_auto_secret
    except ImportError:
        from apps.backend.secret_catalog import is_internal_auto_secret

    env_block = updated.setdefault("environment", {})
    if isinstance(env_block, dict):
        req_vars = list(env_block.get("required_variables") or [])
        for var in req_vars:
            if isinstance(var, dict) and var.get("key") in provided:
                var["provided"] = True
        env_block["required_variables"] = req_vars
        env_block["missing_secrets"] = [
            k
            for k in (env_block.get("missing_secrets") or [])
            if k not in provided and not is_internal_auto_secret(k)
        ]

    readiness = updated.setdefault("readiness", {})
    if isinstance(readiness, dict):
        filtered_issues: list[dict[str, Any]] = []
        for issue in (readiness.get("issues") or []):
            if not isinstance(issue, dict):
                continue
            issue_id = str(issue.get("id") or "")
            if issue_id.startswith("SECRET_MISSING_"):
                sec_name = issue_id[len("SECRET_MISSING_"):]
                if sec_name in provided or is_internal_auto_secret(sec_name):
                    continue
            if issue_id == "DATABASE_URL_MISSING" and "DATABASE_URL" in provided:
                continue
            if issue_id == "LOCALHOST_URL_DATABASE_URL" and db_mode in ("provisioned", "none"):
                continue
            filtered_issues.append(issue)

        readiness["issues"] = filtered_issues
        blocking_count = sum(1 for i in filtered_issues if i.get("deployment_blocking"))
        warning_count = sum(1 for i in filtered_issues if i.get("severity") == "warning")
        readiness["blocking_count"] = blocking_count
        readiness["warning_count"] = warning_count
        readiness["deployment_ready"] = blocking_count == 0
        readiness["status"] = "ready" if blocking_count == 0 else "blocked"
        try:
            from analyzer.readiness_engine import build_readiness_checklist
            readiness["checklist"] = build_readiness_checklist(updated, filtered_issues)
        except Exception:
            pass

    return updated


_ALPINE_FROM_RE = re.compile(
    r"^(\s*FROM\s+(?:--platform=\S+\s+)?)(node|python):([0-9]+(?:\.[0-9]+)?|lts|current)-alpine[^\s]*",
    re.IGNORECASE | re.MULTILINE,
)
_APK_LINE_RE = re.compile(
    r"^(\s*RUN\s+)apk\s+(?:--no-cache\s+)?add\s+(?:--no-cache\s+)?(.+)$",
    re.IGNORECASE | re.MULTILINE,
)
_NPM_CI_RE = re.compile(r"\bnpm\s+ci\b([^\n&;|]*)")


_NATIVE_PKG_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"lightningcss\.(linux-(?:x64|arm64)-(?:gnu|musl))\.node"), "lightningcss-{0}"),
    (re.compile(r"(@rollup/rollup-linux-(?:x64|arm64)-(?:gnu|musl))"), "{0}"),
    (re.compile(r"(@rolldown/binding-linux-(?:x64|arm64)-(?:gnu|musl))"), "{0}"),
    (re.compile(r"(@tailwindcss/oxide-linux-(?:x64|arm64)-(?:gnu|musl))"), "{0}"),
    (re.compile(r"(@swc/core-linux-(?:x64|arm64)-(?:gnu|musl))"), "{0}"),
)


def _extract_missing_native_pkg(low: str) -> str | None:
    for pattern, template in _NATIVE_PKG_PATTERNS:
        m = pattern.search(low)
        if m:
            return template.format(m.group(1))
    return None


def _gather_build_diagnostics(tools: Any, context: str, rel_df: str, failure_summary: str) -> str:
    """Inspect Dockerfile FROM tag, .dockerignore, and package-lock.json in the sandbox before patching."""
    facts: list[str] = []
    try:
        df_text = tools.read_file(rel_df, max_lines=200)
        from_lines = [ln.strip() for ln in df_text.splitlines() if ln.strip().upper().startswith("FROM ")]
        if from_lines:
            facts.append(f"Dockerfile FROM: {', '.join(from_lines)}")
        if any("-alpine" in ln.lower() for ln in from_lines):
            facts.append("Base image uses Alpine (musl libc)")
    except Exception:
        pass

    di_path = ".dockerignore" if context == "." else posixpath.join(context, ".dockerignore")
    try:
        di_text = tools.read_file(di_path, max_lines=100)
        has_nm = any("node_modules" in ln for ln in di_text.splitlines())
        facts.append(f".dockerignore excludes node_modules: {has_nm}")
    except Exception:
        facts.append(".dockerignore: missing or unreadable")

    native_pkg = _extract_missing_native_pkg((failure_summary or "").lower())
    if native_pkg:
        lock_path = "package-lock.json" if context == "." else posixpath.join(context, "package-lock.json")
        try:
            lock_text = tools.read_file(lock_path, max_lines=4000)
            facts.append(f"package-lock.json contains '{native_pkg}': {native_pkg in lock_text}")
        except Exception:
            facts.append("package-lock.json: not present or unreadable")

    return " | ".join(facts)


def _try_deterministic_native_binary_fix(
    dockerfile_content: str,
    failure_summary: str,
) -> tuple[str | None, str]:
    """Deterministically patch Dockerfile for musl/glibc/native-addon mismatches.

    Returns (patched_content, diagnosis) or (None, "") if no deterministic rule applies.
    """
    if not dockerfile_content:
        return None, ""

    patched = dockerfile_content
    reasons: list[str] = []

    # 1. Switch -alpine (musl) Node/Python base images to -slim (glibc)
    if _ALPINE_FROM_RE.search(patched):
        patched = _ALPINE_FROM_RE.sub(r"\1\2:\3-slim", patched)
        reasons.append("switched -alpine base image to -slim (glibc)")

        # Translate common `apk add` lines into Debian `apt-get` equivalents
        def _replace_apk(match: re.Match[str]) -> str:
            prefix, raw_pkgs = match.group(1), match.group(2)
            tokens = [
                t
                for t in raw_pkgs.split()
                if not t.startswith("-") and t not in ("libc6-compat", "musl-dev")
            ]
            pkg_map = {
                "vips-dev": "libvips-dev",
                "pkgconfig": "pkg-config",
                "openssl-dev": "libssl-dev",
                "sqlite-dev": "libsqlite3-dev",
            }
            mapped = [pkg_map.get(t, t) for t in tokens]
            if not mapped:
                return "# (removed alpine-only libc6-compat)"
            return (
                f"{prefix}apt-get update && apt-get install -y --no-install-recommends "
                f"{' '.join(mapped)} && rm -rf /var/lib/apt/lists/*"
            )

        if _APK_LINE_RE.search(patched):
            patched = _APK_LINE_RE.sub(_replace_apk, patched)
            reasons.append("converted apk add to apt-get for Debian -slim")

    # Only apply the safe, high-confidence -alpine -> -slim (musl -> glibc) switch.
    # Never delete package-lock.json or rewrite `npm ci` blindly, which can trigger
    # npm arborist internal errors (e.g. `edgesOut`) or mask lockfile/dependency issues.
    if patched != dockerfile_content and reasons:
        return patched, "; ".join(reasons)
    return None, ""


class AgentCloudDeploymentServices:
    def __init__(
        self,
        client: DockerTesterClient,
        token_provider: TokenProvider = installation_token_provider,
        *,
        require_llm: bool | None = None,
    ) -> None:
        self.client = client
        self.token_provider = token_provider
        self.require_llm = settings.REQUIRE_GEMINI if require_llm is None else require_llm

    @staticmethod
    def _log(deployment_id: str, message: str, level: str = "INFO") -> None:
        try:
            from deployment_events import event_broker
            event_broker.record_log(deployment_id, message, level=level)
        except Exception:
            pass

    @classmethod
    def _log_lines(cls, deployment_id: str, prefix: str, text: str | None, *, tail: int = 200, level: str = "INFO") -> None:
        if not text:
            return
        lines = [ln.rstrip() for ln in str(text).splitlines() if ln.strip()]
        if not lines:
            return
        if tail > 0 and len(lines) > tail:
            cls._log(deployment_id, f"{prefix} ... ({len(lines) - tail} earlier lines omitted)", level=level)
            lines = lines[-tail:]
        for ln in lines:
            cls._log(deployment_id, f"{prefix} {ln}", level=level)

    @staticmethod
    def _components_for(deployment: Deployment) -> list[dict[str, Any]]:
        repo = deployment.repository or {}
        return select_monorepo_components(
            deployment.analysis or {},
            backend_dir=repo.get("backend_dir"),
            frontend_dir=repo.get("frontend_dir"),
        )

    async def clone(self, deployment: Deployment) -> dict[str, Any]:
        repo = deployment.repository or {}
        token = _TRANSIENT_CLONE_TOKENS.pop(deployment.id, "") or str(repo.get("_access_token") or "")
        if not token:
            if deployment.installation_id is None:
                raise RuntimeError("Deployment has no GitHub installation to clone with")
            if deployment.installation_id:
                try:
                    token = await self.token_provider(deployment.installation_id)
                except Exception as exc:
                    logger.warning("GitHub installation token lookup failed (%s); falling back to public clone", exc)
                    token = ""
        ref = repo.get("default_branch")
        if not ref and deployment.commit_sha and deployment.commit_sha not in ("HEAD", "latest"):
            # Only pass short branch/tag names, not 40-char commit SHAs.
            if len(deployment.commit_sha) < 40:
                ref = deployment.commit_sha
        self._log(
            deployment.id,
            f"[CLONE] Cloning {repo.get('full_name') or repo.get('clone_url')} (ref={ref or 'default'}) into sandbox...",
        )
        primary = await self._create_workspace_with_reap(
            deployment, repo["full_name"], repo["clone_url"], ref, token
        )
        self._log(
            deployment.id,
            f"[CLONE] Workspace ready: sandbox_id={primary.get('sandbox_id')} commit={(primary.get('commit_sha') or '')[:12]}",
        )
        fe_repo = repo.get("frontend_repository")
        if isinstance(fe_repo, dict) and fe_repo.get("full_name") and fe_repo.get("clone_url"):
            fe_ref = fe_repo.get("default_branch") or fe_repo.get("branch")
            if fe_ref in ("HEAD", "latest", ""):
                fe_ref = None
            self._log(deployment.id, f"[CLONE] Cloning frontend repo {fe_repo['full_name']} (ref={fe_ref or 'default'})...")
            fe_ws = await self._create_workspace_with_reap(
                deployment, fe_repo["full_name"], fe_repo["clone_url"], fe_ref, token
            )
            if fe_ws.get("sandbox_id"):
                _FRONTEND_SANDBOX_IDS[deployment.id] = fe_ws["sandbox_id"]
                self._log(deployment.id, f"[CLONE] Frontend sandbox ready: sandbox_id={fe_ws['sandbox_id']}")
        return primary

    async def _reap_stale_sandboxes(self, current_deployment_id: str) -> int:
        """Delete stale/orphaned workspace sandboxes when docker-tester hits capacity (429)."""
        cleaned = 0
        active_keep_ids: set[str] = set()
        candidate_delete_ids: set[str] = set()
        terminal_or_old_states = {
            "LIVE", "RUNNING", "STOPPED", "FAILED", "ERROR", "CANCELLED",
        }
        in_flight_states = {
            "CLONING", "SCANNING", "INSTALLING", "REMEDIATING", "BUILDING", "TESTING", "DEPLOYING", "HEALTH_CHECKING",
        }
        try:
            from deployment_routes import deployment_store
            for rec in deployment_store.list_all():
                sbx = getattr(rec, "sandbox_id", None)
                if not sbx:
                    continue
                state_val = str(rec.state.value if hasattr(rec.state, "value") else rec.state)
                if rec.id == current_deployment_id or state_val in terminal_or_old_states:
                    candidate_delete_ids.add(sbx)
                elif state_val in in_flight_states:
                    active_keep_ids.add(sbx)
                else:
                    candidate_delete_ids.add(sbx)
        except Exception:
            pass

        try:
            remote_ws = await asyncio.to_thread(self.client.list_workspaces)
            for item in remote_ws:
                sid = item.get("sandbox_id") if isinstance(item, dict) else None
                if sid and sid not in active_keep_ids:
                    candidate_delete_ids.add(sid)
        except Exception:
            pass

        for sid in candidate_delete_ids:
            if sid in active_keep_ids:
                continue
            try:
                await asyncio.to_thread(self.client.delete_workspace, sid)
                cleaned += 1
            except Exception:
                pass

        try:
            reap_res = await asyncio.to_thread(self.client.reap_workspaces, 120)
            cleaned += len(reap_res.get("cleaned") or [])
        except Exception:
            pass
        return cleaned

    async def _create_workspace_with_reap(
        self,
        deployment: Deployment,
        full_name: str,
        clone_url: str,
        ref: str | None,
        token: str,
    ) -> dict[str, Any]:
        try:
            return await asyncio.to_thread(self.client.create_workspace, full_name, clone_url, ref, token)
        except DockerTesterError as exc:
            if exc.status_code != 429:
                raise
            self._log(
                deployment.id,
                "[CLONE] Concurrent sandbox limit reached (429) — auto-clearing stale sandboxes and retrying...",
                level="WARN",
            )
            cleaned = await self._reap_stale_sandboxes(deployment.id)
            self._log(deployment.id, f"[CLONE] Cleared {cleaned} stale sandbox(es); retrying workspace creation...")
            return await asyncio.to_thread(self.client.create_workspace, full_name, clone_url, ref, token)

    async def scan(self, deployment: Deployment) -> dict[str, Any]:
        sandbox_id = self._sandbox(deployment)
        self._log(deployment.id, f"[SCAN] Analyzing repository AST & dependencies in {sandbox_id}...")
        be_analysis = _normalize_frontend_dockerfile_issue(
            await asyncio.to_thread(self.client.analyze, sandbox_id)
        )
        fe_sandbox = _FRONTEND_SANDBOX_IDS.get(deployment.id)
        if not fe_sandbox:
            readiness = be_analysis.get("readiness") or {}
            issues = readiness.get("issues") or []
            langs = be_analysis.get("languages") or []
            comps = be_analysis.get("components") or []
            env_info = be_analysis.get("environment") or {}
            req_vars = env_info.get("required_variables") or []
            missing_sec = env_info.get("missing_secrets") or []
            auto_sec = env_info.get("auto_generated_secrets") or []
            self._log(
                deployment.id,
                f"[SCAN] Complete: type={be_analysis.get('application_type')} languages={langs} components={len(comps)} blocking_issues={readiness.get('blocking_count', 0)}",
            )
            if req_vars or missing_sec or auto_sec:
                self._log(
                    deployment.id,
                    f"[SCAN:ENV] detected_vars={req_vars} required_secrets={missing_sec} auto_secrets={auto_sec}",
                )
            for issue in issues:
                if isinstance(issue, dict):
                    lvl = "ERROR" if issue.get("deployment_blocking") else ("WARN" if issue.get("severity") == "warning" else "INFO")
                    self._log(deployment.id, f"[SCAN:ISSUE] ({issue.get('id')}) {issue.get('message')}", level=lvl)

            # Lockfile health check (sync with package.json + linux-x64 native binaries)
            try:
                from agent.sandbox_tools import SandboxTools
                try:
                    from playbooks import check_lockfile_health
                except ImportError:
                    from apps.backend.playbooks import check_lockfile_health
                scan_tools = SandboxTools(sandbox_id, base_url=self.client.base_url, token=settings.DOCKER_TESTER_TOKEN, read_only=True)
                scan_files: dict[str, str] = {}
                for fn, lim in (("package.json", 2000), ("package-lock.json", 50000)):
                    try:
                        scan_files[fn] = await asyncio.to_thread(scan_tools.read_file, fn, max_lines=lim)
                    except Exception:
                        pass
                if "package.json" in scan_files:
                    lh = check_lockfile_health(scan_files)
                    be_analysis["lockfile_health"] = {
                        "healthy": lh.healthy,
                        "in_sync": lh.in_sync,
                        "has_linux_native_entries": lh.has_linux_native_entries,
                        "missing_from_lock": list(lh.missing_from_lock),
                        "missing_linux_parents": list(lh.missing_linux_parents),
                        "reason": lh.reason,
                    }
                    if not lh.healthy:
                        self._log(
                            deployment.id,
                            f"[SCAN:WARN] Lockfile health check failed ({lh.reason}); generated Dockerfile will account for it during build.",
                            level="WARN",
                        )
            except Exception as exc:
                logger.debug("Lockfile health check skipped in scan: %s", exc)
            return be_analysis

        fe_analysis = _normalize_frontend_dockerfile_issue(
            await asyncio.to_thread(self.client.analyze, fe_sandbox)
        )
        self._log(deployment.id, f"[SCAN] Dual-repo frontend scan completed on {fe_sandbox}")
        be_comps = [{**c, "_workspace": "backend", "type": "backend"} for c in (be_analysis.get("components") or [])]
        fe_comps = [{**c, "_workspace": "frontend", "type": "frontend"} for c in (fe_analysis.get("components") or [])]
        if not be_comps:
            be_comps = [{"type": "backend", "_workspace": "backend", "root": ".", "framework": "Backend", "port": 8000}]
        if not fe_comps:
            fe_comps = [{"type": "frontend", "_workspace": "frontend", "root": ".", "framework": "Frontend", "port": 3000}]

        be_issues = list((be_analysis.get("readiness") or {}).get("issues") or [])
        fe_issues = list((fe_analysis.get("readiness") or {}).get("issues") or [])
        all_issues = be_issues + fe_issues
        blocking_count = sum(1 for i in all_issues if i.get("deployment_blocking"))
        warning_count = sum(1 for i in all_issues if i.get("severity") == "warning")
        be_env = be_analysis.get("environment") or {}
        fe_env = fe_analysis.get("environment") or {}
        return {
            **be_analysis,
            "repository_type": "dual_repo",
            "application_type": "full_stack",
            "components": [*be_comps, *fe_comps],
            "environment": {
                "required_variables": sorted(set((be_env.get("required_variables") or []) + (fe_env.get("required_variables") or []))),
                "missing_variables": sorted(set((be_env.get("missing_variables") or []) + (fe_env.get("missing_variables") or []))),
                "missing_secrets": sorted(set((be_env.get("missing_secrets") or []) + (fe_env.get("missing_secrets") or []))),
            },
            "readiness": {
                "issues": all_issues,
                "blocking_count": blocking_count,
                "warning_count": warning_count,
                "deployment_ready": blocking_count == 0,
                "status": "ready" if blocking_count == 0 else "blocked",
            },
        }

    async def remediate(
        self,
        deployment: Deployment,
        issues: list[dict[str, Any]],
        analysis: dict[str, Any],
        test_failure_summary: str | None = None,
    ) -> dict[str, Any]:
        from agent.remediation_agent import RemediationOrchestrator
        from agent.sandbox_tools import SandboxTools

        sandbox_id = self._sandbox(deployment)
        tools = SandboxTools(sandbox_id, base_url=self.client.base_url, token=settings.DOCKER_TESTER_TOKEN)
        self._log(
            deployment.id,
            f"[REMEDIATE] Starting remediation in {sandbox_id} for {len(issues)} issue(s)"
            + (f" — failure context: {test_failure_summary[:240]}" if test_failure_summary else ""),
        )
        orchestrator = RemediationOrchestrator(
            sandbox_id,
            tools=tools,
            require_llm=self.require_llm,
            on_log=lambda msg, lvl="INFO": self._log(deployment.id, msg, level=lvl),
        )
        result = await asyncio.to_thread(orchestrator.remediate, issues, analysis, test_failure_summary)
        dumped = result.model_dump(mode="json")
        self._log(
            deployment.id,
            f"[REMEDIATE] Finished with status={dumped.get('status')} files_changed={dumped.get('files_changed') or []}",
            level="INFO" if dumped.get("status") != "failed" else "ERROR",
        )
        if dumped.get("error"):
            self._log(deployment.id, f"[REMEDIATE:ERROR] {dumped['error']}", level="ERROR")
        return dumped

    async def verify_in_sandbox(self, deployment: Deployment, env: dict[str, str]) -> dict[str, Any] | None:
        """Inspect workspace read-only when standard manifest exists, generate Dockerfile/.dockerignore safely."""
        from agent.run_agent import RunAgent
        from agent.sandbox_tools import SandboxTools

        sandbox_id = self._sandbox(deployment)
        read_tools = SandboxTools(sandbox_id, base_url=self.client.base_url, token=settings.DOCKER_TESTER_TOKEN, read_only=True)
        write_tools = SandboxTools(sandbox_id, base_url=self.client.base_url, token=settings.DOCKER_TESTER_TOKEN)

        async def _emit_log(msg: str, level: str = "INFO") -> None:
            self._log(deployment.id, msg, level=level)

        async def _emit_stage(stage: str, status: str, message: str) -> None:
            try:
                from deployment_events import event_broker
                await event_broker.publish(
                    deployment.id,
                    "STAGE_UPDATE",
                    {"stage": stage, "state": deployment.state.value if hasattr(deployment.state, "value") else str(deployment.state), "status": status, "message": message},
                )
            except Exception:
                pass

        # 1. Detect standard manifests & snapshot lockfiles/git status before inspection
        try:
            top_entries = {str(e).strip("./").lower() for e in read_tools.list_files(".")}
        except Exception:
            top_entries = set()
        standard_manifests = {"package.json", "dockerfile", "requirements.txt", "pyproject.toml", "go.mod", "cargo.toml"}
        has_standard_manifest = bool(top_entries & standard_manifests) or bool(
            (deployment.analysis or {}).get("components")
        )

        # Snapshot pre-inspection status + lockfile hashes to assert immutability
        pre_status = ""
        pre_hashes: dict[str, str] = {}
        try:
            diff_before = await asyncio.to_thread(self.client.diff, sandbox_id)
            pre_status = diff_before.get("status", "")
        except Exception:
            pass
        for fname in ("package.json", "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "requirements.txt"):
            try:
                txt = read_tools.read_file(fname, max_lines=5000)
                pre_hashes[fname] = hashlib.sha256(txt.encode("utf-8", errors="replace")).hexdigest()
            except Exception:
                pass

        # Log masked localhost DB URL readiness warnings if present
        try:
            from secret_catalog import detect_localhost_url_issues
            localhost_issues = detect_localhost_url_issues(env)
            for li in localhost_issues:
                await _emit_log(f"[READINESS:WARN] {li['message']}", level="WARN")
        except Exception:
            localhost_issues = []

        # Extra readiness checks: secrets in browser-exposed variables, and imports that only resolve
        # on case-insensitive filesystems (the sandbox is Linux, so these fail the real build).
        extra_issues: list[dict[str, Any]] = []
        try:
            from secret_catalog import detect_public_secret_vars
            extra_issues.extend(detect_public_secret_vars(env))
        except Exception:
            pass
        try:
            from import_case_check import SANDBOX_SCRIPT, case_issue_dicts
            if SANDBOX_SCRIPT:
                # Fixed, trusted script run read-only through the internal exec (same path read_file uses);
                # the agent-facing run_command deliberately blocks inline Python.
                case_res = await asyncio.to_thread(
                    read_tools._exec,
                    ["python3", "-c", SANDBOX_SCRIPT, "/workspace/repository"],
                    60,
                )
                out_text = (
                    case_res.get("stdout", "") if isinstance(case_res, dict) else getattr(case_res, "stdout", "")
                ) or ""
                mismatches = json.loads(out_text.strip().splitlines()[-1]) if out_text.strip() else []
                extra_issues.extend(case_issue_dicts(mismatches))
        except Exception as exc:
            logger.debug("case-sensitivity check skipped: %s", exc)
        for ei in extra_issues:
            await _emit_log(
                f"[READINESS:{'ERROR' if ei.get('severity') == 'error' else 'WARN'}] {ei['message']}",
                level="ERROR" if ei.get("severity") == "error" else "WARN",
            )

        if has_standard_manifest:
            await _emit_stage("INSTALLING", "SKIPPED", "Skipped (installed during build)")
            await _emit_log("[INSTALLING] Skipped (installed during build) — running read-only inspection only...")
        else:
            await _emit_log(f"[SANDBOX] Starting read-only inspection in {sandbox_id}...")

        run_result = None
        try:
            agent = RunAgent(
                sandbox_id,
                health_window=5,
                tools=read_tools,
                on_log=lambda msg, lvl="INFO": self._log(deployment.id, msg, level=lvl),
                inspection_only=True,
            )
            run_result = await asyncio.to_thread(agent.run)
            health_ok = bool(getattr(run_result, "health_ok", False))
            err_sum = getattr(run_result, "error_summary", "") or ""
            if not has_standard_manifest and not health_ok and err_sum:
                await _emit_log(f"[READINESS:WARN] {err_sum}", level="WARN")
            await _emit_log(
                f"[SANDBOX] Inspection finished: ready={health_ok}" + (f" ({err_sum})" if err_sum else ""),
                level="INFO" if health_ok else "WARN",
            )
            logger.info(
                "RunAgent sandbox inspection finished",
                extra={"deployment_id": deployment.id, "health_ok": health_ok},
            )
        except Exception as exc:
            await _emit_log(f"[SANDBOX] Inspection warning: {exc}", level="WARN")
            logger.warning("RunAgent sandbox inspection encountered non-fatal error: %s", exc)

        # Assert workspace unchanged after inspection; restore if any unexpected diff occurred
        try:
            diff_after = await asyncio.to_thread(self.client.diff, sandbox_id)
            post_status = diff_after.get("status", "")
            mutated = post_status != pre_status
            for fname, digest in pre_hashes.items():
                try:
                    post_txt = read_tools.read_file(fname, max_lines=5000)
                    if hashlib.sha256(post_txt.encode("utf-8", errors="replace")).hexdigest() != digest:
                        mutated = True
                        break
                except Exception:
                    mutated = True
                    break
            if mutated:
                await _emit_log(
                    "[SANDBOX:WARN] Unexpected workspace modification detected after inspection; restoring clean checkout...",
                    level="WARN",
                )
                restore_tools = SandboxTools(sandbox_id, base_url=self.client.base_url, token=settings.DOCKER_TESTER_TOKEN)
                restore_tools.run_command("git checkout -- .", timeout=30)
                restore_tools.run_command("git clean -fd", timeout=30)
        except Exception:
            pass

        analysis = deployment.analysis or {}
        if localhost_issues or extra_issues:
            readiness = analysis.setdefault("readiness", {})
            existing_issues = list(readiness.get("issues") or [])
            existing_ids = {i.get("id") for i in existing_issues if isinstance(i, dict)}
            for li in list(localhost_issues) + extra_issues:
                if li["id"] not in existing_ids:
                    existing_issues.append(li)
            readiness["issues"] = existing_issues
            readiness["warning_count"] = sum(1 for i in existing_issues if i.get("severity") == "warning")

        components = self._components_for(deployment)
        fe_sandbox = _FRONTEND_SANDBOX_IDS.get(deployment.id)
        is_multi = len(components) >= 2
        be_slug = _backend_slug_for(deployment) if is_multi else deployment.slug
        be_comp = next((c for c in components if c.get("component_type") == "backend"), None)
        be_port = int((be_comp or {}).get("port") or 8000)
        be_public_url = settings.get_app_url(be_slug) if be_slug else ""
        be_internal_url = f"http://app-{be_slug}:{be_port}"

        discovered_cmd = None
        discovered_port = None
        if run_result is not None:
            if getattr(run_result, "start_step", None):
                discovered_cmd = run_result.start_step.command
            disc_plan = (getattr(run_result, "discovery", None) or {}).get("plan") or {}
            if not discovered_cmd:
                discovered_cmd = disc_plan.get("start_command")
            discovered_port = disc_plan.get("port")

        wrote_any = False
        for comp in components:
            comp_sandbox = fe_sandbox if (comp.get("workspace") == "frontend" and fe_sandbox) else sandbox_id
            comp_tools = write_tools if comp_sandbox == sandbox_id else SandboxTools(comp_sandbox, base_url=self.client.base_url, token=settings.DOCKER_TESTER_TOKEN)
            context = comp.get("context") or "."
            dockerfile_name = comp.get("dockerfile") or "Dockerfile"
            rel_df = dockerfile_name if context == "." else posixpath.join(context, dockerfile_name)
            dockerfile_content = ""
            try:
                dockerfile_content = comp_tools.read_file(rel_df, max_lines=300)
                has_df = True
            except Exception:
                has_df = False

            if not has_df:
                pkg_rel = "package.json" if context == "." else posixpath.join(context, "package.json")
                pkg_text = ""
                has_nextjs = False
                try:
                    pkg_text = comp_tools.read_file(pkg_rel, max_lines=120) or ""
                    is_node = True
                    has_nextjs = '"next"' in pkg_text
                except Exception:
                    lang = str(comp.get("language") or "").lower()
                    fw = str(comp.get("framework") or "").lower()
                    is_node = lang in ("javascript", "typescript") or fw in ("nextjs", "react", "vite", "vue", "express")
                    has_nextjs = fw == "nextjs"

                extra_env: dict[str, str] = {}
                for k, v in (env or {}).items():
                    if k.startswith(("NEXT_PUBLIC_", "VITE_", "REACT_APP_")) and isinstance(v, str) and v.strip():
                        extra_env[k] = v.strip()
                if is_multi and comp.get("component_type") == "frontend":
                    extra_env.update({
                        "NEXT_PUBLIC_API_URL": be_public_url,
                        "NEXT_PUBLIC_GRAPHQL_URL": f"{be_public_url}/graphql",
                        "VITE_API_URL": be_public_url,
                        "REACT_APP_API_URL": be_public_url,
                        "API_URL": be_public_url,
                        "BACKEND_URL": be_internal_url,
                        "INTERNAL_API_URL": be_internal_url,
                    })

                env_meta = (analysis.get("environment") or {})
                declared_vars = [
                    v.get("key") if isinstance(v, dict) else str(v)
                    for v in (env_meta.get("required_variables") or [])
                ]
                build_env_keys = list(
                    dict.fromkeys(
                        declared_vars
                        + list(env_meta.get("missing_secrets") or [])
                        + list(env_meta.get("auto_generated_secrets") or [])
                        + list((env or {}).keys())
                    )
                )

                start_cmd = comp.get("start_command") or (discovered_cmd if not is_multi or comp.get("component_type") == "backend" else None)
                if has_nextjs and (not start_cmd or start_cmd.strip() in ("next dev", "npm run dev")):
                    if '"start"' in pkg_text:
                        start_cmd = "npm run start"
                    else:
                        start_cmd = "npx next start -H 0.0.0.0 -p 3000"
                port = comp.get("port") or (discovered_port if not is_multi else None)
                has_prisma = (
                    (analysis.get("database") or {}).get("orm") == "prisma"
                    or '"prisma"' in pkg_text
                    or '"@prisma/client"' in pkg_text
                )
                try:
                    from playbooks import (
                        check_lockfile_health,
                        detect_database_need,
                        detect_node_runtime_and_output,
                        detect_session_secret_need,
                        select_package_manager,
                    )
                except ImportError:
                    from apps.backend.playbooks import (
                        check_lockfile_health,
                        detect_database_need,
                        detect_node_runtime_and_output,
                        detect_session_secret_need,
                        select_package_manager,
                    )
                db_need = detect_database_need(analysis, {"package.json": pkg_text})
                needs_sess = detect_session_secret_need(analysis, {"package.json": pkg_text})
                lh_healthy = True
                lh_try_first = False
                chosen_pm = "npm"
                if is_node and pkg_text:
                    pm_files: dict[str, str] = {"package.json": pkg_text}
                    for lf_name, lim in (
                        ("package-lock.json", 50000),
                        ("bun.lock", 50000),
                        ("bun.lockb", 100),
                        ("pnpm-lock.yaml", 50000),
                        ("yarn.lock", 50000),
                    ):
                        rel_lf = lf_name if context == "." else posixpath.join(context, lf_name)
                        try:
                            pm_files[lf_name] = comp_tools.read_file(rel_lf, max_lines=lim)
                        except Exception:
                            pass
                    pm_sel = select_package_manager(pm_files)
                    chosen_pm = pm_sel.package_manager
                    lh_healthy = pm_sel.healthy
                    lh_try_first = _should_try_lockfile_first(pm_files, pm_sel)
                    self._log(
                        deployment.id,
                        f"[SANDBOX:PKG] Chosen package manager: {chosen_pm} (lockfile={pm_sel.lockfile}, {pm_sel.reason})",
                    )
                    if not lh_healthy:
                        self._log(
                            deployment.id,
                            f"[SANDBOX:WARN] Lockfile looks unhealthy ({pm_sel.reason}); "
                            + ("using it first" if lh_try_first else "pinning npm@11.6.0 + clean install")
                            + f" in {rel_df}",
                            level="WARN",
                        )
                    rt_spec = detect_node_runtime_and_output(comp, pkg_text)
                    if rt_spec.runtime == "node_ssr" and rt_spec.start_command:
                        start_cmd = rt_spec.start_command
                        port = port or 3000
                elif isinstance(analysis.get("lockfile_health"), dict):
                    lh_healthy = bool(analysis["lockfile_health"].get("healthy", True))
                dockerfile_content = _build_default_dockerfile(
                    comp,
                    is_node=is_node,
                    start_command=start_cmd,
                    port=port,
                    extra_env=extra_env,
                    has_nextjs=has_nextjs,
                    has_prisma=has_prisma,
                    build_env_keys=build_env_keys,
                    include_database_url=(has_prisma or db_need != "none"),
                    include_session_secret=needs_sess,
                    lockfile_healthy=lh_healthy,
                    lockfile_try_first=lh_try_first,
                    package_manager=chosen_pm,
                    pkg_text=pkg_text,
                )
                comp_tools.write_file(rel_df, dockerfile_content)
                wrote_any = True
                self._log(deployment.id, f"[SANDBOX] Generated production Dockerfile at {rel_df}")

            # Always ensure/merge a safe .dockerignore before docker build
            rel_ignore = ".dockerignore" if context == "." else posixpath.join(context, ".dockerignore")
            try:
                existing_ignore = comp_tools.read_file(rel_ignore, max_lines=500)
            except Exception:
                existing_ignore = None
            merged_ignore = merge_dockerignore(existing_ignore, dockerfile_content=dockerfile_content)
            if existing_ignore is None or merged_ignore.strip() != existing_ignore.strip():
                comp_tools.write_file(rel_ignore, merged_ignore)
                self._log(
                    deployment.id,
                    f"[SANDBOX] {'Generated' if existing_ignore is None else 'Merged'} .dockerignore at {rel_ignore}",
                )

        if wrote_any:
            await _emit_log("[SANDBOX] Refreshing AST scan after Dockerfile generation...")
            try:
                refreshed = await self.scan(deployment)
                if localhost_issues:
                    readiness = refreshed.setdefault("readiness", {})
                    existing_issues = list(readiness.get("issues") or [])
                    existing_ids = {i.get("id") for i in existing_issues if isinstance(i, dict)}
                    for li in localhost_issues:
                        if li["id"] not in existing_ids:
                            existing_issues.append(li)
                    readiness["issues"] = existing_issues
                return refreshed
            except Exception as exc:
                await _emit_log(
                    f"[SANDBOX] Post-verify scan skipped ({exc}); proceeding to container build.",
                    level="WARN",
                )
                logger.warning("Post-verify scan failed non-fatally for %s: %s", deployment.id, exc)
                return None
        return analysis if localhost_issues else None

    async def read_dockerfile_snapshot(self, deployment: Deployment) -> tuple[str, str] | None:
        """Read current target Dockerfile path and contents for regression revert protection."""
        if not deployment.sandbox_id:
            return None
        from agent.sandbox_tools import SandboxTools

        target = deployment.primary_component or (self._components_for(deployment) or [{}])[0]
        context = target.get("context") or "."
        df_name = target.get("dockerfile") or "Dockerfile"
        rel_df = df_name if context == "." else posixpath.join(context, df_name)
        tools = SandboxTools(deployment.sandbox_id, base_url=self.client.base_url, token=settings.DOCKER_TESTER_TOKEN, read_only=True)
        try:
            content = await asyncio.to_thread(tools.read_file, rel_df, max_lines=500)
            return rel_df, content
        except Exception:
            return None

    async def restore_dockerfile_snapshot(self, deployment: Deployment, rel_path: str, content: str) -> bool:
        """Revert Dockerfile to last known good snapshot on build regression."""
        if not deployment.sandbox_id:
            return False
        from agent.sandbox_tools import SandboxTools

        tools = SandboxTools(deployment.sandbox_id, base_url=self.client.base_url, token=settings.DOCKER_TESTER_TOKEN)
        try:
            await asyncio.to_thread(tools.write_file, rel_path, content)
            self._log(deployment.id, f"[REMEDIATE] Reverted {rel_path} to last good snapshot after regression", level="WARN")
            return True
        except Exception as exc:
            logger.warning("Failed to revert Dockerfile snapshot: %s", exc)
            return False

    async def compute_context_hash(self, deployment: Deployment) -> str | None:
        """Compute lightweight hash of workspace diff + Dockerfile to skip redundant image rebuilds."""
        if not deployment.sandbox_id:
            return None
        try:
            diff_res = await asyncio.to_thread(self.client.diff, deployment.sandbox_id)
            snap = await self.read_dockerfile_snapshot(deployment)
            raw = f"{deployment.commit_sha or ''}\n{diff_res.get('status', '')}\n{diff_res.get('diff', '')}\n{snap[1] if snap else ''}"
            return hashlib.sha256(raw.encode("utf-8", errors="replace")).hexdigest()
        except Exception:
            return None

    async def provision_database(self, deployment: Deployment) -> dict[str, Any]:
        self._log(deployment.id, "[DB] Provisioning dedicated PostgreSQL 16 container on isolated DB bridge network...")
        info = await asyncio.to_thread(self.client.provision_database, deployment.id, "app")
        net_name = info.get("network_name")
        if net_name:
            _DB_NETWORKS[deployment.id] = net_name
        self._log(
            deployment.id,
            f"[DB] Postgres ready: container={info.get('container_name')} url={info.get('masked_url')}",
        )
        return info

    async def migrate_database(
        self,
        deployment: Deployment,
        image: str,
        database_url: str,
        db_network: str | None = None,
        *,
        run_seed: bool = False,
    ) -> dict[str, Any]:
        net = db_network or _DB_NETWORKS.get(deployment.id)
        self._log(deployment.id, f"[DB:MIGRATE] Applying Prisma schema{' and seed data' if run_seed else ''}...")
        res = await asyncio.to_thread(
            self.client.migrate_database,
            deployment.id,
            image,
            database_url,
            db_network=net,
            run_seed=run_seed,
        )
        self._log_lines(
            deployment.id,
            "[DB:MIGRATE]",
            res.get("output"),
            tail=60,
            level="INFO" if res.get("migrated") else "WARN",
        )
        return res

    async def cleanup_database(self, deployment: Deployment) -> None:
        _DB_NETWORKS.pop(deployment.id, None)
        try:
            await asyncio.to_thread(self.client.cleanup_database, deployment.id)
        except Exception:
            pass

    async def heal_failure_detailed(
        self,
        deployment: Deployment,
        stage: str,
        failure_summary: str,
        *,
        attempt: int = 1,
        max_attempts: int = 3,
        attempted_rungs: frozenset[tuple[str, str]] | set[tuple[str, str]] | None = None,
        logs_text: str = "",
        failure_class: str | None = None,
    ) -> dict[str, Any]:
        """Run one bounded remediation attempt in offline sandbox with command/file guardrails."""
        from agent.remediation_agent import RemediationOrchestrator
        from agent.sandbox_tools import SandboxTools

        sandbox_id = self._sandbox(deployment)
        tools = SandboxTools(
            sandbox_id,
            base_url=self.client.base_url,
            token=settings.DOCKER_TESTER_TOKEN,
            offline_sandbox=True,
            max_command_timeout=20,
            allow_dockerfile_rewrite=False,
        )
        analysis = deployment.analysis or {}
        target = deployment.primary_component or (self._components_for(deployment) or [{}])[0]
        try:
            from failure_classifier import FailureClass, build_diagnosis_input, classify_failure, verify_llm_evidence
            from playbooks import PlaybookContext, select_playbook_step
        except ImportError:
            from apps.backend.failure_classifier import FailureClass, build_diagnosis_input, classify_failure, verify_llm_evidence
            from apps.backend.playbooks import PlaybookContext, select_playbook_step

        raw_logs = logs_text or failure_summary
        classified = classify_failure(stage, failure_summary, raw_logs)
        if failure_class:
            try:
                from dataclasses import replace as _dc_replace
                classified = _dc_replace(classified, failure_class=FailureClass(failure_class))
            except Exception:
                pass

        self._log(
            deployment.id,
            f"[REMEDIATE] Attempt {attempt}/{max_attempts} in {sandbox_id} (stage={stage}, class={classified.failure_class.value})...",
        )

        # 0. What was learned from this person's earlier deployments, if they turned AI memory on
        recalled_memories_block = ""
        recalled_memories_payload: list[dict[str, Any]] = []
        try:
            from ai_memory import mask_app_secrets, memory_owner, project_name
            from hindsight_memory import RecallResult, default_memory_service

            memory_user = await asyncio.to_thread(memory_owner, deployment.owner_key)
            safe = {}
            if memory_user:
                summary = {"error_summary": classified.short_root_cause or failure_summary}
                safe = await asyncio.to_thread(mask_app_secrets, deployment.id, summary)
            recall_res = RecallResult(source="disabled") if not memory_user else await asyncio.to_thread(
                default_memory_service.recall_for_failure,
                project_id=project_name(deployment),
                framework=str(target.get("framework") or analysis.get("application_type") or "unknown"),
                platform="docker",
                error_class=classified.failure_class.value,
                user_id=memory_user,
                **safe,
            )
            recalled_memories_block = recall_res.format_for_prompt()
            recalled_memories_payload = [
                {
                    "memory_id": m.memory_id,
                    "text": m.text[:400],
                    "worked": m.worked,
                    "same_project": m.same_project,
                    "tags": m.tags,
                }
                for m in recall_res.memories[:5]
            ]
            if recall_res.memories:
                self._log(
                    deployment.id,
                    f"[MEMORY] Recalled {len(recall_res.memories)} past memory item(s) from Hindsight ({recall_res.latency_ms:.0f}ms)",
                )
            elif recall_res.source == "disabled":
                self._log(deployment.id, "[MEMORY] Memory OFF — skipping Hindsight recall")
        except Exception as mem_exc:
            logger.warning("Hindsight recall skipped: %s", mem_exc, extra={"deployment_id": deployment.id})

        context = target.get("context") or "."
        df_name = target.get("dockerfile") or "Dockerfile"
        rel_df = df_name if context == "." else posixpath.join(context, df_name)
        rel_ignore = ".dockerignore" if context == "." else posixpath.join(context, ".dockerignore")
        rel_pkg = "package.json" if context == "." else posixpath.join(context, "package.json")
        rel_lock = "package-lock.json" if context == "." else posixpath.join(context, "package-lock.json")

        # Lightweight pre-remediation diagnostics (FROM tag, .dockerignore, lockfile binding presence)
        diag_facts = ""
        try:
            diag_facts = await asyncio.to_thread(_gather_build_diagnostics, tools, context, rel_df, raw_logs)
            if diag_facts:
                self._log(deployment.id, f"[REMEDIATE:DIAG] {diag_facts}")
        except Exception:
            pass

        # 1. Deterministic playbook ladder first (works with or without an LLM key)
        repo_files: dict[str, str] = {}
        for p in (rel_df, rel_ignore, rel_pkg, rel_lock):
            try:
                limit = 50000 if p == rel_lock else 4000
                repo_files[p] = await asyncio.to_thread(tools.read_file, p, max_lines=limit)
            except Exception as exc:
                if p == rel_lock:
                    logger.warning("Failed to read lockfile '%s' in %s: %s", p, sandbox_id, exc)
        # Also populate unprefixed keys for monorepo subpaths so playbooks can inspect package.json/lockfile
        if context != ".":
            if rel_pkg in repo_files:
                repo_files.setdefault("package.json", repo_files[rel_pkg])
            if rel_lock in repo_files:
                repo_files.setdefault("package-lock.json", repo_files[rel_lock])

        pb_ctx = PlaybookContext(
            failure_class=classified.failure_class,
            failure_summary=failure_summary,
            logs_text=raw_logs,
            dockerfile_path=rel_df,
            dockerignore_path=rel_ignore,
            attempted_rungs=frozenset(attempted_rungs or ()),
        )
        decision = select_playbook_step(repo_files, pb_ctx)
        if decision.preflight_result:
            self._log(deployment.id, f"[REMEDIATE:PREFLIGHT] {decision.preflight_result}")
        for skip_msg in decision.skipped_reasons:
            self._log(deployment.id, f"[REMEDIATE:RUNG] {skip_msg}")
        if decision.patch is not None:
            patch = decision.patch
            changed_files: list[str] = []
            try:
                for path, new_content in patch.file_updates.items():
                    old_content = repo_files.get(path)
                    if old_content is not None and old_content != new_content:
                        # Compute minimal changed hunk and patch via modify_file (respecting allow_dockerfile_rewrite=False)
                        old_lines = old_content.splitlines(keepends=True)
                        new_lines = new_content.splitlines(keepends=True)
                        start = 0
                        while start < len(old_lines) and start < len(new_lines) and old_lines[start] == new_lines[start]:
                            start += 1
                        end_old = len(old_lines)
                        end_new = len(new_lines)
                        while end_old > start and end_new > start and old_lines[end_old - 1] == new_lines[end_new - 1]:
                            end_old -= 1
                            end_new -= 1
                        old_hunk = "".join(old_lines[start:end_old])
                        new_hunk = "".join(new_lines[start:end_new])
                        if old_hunk:
                            await asyncio.to_thread(tools.modify_file, path, old_hunk, new_hunk)
                        else:
                            # Pure insertion: include 1 line of surrounding context so modify_file locates it uniquely
                            ctx_start = max(0, start - 1)
                            ctx_end = min(len(old_lines), end_old + 1)
                            old_ctx = "".join(old_lines[ctx_start:ctx_end])
                            new_ctx = "".join(old_lines[ctx_start:start]) + new_hunk + "".join(old_lines[end_old:ctx_end])
                            await asyncio.to_thread(tools.modify_file, path, old_ctx, new_ctx)
                    elif old_content is None:
                        await asyncio.to_thread(tools.write_file, path, new_content)
                    changed_files.append(path)
            except Exception as exc:
                self._log(
                    deployment.id,
                    f"[REMEDIATE:WARN] Playbook {patch.rung_id} patch rejected: {exc}",
                    level="WARN",
                )
                return {
                    "changed": False,
                    "files_changed": [],
                    "rung_id": patch.rung_id,
                    "preflight": decision.preflight_result,
                    "error": str(exc),
                    "diagnosis": f"Patch rejected: {exc}",
                    "status": "rejected",
                }
            diff_text = ""
            try:
                diff_text = await asyncio.to_thread(tools.git_diff)
            except Exception:
                pass
            if patch.warning:
                self._log(deployment.id, f"[REMEDIATE:WARN] {patch.warning}", level="WARN")
            self._log(
                deployment.id,
                f"[REMEDIATE] Applied deterministic playbook {patch.rung_id}: {patch.diagnosis}",
            )
            self._log(
                deployment.id,
                f"[REMEDIATE:VERIFY] Patch applied ({len(changed_files)} file(s)) — validating changes in sandbox...",
            )
            return {
                "changed": True,
                "files_changed": changed_files,
                "git_diff": diff_text,
                "diagnosis": patch.diagnosis,
                "rung_id": patch.rung_id,
                "preflight": decision.preflight_result,
                "warning": patch.warning,
                "tool_calls": [],
                "status": "completed",
            }

        gemini_key = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
        if not gemini_key:
            self._log(
                deployment.id,
                "[REMEDIATE] LLM fallback disabled: no API key (deterministic playbooks still run).",
                level="WARN",
            )
            return {
                "changed": False,
                "error": "LLM fallback disabled: no API key (deterministic playbooks still run)",
                "warning_code": "LLM_DISABLED",
                "files_changed": [],
            }

        diag_input = build_diagnosis_input(stage, failure_summary, raw_logs, max_chars=8000)
        if diag_facts:
            diag_input = f"{diag_input}\n\n[SANDBOX DIAGNOSTICS]\n{diag_facts}".strip()
        if attempted_rungs:
            failed_list = ", ".join(f"{cat}:{rid}" for cat, rid in sorted(attempted_rungs))
            diag_input = f"{diag_input}\n\n[FAILED RUNGS & SIGNATURES]\nAlready tried and failed: {failed_list}".strip()
        if classified.failure_class == FailureClass.NATIVE_BINARY_MISMATCH:
            issue = {
                "id": "NATIVE_BINARY_MISMATCH",
                "severity": "error",
                "deployment_blocking": True,
                "component": target.get("component_type") or "infrastructure",
                "message": (
                    "Native binary / libc (musl vs glibc) or platform optional-dependency mismatch detected "
                    "(e.g. lightningcss, @rollup/rollup-*, @swc/core, esbuild, sharp, prisma, or *.node addon)."
                ),
                "resolution": {
                    "type": "automated",
                    "agent_allowed": True,
                    "target_path": target.get("dockerfile") or "Dockerfile",
                    "actions": [
                        "FORBIDDEN: Do NOT change the FROM libc family (never switch -slim back to -alpine) and do NOT downgrade Node (keep node:22-slim).",
                        "Treat offline-sandbox build/test output as non-evidence (the sandbox has no network for npm install).",
                        "Read the Dockerfile and apply a minimal targeted patch (e.g. upgrade npm@11.6.0, preserve lockfile with npm ci --include=optional, or install missing system shared libraries).",
                    ],
                },
            }
        else:
            issue = {
                "id": "DOCKER_BUILD_FAILED" if stage == "build" else "RUNTIME_TEST_FAILED",
                "severity": "error",
                "deployment_blocking": True,
                "component": target.get("component_type") or "infrastructure",
                "message": f"{stage.capitalize()} verification failed inside sandbox/container; inspect logs and apply a minimal fix.",
                "resolution": {
                    "type": "automated",
                    "agent_allowed": True,
                    "target_path": target.get("dockerfile") or "Dockerfile",
                    "actions": [
                        f"Diagnose the {stage} failure from the failure logs",
                        "FORBIDDEN: Do NOT change the FROM libc family (never switch -slim to -alpine) and do NOT downgrade Node.",
                        "Treat offline-sandbox build/test output as non-evidence (the sandbox has no network for npm install).",
                        "Make a minimal targeted patch to Dockerfile or entry point (never rewrite package.json or run network installs)",
                    ],
                },
            }
        try:
            orchestrator = RemediationOrchestrator(
                sandbox_id,
                tools=tools,
                require_llm=self.require_llm,
                max_attempts=1,
                on_log=lambda msg, lvl="INFO": self._log(deployment.id, msg, level=lvl),
            )
            result = await asyncio.to_thread(
                orchestrator.remediate,
                [issue],
                analysis,
                diag_input,
                attempt_offset=attempt - 1,
                recalled_memories_block=recalled_memories_block or None,
            )
            # Post-remediation guardrail: verify no node_modules / .next were created in workspace
            try:
                top = {str(e).strip("./") for e in await asyncio.to_thread(tools.list_files, ".")}
                dirty_dirs = [d for d in ("node_modules", ".next") if d in top]
                if dirty_dirs:
                    await asyncio.to_thread(tools.run_command, f"rm -rf {' '.join(dirty_dirs)}", timeout=20)
                    self._log(
                        deployment.id,
                        f"[REMEDIATE:GUARDRAIL] Cleaned forbidden build directories from workspace: {', '.join(dirty_dirs)}",
                        level="WARN",
                    )
            except Exception:
                pass

            dumped = result.model_dump(mode="json")
            root_cause_line = dumped.get("root_cause_line")
            if isinstance(root_cause_line, str) and root_cause_line.strip():
                if not verify_llm_evidence(root_cause_line, raw_logs):
                    self._log(
                        deployment.id,
                        f"[REMEDIATE:WARN] Rejected LLM diagnosis: quoted root_cause_line not found in log ({root_cause_line[:120]})",
                        level="WARN",
                    )
                    return {
                        "changed": False,
                        "files_changed": [],
                        "git_diff": "",
                        "diagnosis": "Rejected ungrounded LLM diagnosis (root_cause_line not in log)",
                        "error": "LLM root_cause_line not found in build log",
                        "status": "rejected",
                    }
            files_changed = list(dumped.get("files_changed") or [])
            citations = list(dumped.get("memory_citations") or [])
            agent_summary = dumped.get("agent_summary")
            if citations:
                self._log(deployment.id, f"[MEMORY:CITE] {citations[0]}")
            if files_changed or dumped.get("status") == "completed":
                self._log(
                    deployment.id,
                    f"[REMEDIATE:VERIFY] Patch synthesized ({len(files_changed)} file(s)) — validating changes in sandbox...",
                )
            return {
                "changed": bool(files_changed) or dumped.get("status") == "completed",
                "files_changed": files_changed,
                "git_diff": dumped.get("git_diff", ""),
                "diagnosis": (dumped.get("user_actions") or [None])[0] or dumped.get("error") or "Applied minimal patch",
                "rung_id": "rung_5_llm_fallback",
                "tool_calls": dumped.get("tool_calls") or [],
                "error": dumped.get("error"),
                "status": dumped.get("status"),
                "agent_summary": agent_summary,
                "memory_citations": citations,
                "recalled_memories": recalled_memories_payload,
            }
        except Exception as exc:
            logger.warning("Gemini self-healing attempt failed: %s", exc)
            return {"changed": False, "files_changed": [], "error": str(exc)}

    async def heal_failure(
        self,
        deployment: Deployment,
        stage: str,
        failure_summary: str,
        *,
        attempt: int = 1,
        max_attempts: int = 3,
    ) -> bool:
        """Invoke Gemini RemediationOrchestrator with real build/runtime failure logs."""
        res = await self.heal_failure_detailed(
            deployment,
            stage,
            failure_summary,
            attempt=attempt,
            max_attempts=max_attempts,
        )
        return bool(res.get("changed"))

    async def _build_with_live_stream(
        self,
        deployment_id: str,
        sandbox_id: str,
        target_id: str,
        sha: str,
        context: str,
        dockerfile: str,
        *,
        prefix: str = "[BUILD]",
        low_memory_mode: bool = False,
    ) -> dict[str, Any]:
        streamed_count = 0
        stop_event = asyncio.Event()

        async def _poll() -> None:
            nonlocal streamed_count
            while not stop_event.is_set():
                try:
                    batch = await asyncio.to_thread(self.client.get_build_logs, sandbox_id, streamed_count)
                    for line in batch.get("lines") or []:
                        if line.strip():
                            self._log(deployment_id, f"{prefix} {line}")
                    streamed_count = int(batch.get("next_offset", streamed_count))
                except Exception:
                    pass
                await asyncio.sleep(0.4)

        poller = asyncio.create_task(_poll())
        try:
            res = await asyncio.to_thread(
                self.client.build,
                sandbox_id,
                target_id,
                sha,
                context,
                dockerfile,
                low_memory_mode=low_memory_mode,
            )
        finally:
            stop_event.set()
            try:
                await asyncio.wait_for(poller, timeout=1.5)
            except Exception:
                poller.cancel()
            # Drain any final lines written just before completion
            try:
                final_batch = await asyncio.to_thread(self.client.get_build_logs, sandbox_id, streamed_count)
                for line in final_batch.get("lines") or []:
                    if line.strip():
                        self._log(deployment_id, f"{prefix} {line}")
                streamed_count = int(final_batch.get("next_offset", streamed_count))
            except Exception:
                pass

        if streamed_count == 0 and res.get("logs"):
            self._log_lines(
                deployment_id,
                prefix,
                res.get("logs"),
                tail=200,
                level="INFO" if res.get("success") else "ERROR",
            )
        return res

    async def _fix_import_case(self, deployment: Deployment, sandbox_id: str) -> None:
        """Correct wrong-case imports in the build checkout (the user's repository is not touched)."""
        try:
            from agent.sandbox_tools import SandboxTools
            from import_case_check import SANDBOX_SCRIPT

            tools = SandboxTools(sandbox_id, base_url=self.client.base_url, token=settings.DOCKER_TESTER_TOKEN)
            res = await asyncio.to_thread(
                tools._exec, ["python3", "-c", SANDBOX_SCRIPT, "/workspace/repository", "--fix"], 60
            )
            if res["exit_code"] != 0:
                raise RuntimeError(((res.get("stderr") or "").strip().splitlines() or ["the check failed"])[-1])
            for fix in json.loads(res["stdout"].strip().splitlines()[-1]):
                self._log(
                    deployment.id,
                    f"[BUILD] Corrected import case in {fix['file']}:{fix['line']}: "
                    f"'{fix['import']}' -> '{fix['suggested']}'. Fix this in your repository too.",
                    level="WARN",
                )
        except Exception as exc:
            self._log(deployment.id, f"[BUILD] Import case correction skipped: {exc}", level="WARN")

    async def build(self, deployment: Deployment, *, low_memory_mode: bool = False) -> dict[str, Any]:
        for sandbox in dict.fromkeys((self._sandbox(deployment), _FRONTEND_SANDBOX_IDS.get(deployment.id))):
            if sandbox:
                await self._fix_import_case(deployment, sandbox)
        components = self._components_for(deployment)
        sha = (deployment.commit_sha or "latest")[:12]
        if len(components) <= 1:
            target = deployment.primary_component or components[0]
            context = target.get("context", ".")
            dockerfile = target.get("dockerfile", "Dockerfile")
            self._log(
                deployment.id,
                f"[BUILD] Building Docker image (context={context}, dockerfile={dockerfile}, sha={sha}"
                + (", low_memory_mode=true" if low_memory_mode else "")
                + ")...",
            )
            res = await self._build_with_live_stream(
                deployment.id,
                self._sandbox(deployment),
                deployment.id,
                sha,
                context,
                dockerfile,
                prefix="[BUILD]",
                low_memory_mode=low_memory_mode,
            )
            if res.get("success"):
                self._log(deployment.id, f"[BUILD] Image ready: {res.get('image')}")
            else:
                self._log(deployment.id, f"[BUILD] Build failed: {res.get('failure_reason') or 'error'}", level="ERROR")
            return res

        # Monorepo / Dual-Repo: build both backend and frontend images
        sandbox_id = self._sandbox(deployment)
        fe_sandbox = _FRONTEND_SANDBOX_IDS.get(deployment.id)
        results: list[dict[str, Any]] = []
        be_image = None
        fe_image = None
        for comp in components:
            ctype = comp.get("component_type") or "app"
            suffix = "be" if ctype == "backend" else "fe"
            comp_sandbox = fe_sandbox if (comp.get("workspace") == "frontend" and fe_sandbox) else sandbox_id
            self._log(deployment.id, f"[BUILD:{ctype.upper()}] Building {ctype} container image...")
            res = await self._build_with_live_stream(
                deployment.id,
                comp_sandbox,
                _component_id(deployment.id, suffix),
                sha,
                comp.get("context", "."),
                comp.get("dockerfile", "Dockerfile"),
                prefix=f"[BUILD:{ctype.upper()}]",
                low_memory_mode=low_memory_mode,
            )
            results.append({"component": ctype, **res})
            if not res.get("success"):
                self._log(deployment.id, f"[BUILD:{ctype.upper()}] Failed: {res.get('failure_reason') or 'error'}", level="ERROR")
                return {
                    "success": False,
                    "failure_reason": f"{ctype} build failed: {res.get('failure_reason') or 'error'}",
                    "logs": res.get("logs", ""),
                    "oom_killed": bool(res.get("oom_killed")),
                    "exit_code": res.get("exit_code"),
                    "build_step": res.get("build_step"),
                    "components": results,
                }
            self._log(deployment.id, f"[BUILD:{ctype.upper()}] Image ready: {res.get('image')}")
            if ctype == "backend":
                be_image = res.get("image")
            else:
                fe_image = res.get("image")

        return {
            "success": True,
            "image": fe_image or be_image,
            "backend_image": be_image,
            "frontend_image": fe_image,
            "components": results,
            "logs": "\n".join(r.get("logs", "") for r in results if r.get("logs")),
        }

    async def test(self, deployment: Deployment, env: dict[str, str]) -> dict[str, Any]:
        components = self._components_for(deployment)
        build_res = deployment.build_result or {}
        if len(components) <= 1 or not build_res.get("backend_image"):
            target = deployment.primary_component or components[0]
            analysis = deployment.analysis or {}
            health_endpoint = analysis.get("health_endpoint") or target.get("health_endpoint")
            db_net = _DB_NETWORKS.get(deployment.id) or (getattr(deployment, "db_config", None) or {}).get("network_name")
            payload = {
                "image": build_res.get("image"),
                "deployment_id": deployment.id,
                "env": env,
                "port": target.get("port"),
                "exposed_ports": target.get("exposed_ports") or [],
                "test_command": target.get("test_command"),
                "health_endpoint": health_endpoint,
                "db_network": db_net,
            }
            self._log(deployment.id, f"[TEST] Running container smoke test for image={payload['image']} port={payload['port'] or 'auto'}...")
            res = await asyncio.to_thread(self.client.test, payload)
            for rw in (res.get("rewritten_env") or []):
                self._log(
                    deployment.id,
                    f"[TEST] Container env rewritten (stored secret unchanged): {rw.get('key')} -> {rw.get('rewritten_host')} ({rw.get('masked_url')})",
                )
            self._log_lines(
                deployment.id,
                "[TEST]",
                res.get("logs") or res.get("stdout") or res.get("test_output"),
                tail=200,
                level="INFO" if res.get("passed") else "ERROR",
            )
            if res.get("passed"):
                self._log(deployment.id, f"[TEST] Container smoke verification PASSED (port={res.get('port')})")
            else:
                self._log(deployment.id, f"[TEST] Verification failed: {res.get('failure_reason') or res.get('error') or 'error'}", level="ERROR")
            return res

        # Monorepo: smoke-test backend first, then frontend
        be_comp = next((c for c in components if c.get("component_type") == "backend"), components[0])
        fe_comp = next((c for c in components if c.get("component_type") == "frontend"), components[-1])

        be_res = await asyncio.to_thread(self.client.test, {
            "image": build_res.get("backend_image"),
            "deployment_id": _component_id(deployment.id, "be"),
            "env": env,
            "port": be_comp.get("port"),
            "exposed_ports": be_comp.get("exposed_ports") or [],
            "test_command": be_comp.get("test_command"),
        })
        if not be_res.get("passed"):
            return {
                "passed": False,
                "failure_reason": f"backend test failed: {be_res.get('failure_reason') or 'error'}",
                "logs": be_res.get("logs", ""),
            }

        be_slug = _backend_slug_for(deployment)
        be_port = be_res.get("port") or be_comp.get("port") or 8000
        be_public_url = settings.get_app_url(be_slug)
        be_internal_url = f"http://app-{be_slug}:{be_port}"
        fe_env = {
            **env,
            "NEXT_PUBLIC_API_URL": be_public_url,
            "VITE_API_URL": be_public_url,
            "REACT_APP_API_URL": be_public_url,
            "API_URL": be_public_url,
            "BACKEND_URL": be_internal_url,
            "INTERNAL_API_URL": be_internal_url,
        }
        fe_res = await asyncio.to_thread(self.client.test, {
            "image": build_res.get("frontend_image") or build_res.get("image"),
            "deployment_id": _component_id(deployment.id, "fe"),
            "env": fe_env,
            "port": fe_comp.get("port"),
            "exposed_ports": fe_comp.get("exposed_ports") or [],
            "test_command": fe_comp.get("test_command"),
        })
        if not fe_res.get("passed"):
            return {
                "passed": False,
                "failure_reason": f"frontend test failed: {fe_res.get('failure_reason') or 'error'}",
                "logs": fe_res.get("logs", ""),
            }
        return {
            **fe_res,
            "backend_port": be_port,
            "logs": (be_res.get("logs", "") + "\n" + fe_res.get("logs", "")).strip(),
        }

    async def deploy(self, deployment: Deployment, env: dict[str, str]) -> dict[str, Any]:
        components = self._components_for(deployment)
        build_res = deployment.build_result or {}
        test_res = deployment.test_result or {}

        if len(components) <= 1 or not build_res.get("backend_image"):
            from slugs import apply_live_url_env_vars

            target = deployment.primary_component or components[0]
            port = test_res.get("port") or target.get("port") or 8000
            db_net = _DB_NETWORKS.get(deployment.id) or (getattr(deployment, "db_config", None) or {}).get("network_name")
            live_url = settings.get_app_url(deployment.slug)
            report = getattr(deployment, "analysis", None) or getattr(deployment, "scan_report", None) or {}
            discovered = list(report.get("env_vars") or [])
            final_env, auto_set_keys, env_warnings = apply_live_url_env_vars(env, live_url, discovered_keys=discovered)
            for w in env_warnings:
                self._log(deployment.id, f"[ENV] Warning: {w}", level="WARNING")
            if auto_set_keys:
                self._log(deployment.id, f"[ENV] Auto-set to live URL ({live_url}): {', '.join(auto_set_keys)}")
            startup_timeout_override = final_env.pop("_DEPLOY_STARTUP_TIMEOUT_SECONDS", None)
            payload: dict[str, Any] = {
                "image": build_res.get("image"),
                "slug": deployment.slug,
                "port": int(port),
                "deployment_id": deployment.id,
                "env": final_env,
                "db_network": db_net,
            }
            if test_res.get("health_endpoint"):
                payload["health_endpoint"] = test_res.get("health_endpoint")
            if startup_timeout_override:
                try:
                    payload["startup_timeout_seconds"] = float(startup_timeout_override)
                except ValueError:
                    pass
            if deployment.owner_key:
                payload["tenant_id"] = deployment.owner_key
            self._log(deployment.id, f"[DEPLOY] Deploying container slug={deployment.slug} image={payload['image']} port={port}...")
            dep = await asyncio.to_thread(self.client.deploy, payload)
            dep["auto_set_env"] = {k: "auto-set to your live URL" for k in auto_set_keys}
            if env_warnings:
                dep["env_warnings"] = env_warnings
            self._log(deployment.id, f"[DEPLOY] Service provisioned -> {dep.get('url') or 'pending URL'}")
            return dep

        # Monorepo: deploy backend first, then frontend wired to backend
        be_comp = next((c for c in components if c.get("component_type") == "backend"), components[0])
        fe_comp = next((c for c in components if c.get("component_type") == "frontend"), components[-1])
        be_slug = _backend_slug_for(deployment)
        be_port = int(test_res.get("backend_port") or be_comp.get("port") or 8000)

        be_payload: dict[str, Any] = {
            "image": build_res.get("backend_image"),
            "slug": be_slug,
            "port": be_port,
            "deployment_id": deployment.id,
            "env": env,
        }
        if deployment.owner_key:
            be_payload["tenant_id"] = deployment.owner_key
        be_dep = await asyncio.to_thread(self.client.deploy, be_payload)

        be_public_url = be_dep.get("url") or settings.get_app_url(be_slug)
        be_internal_url = f"http://app-{be_slug}:{be_port}"
        fe_port = int(test_res.get("port") or fe_comp.get("port") or 3000)
        fe_env = {
            **env,
            "PORT": str(fe_port),
            "NEXT_PUBLIC_API_URL": be_public_url,
            "NEXT_PUBLIC_GRAPHQL_URL": f"{be_public_url}/graphql",
            "VITE_API_URL": be_public_url,
            "REACT_APP_API_URL": be_public_url,
            "API_URL": be_public_url,
            "BACKEND_URL": be_internal_url,
            "INTERNAL_API_URL": be_internal_url,
        }
        fe_payload: dict[str, Any] = {
            "image": build_res.get("frontend_image") or build_res.get("image"),
            "slug": deployment.slug,
            "port": fe_port,
            "deployment_id": deployment.id,
            "env": fe_env,
        }
        if deployment.owner_key:
            fe_payload["tenant_id"] = deployment.owner_key
        fe_dep = await asyncio.to_thread(self.client.deploy, fe_payload)
        return {
            **fe_dep,
            "backend_url": be_public_url,
            "backend_slug": be_slug,
        }

    async def rollback(self, deployment: Deployment, previous_image: str, env: dict[str, str] | None = None) -> dict[str, Any]:
        components = self._components_for(deployment)
        test_res = deployment.test_result or {}
        target = deployment.primary_component or (components[0] if components else {})
        port = test_res.get("port") or target.get("port") or 8000
        db_net = _DB_NETWORKS.get(deployment.id) or (getattr(deployment, "db_config", None) or {}).get("network_name")
        payload = {
            "previous_image": previous_image,
            "port": int(port),
            "deployment_id": deployment.id,
            "env": env or {},
            "db_network": db_net,
        }
        if deployment.owner_key:
            payload["tenant_id"] = deployment.owner_key
        return await asyncio.to_thread(self.client.rollback_app, deployment.slug, payload)

    async def verify_live_health(self, deployment: Deployment, deployment_result: dict[str, Any]) -> dict[str, Any]:
        """Verify deployed container responds with HTTP 2xx before transitioning to LIVE."""
        import httpx

        app_url = str(deployment_result.get("url") or "").strip()
        if not app_url:
            return {"healthy": False, "error": "Deployed service returned no reachable URL"}

        health_endpoint = (deployment.analysis or {}).get("health_endpoint")
        paths_to_probe: list[str] = []
        for raw_ep in [health_endpoint, "/api/health", "/healthz", "/health", "/"]:
            if not raw_ep:
                continue
            norm = raw_ep if raw_ep.startswith("/") else f"/{raw_ep}"
            if norm not in paths_to_probe:
                paths_to_probe.append(norm)

        self._log(deployment.id, f"[HEALTH] Probing live endpoint {app_url} (candidates={paths_to_probe})...")
        for attempt in range(8):
            try:
                inspected = await asyncio.to_thread(
                    self.client.inspect_app,
                    deployment.id,
                    deployment.slug,
                    app_url,
                    health_endpoint=health_endpoint,
                )
                if inspected and inspected.get("state") in ("RUNNING", "LIVE"):
                    probe = (inspected.get("last_test_result") or {})
                    if probe.get("passed", True):
                        if app_url.startswith("https://"):
                            from live_verifier import run_browser_smoke_check, verify_public_reachability

                            pub = await verify_public_reachability(app_url, paths_to_probe, router_bind=settings.APPS_ROUTER_BIND)
                            if not pub.get("ok"):
                                self._log(
                                    deployment.id,
                                    f"[HEALTH] Public reachability check failed ({pub.get('cause')}): {pub.get('detail')} -> {pub.get('next_action')}",
                                    level="ERROR",
                                )
                                return {
                                    "healthy": False,
                                    "error": pub.get("detail") or f"Public reachability failed for {app_url}",
                                    "cause": pub.get("cause"),
                                    "next_action": pub.get("next_action"),
                                }
                            smoke = await run_browser_smoke_check(app_url)
                            if not smoke.get("ok"):
                                self._log(
                                    deployment.id,
                                    f"[HEALTH] Browser smoke check failed ({smoke.get('cause')}): {smoke.get('detail')}",
                                    level="ERROR",
                                )
                                return {
                                    "healthy": False,
                                    "error": smoke.get("detail") or "Browser smoke check failed",
                                    "cause": smoke.get("cause"),
                                    "next_action": smoke.get("next_action"),
                                }
                        self._log(
                            deployment.id,
                            f"[HEALTH] Verified live container state={inspected.get('state')} target={probe.get('probe_target', paths_to_probe[0])} (200 OK)",
                        )
                        return {
                            "healthy": True,
                            "status_code": probe.get("probe_status_code", 200),
                            "url": app_url,
                            "use_live_state": True,
                            "latency_ms": probe.get("probe_latency_ms") or probe.get("latency_ms"),
                            "target": probe.get("probe_target"),
                        }
            except Exception:
                pass
            try:
                async with httpx.AsyncClient(timeout=2.5, follow_redirects=False) as http:
                    for path in paths_to_probe:
                        resp = await http.get(f"{app_url.rstrip('/')}{path}")
                        limit = 400 if path != "/" else 500
                        if 200 <= resp.status_code < limit:
                            self._log(deployment.id, f"[HEALTH] {path} returned HTTP {resp.status_code} (OK)")
                            return {"healthy": True, "status_code": resp.status_code, "url": app_url, "use_live_state": True, "target": path}
            except Exception:
                pass
            self._log(deployment.id, f"[HEALTH] Probe attempt {attempt + 1}/8 waiting for route/startup...", level="WARN")
            await asyncio.sleep(1.2)
        self._log(deployment.id, f"[HEALTH] Live health probe failed for {app_url}", level="ERROR")
        return {"healthy": False, "error": f"Live health probe failed for {app_url}"}

    async def cleanup(self, deployment: Deployment) -> None:
        if deployment.sandbox_id:
            await asyncio.to_thread(self.client.delete_workspace, deployment.sandbox_id)
        fe_sandbox = _FRONTEND_SANDBOX_IDS.pop(deployment.id, None)
        if fe_sandbox:
            await asyncio.to_thread(self.client.delete_workspace, fe_sandbox)

    async def stop_app(self, deployment: Deployment) -> dict[str, Any]:
        res = await asyncio.to_thread(self.client.stop_app, deployment.slug)
        be_slug = (deployment.deployment_result or {}).get("backend_slug")
        if be_slug:
            try:
                await asyncio.to_thread(self.client.stop_app, be_slug)
            except Exception:
                pass
        return res

    async def start_app(self, deployment: Deployment) -> dict[str, Any]:
        be_slug = (deployment.deployment_result or {}).get("backend_slug")
        if be_slug:
            try:
                await asyncio.to_thread(self.client.start_app, be_slug)
            except Exception:
                pass
        return await asyncio.to_thread(self.client.start_app, deployment.slug)

    async def remove_app(self, deployment: Deployment) -> dict[str, Any]:
        await self.cleanup_database(deployment)
        has_runtime = bool(deployment.deployment_result) or deployment.state in {
            DeploymentState.DEPLOYING,
            DeploymentState.RUNNING,
            DeploymentState.LIVE,
            DeploymentState.STOPPED,
        }
        try:
            res = await asyncio.to_thread(self.client.remove_app, deployment.slug)
        except Exception:
            if not has_runtime:
                return {"removed": False, "skipped": "no_runtime_container"}
            raise
        be_slug = (deployment.deployment_result or {}).get("backend_slug")
        if be_slug:
            try:
                await asyncio.to_thread(self.client.remove_app, be_slug)
            except Exception:
                pass
        return res

    async def remove_app_strict(self, deployment: Deployment) -> None:
        """Remove the app containers and then the database; raise if any of it is still there."""
        for slug in filter(None, (deployment.slug, (deployment.deployment_result or {}).get("backend_slug"))):
            if (await asyncio.to_thread(self.client.remove_app, slug)).get("failed"):
                raise RuntimeError("Could not remove the app container")
        _DB_NETWORKS.pop(deployment.id, None)
        # After the app: Docker refuses to remove a network that a container still uses.
        report = await asyncio.to_thread(self.client.cleanup_database, deployment.id)
        left = [kind for kind in report.get("failed", []) if kind != "network"]
        if left:
            raise RuntimeError(f"Could not remove the database {' and '.join(left)}")

    @staticmethod
    def _sandbox(deployment: Deployment) -> str:
        if not deployment.sandbox_id:
            raise RuntimeError("Deployment has no workspace sandbox")
        return deployment.sandbox_id
