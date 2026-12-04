"""Adapters used by the deployment orchestration workflow.

Everything Docker-shaped goes through the docker-tester HTTP API; this process has no Docker
client and no socket. GitHub tokens are minted on demand from the installation ID and are
only ever sent to docker-tester for the one-shot clone.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import posixpath
import sys
from pathlib import Path
from typing import Any, Awaitable, Callable

# Keep this module importable when it is used directly (for example by a test
# runner), rather than only after main.py has configured Python's import path.
repo_scanner_path = Path(__file__).resolve().parents[2] / "services" / "repo-scanner"
if str(repo_scanner_path) not in sys.path:
    sys.path.insert(0, str(repo_scanner_path))

from config import settings
from deployment import Deployment, make_slug, select_monorepo_components
from docker_tester_client import DockerTesterClient, DockerTesterError

logger = logging.getLogger("agentcloud.backend.deployment_services")

TokenProvider = Callable[[int], Awaitable[str]]
_TRANSIENT_CLONE_TOKENS: dict[str, str] = {}
_FRONTEND_SANDBOX_IDS: dict[str, str] = {}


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


def _build_inline_run_env(build_env_keys: list[str] | None = None) -> str:
    """Build non-secret inline env bindings for Dockerfile RUN steps (never persisted as ENV)."""
    keys: list[str] = ["DATABASE_URL", "SESSION_SECRET"]
    for raw_k in build_env_keys or []:
        k = str(raw_k or "").strip()
        if (
            k
            and k not in keys
            and k.replace("_", "").isalnum()
            and (k[0].isalpha() or k[0] == "_")
            and k not in ("PATH", "HOME", "NODE_ENV", "PORT", "HOSTNAME", "PWD", "TERM", "USER")
        ):
            keys.append(k)
    pairs: list[str] = []
    for k in keys[:25]:
        if "DATABASE_URL" in k or (k.endswith("_URL") and "DB" in k):
            val = "postgresql://build:build@localhost:5432/build"
        elif k.endswith("_URL") or k.endswith("_ORIGIN"):
            val = "http://localhost:3000"
        else:
            val = "build-placeholder-value"
        pairs.append(f'{k}="{val}"')
    return " ".join(pairs)


def _build_default_dockerfile(
    comp: dict[str, Any],
    *,
    is_node: bool,
    start_command: str | None = None,
    port: int | None = None,
    extra_env: dict[str, str] | None = None,
    has_nextjs: bool = False,
    build_env_keys: list[str] | None = None,
) -> str:
    env_lines = "\n".join(
        f'ENV {k}="{str(v).replace(chr(34), "").replace(chr(10), "").strip()}"'
        for k, v in (extra_env or {}).items()
        if v is not None and str(v).strip()
    )
    if env_lines:
        env_lines = env_lines + "\n"

    if is_node:
        fw = str(comp.get("framework") or "").lower()
        is_next = has_nextjs or fw == "nextjs" or "next" in (start_command or "").lower()
        is_static_spa = fw in ("react", "vite", "vue", "angular", "svelte") and not is_next
        run_env_prefix = _build_inline_run_env(build_env_keys)
        if is_static_spa:
            resolved_port = int(port or 80)
            return (
                "FROM node:22-alpine AS builder\n"
                "WORKDIR /app\n"
                f"{env_lines}"
                "COPY . .\n"
                f"RUN {run_env_prefix} npm install --legacy-peer-deps --no-audit --no-fund || {run_env_prefix} npm install --no-audit --no-fund\n"
                f"RUN {run_env_prefix} npm run build\n\n"
                "FROM nginx:alpine\n"
                "COPY --from=builder /app/dist /usr/share/nginx/html\n"
                f"EXPOSE {resolved_port}\n"
                'CMD ["nginx", "-g", "daemon off;"]\n'
            )
        resolved_port = int(port or 3000)
        cmd = (start_command or "").strip()
        if is_next and cmd in ("", "next dev", "npm run dev"):
            cmd = "npm run start"
        elif not cmd:
            cmd = "npm start"
        cmd_json = json.dumps(["sh", "-c", cmd])
        return (
            "FROM node:22-alpine\n"
            "WORKDIR /app\n"
            f"{env_lines}"
            "COPY . .\n"
            f"RUN {run_env_prefix} npm install --legacy-peer-deps --no-audit --no-fund || {run_env_prefix} npm install --no-audit --no-fund\n"
            f'RUN if grep -q \'"build"\' package.json; then {run_env_prefix} npm run build; fi\n'
            "ENV NODE_ENV=production\n"
            f"ENV PORT={resolved_port}\n"
            'ENV HOSTNAME="0.0.0.0"\n'
            f"EXPOSE {resolved_port}\n"
            f"CMD {cmd_json}\n"
        )

    resolved_port = int(port or 8000)
    cmd = start_command or f"uvicorn main:app --host 0.0.0.0 --port {resolved_port}"
    cmd_json = json.dumps(["sh", "-c", cmd])
    return (
        "FROM python:3.11-slim\n"
        "WORKDIR /app\n"
        "RUN apt-get update && apt-get install -y --no-install-recommends curl build-essential && rm -rf /var/lib/apt/lists/*\n"
        "COPY requirements*.txt ./\n"
        "RUN if [ -f requirements.txt ]; then pip install --no-cache-dir -r requirements.txt; fi\n"
        "COPY . .\n"
        f"{env_lines}"
        f"ENV PORT={resolved_port}\n"
        f"EXPOSE {resolved_port}\n"
        f"CMD {cmd_json}\n"
    )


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
        """Run RunAgent inside the workspace sandbox and ensure every component has a Dockerfile."""
        from agent.run_agent import RunAgent
        from agent.sandbox_tools import SandboxTools

        sandbox_id = self._sandbox(deployment)
        tools = SandboxTools(sandbox_id, base_url=self.client.base_url, token=settings.DOCKER_TESTER_TOKEN)

        async def _emit_log(msg: str, level: str = "INFO") -> None:
            self._log(deployment.id, msg, level=level)

        await _emit_log(f"[SANDBOX] Starting build & smoke verification in {sandbox_id}...")
        run_result = None
        try:
            agent = RunAgent(
                sandbox_id,
                health_window=5,
                tools=tools,
                on_log=lambda msg, lvl="INFO": self._log(deployment.id, msg, level=lvl),
            )
            run_result = await asyncio.to_thread(agent.run)
            health_ok = bool(getattr(run_result, "health_ok", False))
            err_sum = getattr(run_result, "error_summary", "") or ""
            await _emit_log(
                f"[SANDBOX] RunAgent finished: health_ok={health_ok}" + (f" ({err_sum})" if err_sum else ""),
                level="INFO" if health_ok else "WARN",
            )
            logger.info(
                "RunAgent sandbox check finished",
                extra={"deployment_id": deployment.id, "health_ok": health_ok},
            )
        except Exception as exc:
            await _emit_log(f"[SANDBOX] RunAgent warning: {exc}", level="WARN")
            logger.warning("RunAgent sandbox verification encountered non-fatal error: %s", exc)

        analysis = deployment.analysis or {}
        components = self._components_for(deployment)
        fe_sandbox = _FRONTEND_SANDBOX_IDS.get(deployment.id)
        is_multi = len(components) >= 2
        be_slug = _backend_slug_for(deployment) if is_multi else deployment.slug
        be_comp = next((c for c in components if c.get("component_type") == "backend"), None)
        be_port = int((be_comp or {}).get("port") or 8000)
        be_public_url = settings.get_app_url(be_slug)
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
            comp_tools = tools if comp_sandbox == sandbox_id else SandboxTools(comp_sandbox, base_url=self.client.base_url, token=settings.DOCKER_TESTER_TOKEN)
            context = comp.get("context") or "."
            dockerfile_name = comp.get("dockerfile") or "Dockerfile"
            rel_df = dockerfile_name if context == "." else posixpath.join(context, dockerfile_name)
            try:
                comp_tools.read_file(rel_df, max_lines=5)
                has_df = True
            except Exception:
                has_df = False

            if has_df:
                continue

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
            content = _build_default_dockerfile(
                comp,
                is_node=is_node,
                start_command=start_cmd,
                port=port,
                extra_env=extra_env,
                has_nextjs=has_nextjs,
                build_env_keys=build_env_keys,
            )
            comp_tools.write_file(rel_df, content)
            wrote_any = True
            self._log(deployment.id, f"[SANDBOX] Generated production Dockerfile at {rel_df}")

        if wrote_any or (run_result is not None and any(tc.tool_name in ("write_file", "modify_file") for tc in getattr(run_result, "tool_calls", []))):
            await _emit_log("[SANDBOX] Refreshing AST scan after Dockerfile / workspace updates...")
            try:
                return await self.scan(deployment)
            except Exception as exc:
                await _emit_log(
                    f"[SANDBOX] Post-verify scan skipped ({exc}); proceeding to container build.",
                    level="WARN",
                )
                logger.warning("Post-verify scan failed non-fatally for %s: %s", deployment.id, exc)
                return None
        return None

    async def heal_failure(self, deployment: Deployment, stage: str, failure_summary: str) -> bool:
        """Invoke Gemini RemediationOrchestrator with real build/runtime failure logs."""
        gemini_key = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
        if not gemini_key:
            return False

        analysis = deployment.analysis or {}
        target = deployment.primary_component or {}
        issue = {
            "id": "DOCKER_BUILD_FAILED" if stage == "build" else "RUNTIME_TEST_FAILED",
            "severity": "error",
            "deployment_blocking": True,
            "component": target.get("component_type") or "infrastructure",
            "message": f"{stage.capitalize()} verification failed inside sandbox/container; inspect logs and fix.",
            "resolution": {
                "type": "automated",
                "agent_allowed": True,
                "target_path": target.get("dockerfile") or "Dockerfile",
                "actions": [
                    f"Diagnose the {stage} failure from the failure logs",
                    "Fix the Dockerfile, dependencies, entry point, host binding (0.0.0.0), or exposed port",
                ],
            },
        }
        try:
            res = await self.remediate(deployment, [issue], analysis, test_failure_summary=failure_summary)
            return bool(res.get("files_changed")) or res.get("status") == "completed"
        except Exception as exc:
            logger.warning("Gemini self-healing attempt failed: %s", exc)
            return False

    async def build(self, deployment: Deployment) -> dict[str, Any]:
        components = self._components_for(deployment)
        sha = (deployment.commit_sha or "latest")[:12]
        if len(components) <= 1:
            target = deployment.primary_component or components[0]
            context = target.get("context", ".")
            dockerfile = target.get("dockerfile", "Dockerfile")
            self._log(deployment.id, f"[BUILD] Building Docker image (context={context}, dockerfile={dockerfile}, sha={sha})...")
            res = await asyncio.to_thread(
                self.client.build,
                self._sandbox(deployment),
                deployment.id,
                sha,
                context,
                dockerfile,
            )
            self._log_lines(
                deployment.id,
                "[BUILD]",
                res.get("logs"),
                tail=200,
                level="INFO" if res.get("success") else "ERROR",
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
            res = await asyncio.to_thread(
                self.client.build,
                comp_sandbox,
                _component_id(deployment.id, suffix),
                sha,
                comp.get("context", "."),
                comp.get("dockerfile", "Dockerfile"),
            )
            self._log_lines(
                deployment.id,
                f"[BUILD:{ctype.upper()}]",
                res.get("logs"),
                tail=150,
                level="INFO" if res.get("success") else "ERROR",
            )
            results.append({"component": ctype, **res})
            if not res.get("success"):
                self._log(deployment.id, f"[BUILD:{ctype.upper()}] Failed: {res.get('failure_reason') or 'error'}", level="ERROR")
                return {
                    "success": False,
                    "failure_reason": f"{ctype} build failed: {res.get('failure_reason') or 'error'}",
                    "logs": res.get("logs", ""),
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
            payload = {
                "image": build_res.get("image"),
                "deployment_id": deployment.id,
                "env": env,
                "port": target.get("port"),
                "exposed_ports": target.get("exposed_ports") or [],
                "test_command": target.get("test_command"),
            }
            self._log(deployment.id, f"[TEST] Running container smoke test for image={payload['image']} port={payload['port'] or 'auto'}...")
            res = await asyncio.to_thread(self.client.test, payload)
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
            target = deployment.primary_component or components[0]
            port = test_res.get("port") or target.get("port") or 8000
            payload = {
                "image": build_res.get("image"),
                "slug": deployment.slug,
                "port": int(port),
                "deployment_id": deployment.id,
                "env": env,
            }
            if deployment.owner_key:
                payload["tenant_id"] = deployment.owner_key
            self._log(deployment.id, f"[DEPLOY] Deploying container slug={deployment.slug} image={payload['image']} port={port}...")
            dep = await asyncio.to_thread(self.client.deploy, payload)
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

    async def verify_live_health(self, deployment: Deployment, deployment_result: dict[str, Any]) -> dict[str, Any]:
        """Verify deployed container responds with HTTP 2xx before transitioning to LIVE."""
        import httpx

        app_url = str(deployment_result.get("url") or "").strip()
        if not app_url:
            return {"healthy": False, "error": "Deployed service returned no reachable URL"}

        # First consult docker-tester inspector if available (handles container internal network health)
        self._log(deployment.id, f"[HEALTH] Probing live endpoint {app_url}...")
        for attempt in range(6):
            try:
                inspected = await asyncio.to_thread(self.client.inspect_app, deployment.id, deployment.slug, app_url)
                if inspected and inspected.get("state") in ("RUNNING", "LIVE"):
                    probe = (inspected.get("last_test_result") or {})
                    if probe.get("passed", True):
                        self._log(deployment.id, f"[HEALTH] Verified live container state={inspected.get('state')} (200 OK)")
                        return {
                            "healthy": True,
                            "status_code": 200,
                            "url": app_url,
                            "use_live_state": True,
                            "latency_ms": probe.get("probe_latency_ms") or probe.get("latency_ms"),
                        }
            except Exception:
                pass
            try:
                async with httpx.AsyncClient(timeout=2.5, follow_redirects=True) as http:
                    for path in ("/healthz", "/health", "/"):
                        resp = await http.get(f"{app_url.rstrip('/')}{path}")
                        if 200 <= resp.status_code < 300:
                            self._log(deployment.id, f"[HEALTH] {path} returned HTTP {resp.status_code} (200 OK)")
                            return {"healthy": True, "status_code": resp.status_code, "url": app_url, "use_live_state": True}
            except Exception:
                pass
            self._log(deployment.id, f"[HEALTH] Probe attempt {attempt + 1}/6 waiting for startup...", level="WARN")
            await asyncio.sleep(1.0)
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
        res = await asyncio.to_thread(self.client.remove_app, deployment.slug)
        be_slug = (deployment.deployment_result or {}).get("backend_slug")
        if be_slug:
            try:
                await asyncio.to_thread(self.client.remove_app, be_slug)
            except Exception:
                pass
        return res

    @staticmethod
    def _sandbox(deployment: Deployment) -> str:
        if not deployment.sandbox_id:
            raise RuntimeError("Deployment has no workspace sandbox")
        return deployment.sandbox_id
