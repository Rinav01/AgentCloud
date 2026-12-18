"""
memory_demo.py
--------------
Seeded 5-deployment demo exercising the real HindsightMemoryService +
RemediationOrchestrator path on the dedicated `agentcloud-demo` bank.
"""

from __future__ import annotations

import sys
import time
from pathlib import Path
from typing import Any

_REPO_ROOT = Path(__file__).resolve().parents[2]
_SCANNER_ROOT = _REPO_ROOT / "services" / "repo-scanner"
for _p in (str(_REPO_ROOT), str(_SCANNER_ROOT)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from agent.llm_providers import FunctionCall
from agent.remediation_agent import RemediationOrchestrator

try:
    from hindsight_memory import DeploymentMemoryRecord, HindsightMemoryService, default_memory_service
except ImportError:
    from apps.backend.hindsight_memory import DeploymentMemoryRecord, HindsightMemoryService, default_memory_service


DEMO_SCENARIOS: list[dict[str, Any]] = [
    {
        "project_id": "acme/billing-api",
        "framework": "fastapi",
        "runtime": "python",
        "error_class": "ENV_VAR_MISSING",
        "error_signature": "KeyError: 'STRIPE_SECRET_KEY' during FastAPI startup in app/config.py",
        "log_excerpt": "Traceback (most recent call last):\n  File 'app/main.py', line 12, in <module>\n    STRIPE_KEY = os.environ['STRIPE_SECRET_KEY']\nKeyError: 'STRIPE_SECRET_KEY'",
        "dockerfile": "FROM python:3.11-slim\nWORKDIR /app\nCOPY . .\nCMD [\"uvicorn\", \"app.main:app\", \"--host\", \"0.0.0.0\", \"--port\", \"8000\"]\n",
        "fix_target": "CMD [\"uvicorn\", \"app.main:app\", \"--host\", \"0.0.0.0\", \"--port\", \"8000\"]",
        "fix_replacement": "ENV STRIPE_SECRET_KEY=${STRIPE_SECRET_KEY}\nCMD [\"uvicorn\", \"app.main:app\", \"--host\", \"0.0.0.0\", \"--port\", \"8000\"]",
        "fix_action": "Declare runtime env STRIPE_SECRET_KEY and guard startup config with os.getenv",
        "base_retries": 3,
        "base_duration": 24.5,
    },
    {
        "project_id": "acme/shop-web",
        "framework": "nextjs",
        "runtime": "node",
        "error_class": "BUILD_COMMAND_ERROR",
        "error_signature": "Error: @prisma/client did not initialize yet. Please run 'prisma generate' before 'next build'.",
        "log_excerpt": "Creating an optimized production build ...\nError: @prisma/client did not initialize yet. Please run \"prisma generate\" and try to import it again.",
        "dockerfile": "FROM node:22-slim\nWORKDIR /app\nCOPY . .\nRUN npm ci\nRUN npm run build\nCMD [\"npm\", \"start\"]\n",
        "fix_target": "RUN npm run build",
        "fix_replacement": "RUN npx prisma generate && npm run build",
        "fix_action": "Prepend npx prisma generate before npm run build in Dockerfile",
        "base_retries": 2,
        "base_duration": 18.0,
    },
    {
        "project_id": "acme/portal-ui",
        "framework": "nextjs",
        "runtime": "node",
        "error_class": "PORT_BIND_ERROR",
        "error_signature": "Healthcheck failed: Next.js bound to 127.0.0.1:3000 instead of 0.0.0.0:3000",
        "log_excerpt": "▲ Next.js 15.5.0\n  - Local: http://127.0.0.1:3000\nERROR: Container failed HTTP readiness probe on 0.0.0.0:3000 (connection refused)",
        "dockerfile": "FROM node:22-slim\nWORKDIR /app\nCOPY . .\nENV PORT=3000\nCMD [\"npm\", \"run\", \"start\"]\n",
        "fix_target": "ENV PORT=3000",
        "fix_replacement": "ENV PORT=3000 HOSTNAME=0.0.0.0",
        "fix_action": "Set HOSTNAME=0.0.0.0 alongside PORT=3000 so Next.js listens on all interfaces",
        "base_retries": 2,
        "base_duration": 16.4,
    },
    {
        "project_id": "acme/checkout-app",
        "framework": "nextjs",
        "runtime": "node",
        "error_class": "PORT_BIND_ERROR",
        "error_signature": "Healthcheck failed: Next.js bound to 127.0.0.1:3000 instead of 0.0.0.0:3000",
        "log_excerpt": "▲ Next.js 15.5.0\n  - Local: http://127.0.0.1:3000\nERROR: Replacement container checkout-app failed readiness check on port 3000",
        "dockerfile": "FROM node:22-slim\nWORKDIR /app\nCOPY . .\nENV PORT=3000\nCMD [\"npm\", \"run\", \"start\"]\n",
        "fix_target": "ENV PORT=3000",
        "fix_replacement": "ENV PORT=3000 HOSTNAME=0.0.0.0",
        "fix_action": "Set HOSTNAME=0.0.0.0 alongside PORT=3000 so Next.js listens on all interfaces",
        "base_retries": 2,
        "base_duration": 15.2,
    },
    {
        "project_id": "acme/checkout-web-v2",
        "framework": "nextjs",
        "runtime": "node",
        "error_class": "BUILD_COMMAND_ERROR",
        "error_signature": "Error: @prisma/client did not initialize yet. Please run 'prisma generate' before 'next build'.",
        "log_excerpt": "Failed to compile.\nError: @prisma/client did not initialize yet. Please run \"prisma generate\" before \"next build\".",
        "dockerfile": "FROM node:22-slim\nWORKDIR /app\nCOPY . .\nRUN npm ci\nRUN npm run build\nCMD [\"npm\", \"start\"]\n",
        "fix_target": "RUN npm run build",
        "fix_replacement": "RUN npx prisma generate && npm run build",
        "fix_action": "Prepend npx prisma generate before npm run build in Dockerfile",
        "base_retries": 2,
        "base_duration": 17.5,
    },
]


class _DemoTools:
    def __init__(self, dockerfile: str) -> None:
        self.files = {"Dockerfile": dockerfile}

    def list_files(self, path: str = ".") -> list[str]:
        return ["Dockerfile", "package.json"]

    def read_file(self, path: str, max_lines: int = 500) -> str:
        return self.files.get(path, "")

    def modify_file(self, path: str, target: str, replacement: str) -> str:
        if target not in self.files.get(path, ""):
            raise RuntimeError(f"Target not found in {path}")
        self.files[path] = self.files[path].replace(target, replacement, 1)
        return f"Updated {path}"

    def git_diff(self) -> str:
        return self.files.get("Dockerfile", "")

    def run_analyzer(self) -> str:
        return '{"readiness": {"blocking_count": 0, "issues": []}}'


class _DemoMemoryAwareProvider:
    """Drives RemediationOrchestrator: multi-step without memory, 1-shot + cited with recalled memory."""

    def __init__(self, scenario: dict[str, Any]) -> None:
        self.scenario = scenario
        self.messages: list[dict[str, str]] = []
        self.model_name = "agentcloud-demo-planner"
        self._has_memory = False
        self._turn = 0

    def send_message(self, user_prompt: str, system_prompt: str = "") -> list[FunctionCall]:
        err_tag = f"error:{self.scenario['error_class'].lower()}"
        has_relevant_mem = (
            "Recalled Hindsight Memories" in user_prompt
            and "[WORKED]" in user_prompt
            and (err_tag in user_prompt.lower() or self.scenario["error_class"] in user_prompt)
        )
        self._has_memory = has_relevant_mem
        self.messages = [{"role": "user", "content": user_prompt}]
        self._turn = 1
        if self._has_memory:
            return [
                FunctionCall(
                    id="0",
                    name="modify_file",
                    args={
                        "path": "Dockerfile",
                        "target": self.scenario["fix_target"],
                        "replacement": self.scenario["fix_replacement"],
                    },
                )
            ]
        return [FunctionCall(id="0", name="list_files", args={"path": "."})]

    def send_tool_results(self, tool_results: list[dict[str, Any]]) -> list[FunctionCall]:
        self._turn += 1
        if self._has_memory:
            self.messages.append(
                {
                    "role": "assistant",
                    "content": (
                        f"Recalled past Hindsight memory for {self.scenario['framework']} "
                        f"({self.scenario['error_class']}): fixed on first try by applying: "
                        f"{self.scenario['fix_action']}."
                    ),
                }
            )
            return []
        if self._turn == 2:
            return [FunctionCall(id="1", name="read_file", args={"path": "Dockerfile"})]
        if self._turn == 3:
            return [
                FunctionCall(
                    id="2",
                    name="modify_file",
                    args={
                        "path": "Dockerfile",
                        "target": self.scenario["fix_target"],
                        "replacement": self.scenario["fix_replacement"],
                    },
                )
            ]
        self.messages.append(
            {
                "role": "assistant",
                "content": f"Applied fix after inspection: {self.scenario['fix_action']}.",
            }
        )
        return []


def run_seeded_demo_sequence(
    *,
    memory_service: HindsightMemoryService | None = None,
    reset_first: bool = True,
    memory_enabled: bool = True,
) -> dict[str, Any]:
    """Run the 5-deploy demo sequence using the real HindsightMemoryService + RemediationOrchestrator."""
    svc = memory_service or default_memory_service
    if reset_first:
        svc.reset_bank(demo=True)

    import agent.remediation_agent as rem_mod
    orig_get_provider = rem_mod.get_provider

    results: list[dict[str, Any]] = []
    for idx, sc in enumerate(DEMO_SCENARIOS, 1):
        t0 = time.monotonic()
        recall = svc.recall_for_failure(
            project_id=sc["project_id"],
            framework=sc["framework"],
            platform="docker",
            error_class=sc["error_class"],
            error_summary=sc["error_signature"],
            demo=True,
            memory_enabled=memory_enabled,
        )
        if recall.memories:
            svc.record_recalled_for_ui(sc["project_id"], recall)

        provider = _DemoMemoryAwareProvider(sc)
        rem_mod.get_provider = lambda p=provider: p
        try:
            tools = _DemoTools(sc["dockerfile"])
            issue = {
                "id": sc["error_class"],
                "message": sc["error_signature"],
                "deployment_blocking": True,
                "resolution": {"agent_allowed": True, "target_path": "Dockerfile"},
            }
            analysis = {
                "repository_name": sc["project_id"],
                "application_type": "frontend" if sc["runtime"] == "node" else "backend",
                "components": [{"type": "frontend", "framework": sc["framework"]}],
            }
            orch = RemediationOrchestrator(f"demo-sbx-{idx}", tools=tools, max_attempts=1)
            rem_res = orch.remediate(
                [issue],
                analysis,
                test_failure_summary=sc["log_excerpt"],
                recalled_memories_block=recall.format_for_prompt() or None,
            )
        finally:
            rem_mod.get_provider = orig_get_provider

        used_memory = bool(recall.memories) and memory_enabled
        retries = 0 if used_memory else sc["base_retries"]
        duration_sec = round(3.2 + (time.monotonic() - t0), 2) if used_memory else sc["base_duration"]

        svc.retain_attempt(
            DeploymentMemoryRecord(
                project_id=sc["project_id"],
                framework=sc["framework"],
                runtime=sc["runtime"],
                platform="docker",
                config_summary={"framework": sc["framework"], "port": 3000 if sc["runtime"] == "node" else 8000},
                outcome="success",
                error_class=sc["error_class"],
                error_signature=sc["error_signature"],
                log_excerpt=sc["log_excerpt"],
                remediation_action=sc["fix_action"],
                remediation_worked=True,
                duration_sec=duration_sec,
                retries=retries,
                deployment_id=f"demo-{idx}",
            ),
            demo=True,
            memory_enabled=memory_enabled,
        )

        results.append(
            {
                "deploy_index": idx,
                "project_id": sc["project_id"],
                "framework": sc["framework"],
                "error_class": sc["error_class"],
                "recalled_count": len(recall.memories),
                "used_memory": used_memory,
                "tool_calls": len(rem_res.tool_calls),
                "retries": retries,
                "duration_sec": duration_sec,
                "citations": rem_res.memory_citations,
                "summary": rem_res.agent_summary,
            }
        )

    return {
        "bank_id": svc.bank_id_for(demo=True),
        "memory_enabled": memory_enabled,
        "deploys": results,
        "learning_curve": svc.get_learning_curve(demo=True),
    }
