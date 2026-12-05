"""
run_agent.py
------------
RunAgent: takes a sandbox with a cloned repository and drives the full
"make it run" loop autonomously.

Sequence
--------
1. Run the analyzer to understand the repo shape.
2. Call detect_commands() to get build + start commands.
3. Execute build steps. If one fails, enter the repair loop.
4. Execute the start command with the health-window pattern.
5. If alive -> success.  If dead -> enter repair loop.
6. Repair loop: give the model the full error context, let it use tools
   to patch files, then re-run the failing step.  Repeat up to
   MAX_REPAIR_CYCLES per failing step.
7. Return a RunResult that is honest about whether it worked, plus a
   full tool-call audit log.

Discovery fallback
------------------
If detect_commands() finds no start command (or one that points at a file
that does not exist), the run does not stop.  The model is handed the file
tree, README and manifests, investigates with read-only tools, and must
submit_run_plan() with the evidence behind it.  The plan is validated
against sandbox policy (discovery.validate_plan), built, then started under
a workload-appropriate check (HTTP / TCP / UDP / worker / CLI) instead of
"the process did not die".  Failures go through the same repair loop.
Unsupported or ambiguous repositories return a structured explanation.

Design notes
------------
* RunAgent does NOT subclass RemediationAgent — it owns a different goal.
  RemediationAgent fixes pre-classified Dockerfile/env issues; RunAgent
  owns the entire "make this run" lifecycle starting from scratch.

* The repair prompt follows the mini-SWE-agent pattern: always give the
  model a concrete next action to take ("run this command and check its
  output"), not vague instructions.

* Before the first repair turn we inject the top-3 most-relevant files
  (entry point + dependency manifest + error-adjacent file) directly into
  the prompt so the model spends fewer tool calls on discovery.  This is
  the SWE-Explore-Bench "file context budget" idea.
"""
from __future__ import annotations

import json
import logging
import sys
import time
from pathlib import Path
from typing import Any, Callable

# Bootstrap sys.path for standalone execution and test imports
_HERE = Path(__file__).resolve().parent
_AGENT_ROOT = _HERE.parent
_DOCKER_TESTER_SRC = _AGENT_ROOT.parent.parent / "docker-tester" / "src"
_GUARDRAILS_PARENT = _AGENT_ROOT.parent.parent

for _p in (_AGENT_ROOT, _DOCKER_TESTER_SRC, _GUARDRAILS_PARENT):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

try:
    from guardrails.policy_engine import default_policy_engine, PolicyViolationError
    from guardrails.secret_redactor import default_redactor
except ImportError:
    default_policy_engine = None  # type: ignore
    default_redactor = None  # type: ignore
    class PolicyViolationError(PermissionError):  # type: ignore
        pass

from agent.llm_providers import get_provider, ProviderAdapter
from agent.sandbox_tools import SandboxTools, SandboxToolError, WORKSPACE_PATH
from agent.models import ToolCallLog
from agent.discovery import (
    RunPlan, build_verification_script, evaluate_verification,
    gather_repository_evidence, referenced_paths, validate_plan,
    verification_method, _norm,
)
from runner.runner import RunResult, StepResult, RepoRunner, detect_commands

logger = logging.getLogger("agentcloud.agent.run_agent")

# ---------------------------------------------------------------------------
# Limits  (tuned for qwen2.5-coder:7b context window)
# ---------------------------------------------------------------------------

MAX_REPAIR_ATTEMPTS: int = 3          # fix -> rebuild -> re-check rounds per failing step
MAX_TOOL_CALLS_PER_ATTEMPT: int = 12  # executed actions per round (one per model turn)
MAX_SAME_ERROR: int = 2               # stop when a fix leaves the same error this many times
MAX_REPAIR_CYCLES: int = MAX_REPAIR_ATTEMPTS  # backwards-compatible name
HEALTH_WINDOW_SECONDS: int = 8

MAX_DISCOVERY_TOOL_CALLS: int = 15   # read-only investigation budget
MAX_PLAN_REJECTIONS: int = 3         # invalid submit_run_plan attempts tolerated
DISCOVERY_VERIFY_WINDOW: int = 20    # seconds a discovered workload gets to answer

# Tools the model may use while discovering (no writes, no commands)
DISCOVERY_TOOLS: frozenset[str] = frozenset({"list_files", "read_file", "search_files"})


# ---------------------------------------------------------------------------
# System prompt  (mini-SWE-agent style: concrete next actions, no vagueness)
# ---------------------------------------------------------------------------

RUN_AGENT_SYSTEM_PROMPT = """\
You are the AgentCloud Run Agent — an expert DevOps engineer operating inside
an isolated Docker sandbox.  The sandbox working directory is
/workspace/repository.

## Your sole goal
Make the repository build and start successfully.

## Operating rules
1. Read before you write.
   Use read_file() or search_files() to understand a file before changing it.

2. After every file change, re-run EXACTLY the command that failed to confirm
   the fix.  Do not skip this step.

3. If a Python dependency is missing, add it to requirements.txt and then run
   pip install -r requirements.txt.  Do not pip install directly.
   For Node, add to package.json and run npm install.

4. Never hallucinate credentials, secrets, or database connection strings.
   If the repo genuinely requires a secret to start, stop and explain clearly
   what the user must set.

5. Stay focused — do not refactor code that is not causing the failure.

6. When you believe the problem is fixed, call run_command with the original
   failing command to confirm before stopping.

7. Server start commands never exit on their own.  Confirm them with a short
   timeout, e.g. run_command(command="python app.py", timeout=10).  If it is
   still running when the timeout hits, the server started successfully.

8. Call ONE tool per reply, then wait for its result before deciding the
   next step.  Only the first tool call in a reply is executed.

9. modify_file needs the exact current text as target.  If it reports
   "target text not found", read_file the file and copy the text exactly.

## Tool reference
list_files(path)                     List directory contents (max depth 2)
read_file(path, max_lines=500)       Read a file
search_files(pattern, file_pattern)  Grep across the repo
write_file(path, content)            Create or fully overwrite a file
modify_file(path, target, replace)   Replace the first occurrence of a string
delete_file(path)                    Remove a file
run_command(command, timeout=60)     Run a shell command in /workspace/repository
git_diff()                           Show all changes made so far
run_analyzer()                       Re-run the readiness analyzer
submit_run_plan(...)                 Submit new run plan or declare unsupported/ambiguous if unrunnable
"""


DISCOVERY_SYSTEM_PROMPT = """\
You are the AgentCloud Discovery Agent.  The automatic detector could not
work out how to start this repository.  Your job is to investigate it and
decide, from evidence in the files, what it is and how to run it.

## Workload types
web          HTTP server (Flask, FastAPI, Express, http.server, ...)
tcp          raw TCP socket server (socket.bind + listen, net.createServer)
udp          UDP socket server (SOCK_DGRAM + bind)
worker       long-running process with no port (queue consumer, scheduler)
cli          program that runs to completion and exits 0
unsupported  cannot be run safely/automatically (needs secrets, a GUI,
             interactive stdin, hardware, an external service, ...)
ambiguous    you cannot tell which program is the deployable one

## Rules
1. Read before you decide.  Use read_file and search_files on the actual
   source.  Useful searches: "__main__", "app.run", "listen\\(", "bind\\(",
   "createServer", "SOCK_DGRAM", "uvicorn.run".
2. If the repository has both a server and a client, choose the server.
   Clients need a running server and usually user input.
3. Take the port from the code (bind/listen/run(port=...)), not a guess.
4. start_command runs from the repository root.  For a subdirectory use
   "cd <dir> && python server.py".  One program only: no '&', '|', ';',
   nohup, curl, sudo or docker.
5. Only cite files you actually read in evidence.
6. If nothing can be run safely, or you cannot tell what should run, submit
   workload_type "unsupported" or "ambiguous" and explain why.  Never
   invent a command to look successful.
7. Finish by calling submit_run_plan exactly once.

## Tools (read-only)
list_files(path)                     List directory contents (max depth 2)
read_file(path, max_lines=500)       Read a file
search_files(pattern, file_pattern)  Grep across the repo
submit_run_plan(...)                 Submit your final plan
"""


def _build_discovery_prompt(analysis: dict, detected_build: list[str],
                            evidence_block: str) -> str:
    """First-turn discovery prompt: analyzer summary + injected evidence."""
    lines = [
        "Automatic detection found no usable start command for this repository.",
        "",
        "## Analyzer summary",
        f"Languages: {analysis.get('languages', [])}",
        f"Application type: {analysis.get('application_type', 'unknown')}",
    ]
    for comp in analysis.get("components", []):
        lines.append(
            f"Component: type={comp.get('type')} root={comp.get('root', '.')} "
            f"framework={comp.get('framework')} "
            f"package_manager={comp.get('package_manager')} port={comp.get('port')}"
        )
    if detected_build:
        lines.append(f"Detected install commands: {detected_build}")
    lines += [
        "",
        evidence_block,
        "",
        "Investigate the source, then call submit_run_plan with the workload type,",
        "build_commands, start_command, port and the files that prove it.",
    ]
    return "\n".join(lines)


def _last_assistant_text(provider: Any) -> str:
    """Best-effort: the model's last plain-text reply (OpenAI/Ollama history)."""
    messages = getattr(provider, "messages", None) or []
    if not messages:
        return ""
    last = messages[-1]
    content = last.get("content") if isinstance(last, dict) else getattr(last, "content", None)
    return content or ""


def _plan_args_from_text(text: str) -> dict | None:
    """
    Small models sometimes print the plan as bare JSON instead of calling
    submit_run_plan.  Accept that if it parses and carries a workload_type.
    """
    import re
    match = re.search(r"\{.*\}", text, re.S)
    if not match:
        return None
    try:
        data = json.loads(match.group(0))
    except json.JSONDecodeError:
        return None
    if isinstance(data, dict) and isinstance(data.get("arguments"), dict):
        data = data["arguments"]
    return data if isinstance(data, dict) and data.get("workload_type") else None


# ---------------------------------------------------------------------------
# Entry-point helpers
# ---------------------------------------------------------------------------

def _build_initial_context(tools: SandboxTools, failed_command: str,
                           failed_step: StepResult, run_result: RunResult) -> str:
    """
    Build the first-turn user prompt using the SWE-Explore-Bench pre-pass idea:
    inject the top few relevant files into the prompt so the model starts with
    concrete context instead of wasting tool calls on directory listing.

    Files injected (best-effort, silently skipped if not found):
        1. Entry-point file most likely related to the failure
        2. Dependency manifest (requirements.txt / package.json / go.mod)
        3. Any file mentioned in the error traceback
    """
    lines = [
        "The following command failed and you must fix it:",
        "",
        f"  Command : {failed_command}",
        f"  Exit code: {failed_step.exit_code}",
        "",
        "STDOUT (last 800 chars):",
        failed_step.stdout[-800:] or "(empty)",
        "",
        "STDERR (last 800 chars):",
        failed_step.stderr[-800:] or "(empty)",
        "",
        "Repository context:",
        run_result.to_agent_context(),
        "",
    ]

    # Pre-pass: inject relevant files to save discovery tool calls
    _inject_relevant_files(tools, failed_step, lines)

    lines += [
        "",
        "Instructions:",
        "1. Read the relevant files above (or use read_file / search_files if you need more).",
        "2. Identify the root cause of the failure.",
        "3. Fix it by writing or modifying the appropriate file(s).",
        f"4. Confirm the fix by calling: run_command(command={failed_command!r})",
    ]
    return "\n".join(lines)


_TRACEBACK_RE = None  # compiled lazily


def _error_locations(text: str) -> list[tuple[str, int]]:
    """(repo-relative path, line) pairs named in a Python/Node traceback, innermost last."""
    import re
    global _TRACEBACK_RE
    if _TRACEBACK_RE is None:
        _TRACEBACK_RE = re.compile(
            r'File "([^"]+)", line (\d+)'          # Python
            r'|\(?((?:/|\.{0,2}/)?[\w./-]+\.(?:js|ts|mjs|cjs)):(\d+):\d+\)?'  # Node
        )
    locs: list[tuple[str, int]] = []
    for m in _TRACEBACK_RE.finditer(text or ""):
        path, line = (m.group(1), m.group(2)) if m.group(1) else (m.group(3), m.group(4))
        if WORKSPACE_PATH in path:
            path = path.split(WORKSPACE_PATH, 1)[1].lstrip("/")
        elif path.startswith("/") or "site-packages" in path or path.startswith("<"):
            continue  # stdlib / third-party frames: not ours to edit
        locs.append((_norm(path), int(line)))
    return locs


def _inject_relevant_files(tools: SandboxTools, failed_step: StepResult,
                           lines: list[str]) -> None:
    """
    Best-effort context pre-pass, most specific first:
      1. code around each repository line named in the traceback (innermost
         frame first) -- line-level regions, not whole files
      2. dependency manifests (build failures are usually about these)
      3. common entry points, if nothing more specific was found
    Capped at 3 blocks.
    """
    blocks = 0
    seen: set[str] = set()

    output = f"{failed_step.stdout}\n{failed_step.stderr}"
    for path, line in reversed(_error_locations(output)):
        if blocks >= 3 or path in seen:
            continue
        seen.add(path)
        try:
            content = tools.read_file(path, max_lines=line + 12).splitlines()
        except Exception:
            continue
        lo = max(0, line - 13)
        numbered = [f"{i + 1:>4}{'>' if i + 1 == line else ' '} {text}"
                    for i, text in enumerate(content[lo:], start=lo)]
        lines.append(f"\n--- {path} (around line {line}, error marked with >) ---")
        lines.extend(numbered)
        blocks += 1

    fallback = ("requirements.txt", "package.json", "go.mod", "Cargo.toml",
                "pom.xml", "Gemfile", "app.py", "main.py", "server.py",
                "index.js", "server.js", "main.go", "main.rs")
    for path in fallback:
        if blocks >= 3:
            break
        if path in seen:
            continue
        seen.add(path)
        try:
            content = tools.read_file(path, max_lines=60)
        except Exception:
            continue  # silently skip if file doesn't exist
        lines.append(f"\n--- {path} ---")
        lines.append(content)
        blocks += 1


def _error_signature(step: StepResult) -> str:
    """Last non-empty error line, used to notice a fix that changed nothing."""
    text = (step.stderr or step.stdout or "").strip().splitlines()
    tail = [l.strip() for l in text if l.strip() and not l.startswith("[AgentCloud")]
    return tail[-1][:200] if tail else f"exit={step.exit_code}"


# ---------------------------------------------------------------------------
# Main class
# ---------------------------------------------------------------------------

class RunAgent:
    """
    Autonomous "make this repository run" agent.

    Parameters
    ----------
    sandbox_id : str
        ID of an already-provisioned Docker sandbox containing the cloned
        repository at /workspace/repository.
    health_window : int
        Seconds to hold the start command before declaring the app healthy.
    """

    def __init__(self, sandbox_id: str,
                 health_window: int = HEALTH_WINDOW_SECONDS,
                 tools: SandboxTools | None = None,
                 on_log: Any = None,
                 inspection_only: bool = False) -> None:
        self.sandbox_id = sandbox_id
        self.tools = tools or SandboxTools(sandbox_id)
        if inspection_only and hasattr(self.tools, "read_only"):
            self.tools.read_only = True
        self.inspection_only = inspection_only
        self._on_log = on_log
        self._runner = RepoRunner(self.tools, health_window=health_window, on_log=on_log)
        self._provider: ProviderAdapter | None = get_provider()
        self._tool_log: list[ToolCallLog] = []
        self._seq = 0
        self._inspected_files: set[str] = set()
        self._repair_plan: RunPlan | None = None
        self._repair_discovery_record: dict[str, Any] = {"rejected_plans": []}

        if self._provider is None:
            logger.warning(
                "[RunAgent] No LLM provider configured — repair loops will "
                "be skipped (dry-run mode)."
            )
            self._emit("[RUN_AGENT] No LLM provider active (heuristic mode)", "WARN")
        else:
            model_info = getattr(self._provider, "model_name", "unknown")
            logger.info("[RunAgent] Active Provider: %s | Model: %s",
                        self._provider.__class__.__name__, model_info)
            self._emit(
                f"[RUN_AGENT] LLM ready: {self._provider.__class__.__name__} ({model_info})"
            )

    def _emit(self, message: str, level: str = "INFO") -> None:
        if self._on_log is None or not message:
            return
        try:
            self._on_log(message, level)
        except Exception:
            pass

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def run(self) -> RunResult:
        """
        Full autonomous loop: analyze -> build -> start -> health check,
        with LLM-powered repair on any failure.

        Returns
        -------
        RunResult
            result.succeeded is True only when the application process
            survives the full health window.  Always inspect
            result.error_summary for a human-readable failure description.
        """
        # ── 1. Analyze ─────────────────────────────────────────────────
        logger.info("[RunAgent] Analyzing sandbox %s", self.sandbox_id)
        self._emit(f"[RUN_AGENT] Inspecting repository inside sandbox {self.sandbox_id}...")
        try:
            analysis = self.tools.run_analyzer()
        except SandboxToolError as exc:
            self._emit(f"[RUN_AGENT] Analyzer failed: {exc}", "ERROR")
            result = RunResult(
                analysis={}, build_steps=[], start_step=None,
                error_summary=f"Analyzer failed: {exc}",
            )
            self._record_trace(result)
            return result

        build_cmds, start_cmd = detect_commands(analysis)
        logger.info("[RunAgent] build_cmds=%s  start_cmd=%r", build_cmds, start_cmd)
        self._emit(
            f"[RUN_AGENT] Detected build_cmds={build_cmds or []} start_cmd={start_cmd!r}"
        )

        if start_cmd:
            missing = [p for p in referenced_paths(start_cmd)
                       if not self._path_exists(p)]
            if missing:
                logger.info("[RunAgent] Detected start command %r references "
                            "missing file(s) %s -> discovery", start_cmd, missing)
                start_cmd = None

        if not start_cmd:
            return self._run_with_discovery(analysis, build_cmds)

        if self.inspection_only:
            comp0 = (analysis.get("components") or [{}])[0]
            fw = comp0.get("framework") or analysis.get("application_type") or "unknown"
            port = comp0.get("port")
            health_ep = comp0.get("health_endpoint") or "/healthz"
            env_vars = [
                v.get("key") if isinstance(v, dict) else str(v)
                for v in ((analysis.get("environment") or {}).get("required_variables") or [])
            ]
            self._emit(
                f"[SANDBOX:INSPECT] Skipped (installed during build) | framework={fw} port={port} health={health_ep} build_cmds={build_cmds} start_cmd={start_cmd!r} env_vars={env_vars}"
            )
            result = RunResult(
                analysis=analysis,
                build_steps=[],
                start_step=None,
                health_ok=True,
                error_summary="",
                verification="inspection-only (Skipped (installed during build))",
            )
            self._record_trace(result)
            return result

        # ── 2. Build steps (with per-step repair) ──────────────────────
        build_steps, build_failure = self._run_build_steps(analysis, build_cmds)
        if build_failure is not None:
            self._record_trace(build_failure)
            return build_failure

        # ── 3. Start the application ────────────────────────────────────
        start_step = self._runner._run_start_step(start_cmd)
        health_ok = start_step.succeeded

        if not health_ok:
            logger.warning("[RunAgent] Start step failed, entering repair loop")
            partial = RunResult(analysis=analysis, build_steps=build_steps,
                                start_step=start_step)
            start_step = self._repair_and_retry(
                start_cmd, start_step, partial,
                retry=lambda: self._runner._run_start_step(start_cmd),
                rebuild=lambda: self._rebuild(build_cmds),
            )
            health_ok = start_step.succeeded

        error_summary = ""
        if not health_ok:
            if start_step.timed_out:
                error_summary = "Start command timed out (process hung at startup)"
            else:
                error_summary = (
                    f"Application exited immediately "
                    f"(exit_code={start_step.exit_code})"
                )

        result = RunResult(
            analysis=analysis,
            build_steps=build_steps,
            start_step=start_step,
            health_ok=health_ok,
            error_summary=error_summary,
            verification=f"process alive after {self._runner._health_window}s",
        )
        self._record_trace(result)
        return result

    # ------------------------------------------------------------------
    # Build steps (shared by the fast path and the discovery path)
    # ------------------------------------------------------------------

    def _run_build_steps(
        self, analysis: dict, build_cmds: list[str],
        discovery: dict | None = None,
    ) -> tuple[list[StepResult], RunResult | None]:
        """Run build commands with per-step repair.  Returns (steps, failure)."""
        build_steps: list[StepResult] = []
        for cmd in build_cmds:
            step = self._runner._exec_timed(cmd, timeout=300)
            build_steps.append(step)

            if not step.succeeded:
                logger.warning("[RunAgent] Build step failed: %s", cmd)
                partial = RunResult(analysis=analysis, build_steps=build_steps,
                                    start_step=None, discovery=discovery)
                step = self._repair_and_retry(cmd, step, partial, timeout=300)
                build_steps.append(step)

                if not step.succeeded:
                    return build_steps, RunResult(
                        analysis=analysis, build_steps=build_steps, start_step=None,
                        health_ok=False,
                        error_summary=(
                            f"Build step failed after {MAX_REPAIR_CYCLES} "
                            f"repair attempt(s): {cmd!r}"
                        ),
                        discovery=discovery,
                    )
        return build_steps, None

    # ------------------------------------------------------------------
    # Discovery path
    # ------------------------------------------------------------------

    def _run_with_discovery(self, analysis: dict, detected_build: list[str]) -> RunResult:
        """
        No usable start command: let the model investigate, then build,
        start and verify whatever it proposes.
        """
        if self._provider is None:
            result = RunResult(
                analysis=analysis, build_steps=[], start_step=None,
                health_ok=False,
                error_summary=(
                    "Could not determine the start command from the repository "
                    "and no LLM provider is configured for AI discovery. Add a "
                    "Procfile, a package.json 'start' script, or a clearly named "
                    "entry point (app.py, main.py, index.js)."
                ),
                discovery={"status": "skipped", "reason": "no LLM provider"},
            )
            self._record_trace(result)
            return result

        try:
            plan, record = self._discover(analysis, detected_build)
        except Exception as exc:  # noqa: BLE001 — provider timeouts/outages
            logger.warning("[RunAgent] Discovery aborted by provider error: %s", exc)
            plan, record = None, {"status": "unresolved",
                                  "reason": f"LLM provider error during discovery: {exc}"}

        if plan is None or not plan.runnable:
            reason = record.get("reason", "")
            result = RunResult(
                analysis=analysis, build_steps=[], start_step=None,
                health_ok=False,
                error_summary=f"Discovery unresolved: {reason}",
                discovery=record,
            )
            self._record_trace(result)
            return result

        logger.info("[RunAgent] Discovered %s workload: %r (port=%s)",
                    plan.workload_type, plan.start_command, plan.port)

        if self.inspection_only:
            self._emit(
                f"[SANDBOX:INSPECT] Read-only discovery complete: type={plan.workload_type} start_cmd={plan.start_command!r} port={plan.port} (Skipped (installed during build))"
            )
            result = RunResult(
                analysis=analysis,
                build_steps=[],
                start_step=None,
                health_ok=bool(plan.runnable),
                discovery=record,
                verification="inspection-only discovery (Skipped (installed during build))",
            )
            self._record_trace(result)
            return result

        # The model may leave out install steps the detector already knows
        build_cmds = plan.build_commands or detected_build
        if build_cmds is not plan.build_commands:
            record["build_commands_source"] = "detected"
        build_steps, build_failure = self._run_build_steps(
            analysis, build_cmds, discovery=record)
        if build_failure is not None:
            self._record_trace(build_failure)
            return build_failure

        start_step = self._verify_step(plan)
        if not start_step.succeeded:
            logger.warning("[RunAgent] Discovered workload failed verification, "
                           "entering repair loop")
            partial = RunResult(analysis=analysis, build_steps=build_steps,
                                start_step=start_step, discovery=record)
            start_step = self._repair_and_retry(
                plan.start_command, start_step, partial,
                retry=lambda: self._verify_step(plan),
                rebuild=lambda: self._rebuild(build_cmds),
            )

        outcome = self._last_verification
        result = RunResult(
            analysis=analysis,
            build_steps=build_steps,
            start_step=start_step,
            health_ok=start_step.succeeded,
            error_summary="" if start_step.succeeded else (
                f"{plan.workload_type} verification failed: "
                f"{outcome.detail if outcome else 'no result'}"
            ),
            discovery=record,
            verification=verification_method(plan),
        )
        self._record_trace(result)
        return result

    def _discover(self, analysis: dict,
                  detected_build: list[str]) -> tuple[RunPlan | None, dict]:
        """
        Read-only investigation loop.  Returns the accepted plan (or None)
        and a record of what the model inspected, proposed and why.
        """
        evidence_block, injected = gather_repository_evidence(self.tools)
        inspected: set[str] = set(injected)
        record: dict[str, Any] = {
            "status": "unresolved",
            "files_injected": list(injected),
            "rejected_plans": [],
        }
        prompt = _build_discovery_prompt(analysis, detected_build, evidence_block)

        logger.info("[RunAgent] Starting AI discovery (%d evidence files)", len(injected))
        function_calls = self._provider.send_message(prompt, DISCOVERY_SYSTEM_PROMPT)

        plan: RunPlan | None = None
        tool_calls = 0
        submitted = False

        while function_calls and plan is None:
            if tool_calls >= MAX_DISCOVERY_TOOL_CALLS:
                record["reason"] = (f"model used its {MAX_DISCOVERY_TOOL_CALLS}-call "
                                    "budget without submitting a valid plan")
                break
            if len(record["rejected_plans"]) >= MAX_PLAN_REJECTIONS:
                break

            tool_results: list[dict] = []
            for fc in function_calls:
                tool_calls += 1
                if fc.name == "submit_run_plan":
                    submitted = True
                    candidate, feedback = self._consider_plan(fc.args, inspected, record)
                    if candidate is not None:
                        plan = candidate
                        break
                    result_str = feedback
                elif fc.name in DISCOVERY_TOOLS:
                    result_str, ok = self._dispatch(fc.name, fc.args)
                    if ok:
                        self._note_inspected(fc.name, fc.args, result_str, inspected)
                else:
                    result_str = (f"Tool {fc.name!r} is not available during discovery. "
                                  f"Use {sorted(DISCOVERY_TOOLS)} or submit_run_plan.")
                    self._log_tool(fc.name, fc.args, "refused during discovery", False)
                tool_results.append({"id": fc.id, "name": fc.name, "result": result_str})

            if plan is None and len(record["rejected_plans"]) < MAX_PLAN_REJECTIONS:
                function_calls = self._provider.send_tool_results(tool_results)

        # The model may have answered in prose/JSON instead of calling the tool
        if plan is None and not function_calls and not submitted:
            reply = _last_assistant_text(self._provider)
            record["model_reply"] = reply[:1000]
            text_args = _plan_args_from_text(reply)
            if text_args is not None:
                plan, _ = self._consider_plan(text_args, inspected, record)

        record["files_inspected"] = sorted(inspected)
        record["tool_calls"] = tool_calls

        if plan is None:
            if record["rejected_plans"] and "reason" not in record:
                last = record["rejected_plans"][-1]["problems"]
                record["reason"] = "proposed plan rejected: " + "; ".join(last)
            record.setdefault("reason", "model ended discovery without submitting a plan")
            return None, record

        record["plan"] = plan.to_dict()
        record["evidence_used"] = [e for e in plan.evidence
                                   if _norm(e) in {_norm(f) for f in inspected}]
        if plan.runnable:
            record["status"] = "resolved"
        else:
            record["status"] = plan.workload_type
            record["reason"] = f"{plan.workload_type}: {plan.explanation}"
        return plan, record

    def _consider_plan(self, args: dict, inspected: set[str],
                       record: dict) -> tuple[RunPlan | None, str]:
        """Validate one submitted plan.  Returns (plan or None, feedback text)."""
        candidate = RunPlan.from_tool_args(args)
        problems = validate_plan(candidate, self._path_exists, inspected,
                                 port_in_repo=self._port_in_repo,
                                 read_evidence=self._read_evidence)
        if not problems:
            self._log_tool("submit_run_plan", args,
                           f"accepted {candidate.workload_type}: {candidate.start_command}", True)
            return candidate, "accepted"
        record["rejected_plans"].append({"plan": candidate.to_dict(), "problems": problems})
        self._log_tool("submit_run_plan", args, "rejected: " + "; ".join(problems), False)
        return None, ("Plan REJECTED:\n- " + "\n- ".join(problems)
                      + "\nInvestigate further if needed, then call submit_run_plan again.")

    @staticmethod
    def _note_inspected(name: str, args: dict, result_str: str,
                        inspected: set[str]) -> None:
        """Track files whose real content the model has seen."""
        if name == "read_file" and args.get("path"):
            inspected.add(_norm(args["path"]))
        elif name == "search_files":
            try:
                for match in json.loads(result_str):
                    inspected.add(_norm(match.get("file", "")))
            except (json.JSONDecodeError, AttributeError, TypeError):
                pass

    def _read_evidence(self, paths: list[str]) -> str:
        """Concatenated content of the cited evidence files (best-effort)."""
        chunks = []
        for p in paths[:5]:
            try:
                chunks.append(self.tools.read_file(_norm(p), max_lines=400))
            except Exception:  # noqa: BLE001
                continue
        return "\n".join(chunks)

    def _port_in_repo(self, port: int) -> bool:
        """True if the port number appears as a literal somewhere in the repository."""
        try:
            return bool(self.tools.search_files(rf"(^|[^0-9]){int(port)}([^0-9]|$)", "*"))
        except Exception:  # noqa: BLE001 — do not reject a plan on a failed grep
            return True

    def _path_exists(self, path: str) -> bool:
        """True if ``path`` (relative to the repository) exists in the sandbox."""
        if not path or path.startswith("/") or ".." in path.split("/"):
            return False
        try:
            proc = self.tools._exec(["test", "-e", f"{WORKSPACE_PATH}/{path}"])
        except Exception:  # noqa: BLE001
            return False
        return proc.returncode == 0

    # ------------------------------------------------------------------
    # Workload verification
    # ------------------------------------------------------------------

    _last_verification = None

    def _verify_step(self, plan: RunPlan) -> StepResult:
        """
        Start the planned workload, probe it, stop it, and express the
        outcome as a StepResult so the repair loop can consume it.
        """
        window = max(self._runner._health_window, DISCOVERY_VERIFY_WINDOW)
        script = build_verification_script(plan, window, repo_dir=WORKSPACE_PATH)
        t0 = time.monotonic()
        try:
            proc = self.tools._exec_shell(script, timeout=window + 20)
            raw = proc.stdout or ""
        except SandboxToolError as exc:
            raw = f"verification exec failed: {exc}"
        outcome = evaluate_verification(plan, raw)
        self._last_verification = outcome
        logger.info("[RunAgent] Verification (%s): %s -- %s",
                    outcome.method, "PASS" if outcome.passed else "FAIL", outcome.detail)

        exit_code = 0 if outcome.passed else (
            outcome.exit_code if outcome.exit_code not in (None, 0) else 1)
        return StepResult(
            command=plan.start_command or "",
            exit_code=exit_code,
            stdout="",
            stderr=f"{outcome.output}\n\n[AgentCloud verification: "
                   f"{outcome.method}] {outcome.detail}",
            elapsed_seconds=round(time.monotonic() - t0, 2),
            timed_out=False,
        )

    def _log_tool(self, name: str, args: dict, summary: str, success: bool) -> None:
        self._seq += 1
        self._tool_log.append(ToolCallLog(
            sequence=self._seq, tool_name=name,
            arguments=args, result_summary=summary, success=success))

    # ------------------------------------------------------------------
    # Repair loop
    # ------------------------------------------------------------------

    def _repair_and_retry(
        self,
        failed_command: str,
        failed_step: StepResult,
        partial_result: RunResult,
        timeout: int = 120,
        retry: Callable[[], StepResult] | None = None,
        rebuild: Callable[[], StepResult | None] | None = None,
    ) -> StepResult:
        """
        Bounded repair loop (FLAKIDOCK-style): up to MAX_REPAIR_ATTEMPTS
        rounds of

            model edits files (one action per turn, mini-SWE-agent style)
            -> rebuild (re-run install steps, so dependency fixes apply)
            -> re-check the failing step

        Each new round starts with the latest real error plus a summary of
        the previous rounds' changes as negative examples.  Stops early on
        success, or when the same error survives MAX_SAME_ERROR fixes.

        Returns the StepResult of the LAST check.  ``retry`` overrides how
        the command is re-run (start steps use the health-window or
        workload verification).
        """
        if self._provider is None:
            logger.info("[RunAgent] No provider — skipping repair for %r", failed_command)
            return failed_step

        step = failed_step
        history: list[str] = []
        last_sig, repeats = _error_signature(step), 0

        for attempt in range(1, MAX_REPAIR_ATTEMPTS + 1):
            prompt = _build_initial_context(self.tools, failed_command, step, partial_result)
            if history:
                prompt += ("\n\n## Previous repair attempts -- these did NOT fix it\n"
                           + "\n\n".join(history)
                           + "\n\nThe error above is the CURRENT one. Try a different fix.")

            logger.info("[RunAgent] Repair attempt %d/%d for: %s",
                        attempt, MAX_REPAIR_ATTEMPTS, failed_command)
            actions = self._repair_conversation(prompt)

            if self._repair_plan is not None:
                if not self._repair_plan.runnable:
                    logger.info("[RunAgent] Model declared workload %s during repair: %s",
                                self._repair_plan.workload_type, self._repair_plan.explanation)
                    step.stderr += f"\n[Agent Diagnosis: {self._repair_plan.workload_type}] {self._repair_plan.explanation}"
                    break
                else:
                    logger.info("[RunAgent] Model submitted runnable plan during repair: %s",
                                self._repair_plan.start_command)
                    step = self._verify_step(self._repair_plan)
                    if step.succeeded:
                        logger.info("[RunAgent] Repaired start command verified successfully!")
                        return step

            rebuild_fail = rebuild() if rebuild is not None else None
            if rebuild_fail is not None:
                step = rebuild_fail
            elif retry is not None:
                step = retry()
            else:
                step = self._runner._exec_timed(failed_command, timeout=timeout)
            if step.succeeded:
                logger.info("[RunAgent] Repair attempt %d succeeded", attempt)
                return step

            sig = _error_signature(step)
            repeats = repeats + 1 if sig == last_sig else 0
            last_sig = sig
            history.append(
                f"Attempt {attempt}: {actions} action(s). Changes so far:\n"
                f"{self._short_diff()}\nResult: `{step.command}` still failing: {sig}"
            )
            if repeats >= MAX_SAME_ERROR:
                logger.warning("[RunAgent] Same error after %d fixes, giving up: %s",
                               repeats, sig)
                break

        return step

    def _repair_conversation(self, prompt: str) -> int:
        """
        One model conversation.  Executes only the FIRST tool call of each
        reply (the model must see a result before acting again); any extra
        calls are answered with a "not executed" note.  Returns the number
        of executed actions.
        """
        function_calls = self._provider.send_message(prompt, RUN_AGENT_SYSTEM_PROMPT)
        executed = 0
        while function_calls and executed < MAX_TOOL_CALLS_PER_ATTEMPT:
            first, rest = function_calls[0], function_calls[1:]
            executed += 1
            result_str, _ = self._dispatch(first.name, first.args)
            tool_results = [{"id": first.id, "name": first.name, "result": result_str}]
            for fc in rest:
                tool_results.append({
                    "id": fc.id, "name": fc.name,
                    "result": ("NOT EXECUTED: only one tool call per reply is run. "
                               "Check the result above, then call it again if still needed."),
                })
            function_calls = self._provider.send_tool_results(tool_results)
        if executed >= MAX_TOOL_CALLS_PER_ATTEMPT:
            logger.warning("[RunAgent] Action budget exhausted (%d)", executed)
        return executed

    def _rebuild(self, build_cmds: list[str]) -> StepResult | None:
        """Re-run install steps after a repair; returns the first failing step."""
        for cmd in build_cmds:
            step = self._runner._exec_timed(cmd, timeout=300)
            if not step.succeeded:
                logger.warning("[RunAgent] Rebuild failed: %s", cmd)
                return step
        return None

    def _short_diff(self, limit: int = 800) -> str:
        try:
            diff = self.tools.git_diff()
        except Exception:  # noqa: BLE001
            return "(diff unavailable)"
        body = [l for l in diff.splitlines()
                if l.startswith(("+", "-", "---", "+++")) or l.startswith(" M ")]
        text = "\n".join(body) or "(no file changes)"
        return text[:limit]

    # ------------------------------------------------------------------
    # Tool dispatcher  (mirrors RemediationAgent._dispatch_tool exactly)
    # ------------------------------------------------------------------

    def _dispatch(self, name: str, args: dict) -> tuple[str, bool]:
        """Execute one tool call and append to self._tool_log."""
        self._seq += 1
        summary = ""
        # Models often echo the sandbox path back; tools expect repo-relative paths
        if isinstance(args.get("path"), str) and args["path"].startswith(WORKSPACE_PATH):
            args = {**args, "path": args["path"][len(WORKSPACE_PATH):].lstrip("/") or "."}
        try:
            # Deterministic Policy Engine gate
            if default_policy_engine is not None:
                decision = default_policy_engine.evaluate_action(
                    subject=self.sandbox_id,
                    action_name=name,
                    parameters=args,
                )
                if not decision.allowed:
                    raise PolicyViolationError(decision)

            if self.inspection_only and name in ("write_file", "modify_file", "delete_file", "run_command"):
                return f"Blocked in inspection-only mode: tool '{name}' is disabled.", False

            if name == "list_files":
                res = self.tools.list_files(args.get("path", "."))
                summary = f"Listed {len(res)} entries"
                result = json.dumps(res)
            elif name == "read_file":
                result = self.tools.read_file(args["path"], args.get("max_lines", 500))
                summary = f"Read {len(result.splitlines())} lines from {args['path']}"
                self._note_inspected(name, args, result, self._inspected_files)
            elif name == "search_files":
                res = self.tools.search_files(
                    args["pattern"], args.get("file_pattern", "*"))
                summary = f"Found {len(res)} matches"
                result = json.dumps(res)
                self._note_inspected(name, args, result, self._inspected_files)
            elif name == "write_file":
                self.tools.write_file(args["path"], args["content"])
                summary = f"Wrote {args['path']}"
                result = "true"
            elif name == "modify_file":
                self.tools.modify_file(
                    args["path"], args["target"], args["replacement"])
                summary = f"Modified {args['path']}"
                result = "true"
            elif name == "delete_file":
                self.tools.delete_file(args["path"])
                summary = f"Deleted {args['path']}"
                result = "true"
            elif name == "run_command":
                timeout = min(int(args.get("timeout", 180)), 300)
                self._emit(f"[SANDBOX:CMD] $ {args['command']} (timeout={timeout}s)")
                try:
                    res = self.tools.run_command(args["command"], timeout)
                except SandboxToolError as exc:
                    if "timed out" not in str(exc).lower():
                        raise
                    # A server that is still running when the timeout hits
                    # has started successfully -- tell the model so.
                    summary = f"Still running after {timeout}s"
                    self._emit(f"[SANDBOX:CMD] {summary} (server alive)")
                    result = (
                        f"The command was still running after {timeout}s and "
                        "was stopped. For a server start command this means "
                        "it STARTED SUCCESSFULLY -- the fix worked."
                    )
                else:
                    summary = f"Command exit={res['returncode']}"
                    out_tail = ((res.get("stdout") or "") + "\n" + (res.get("stderr") or "")).strip().splitlines()[-15:]
                    for ln in out_tail:
                        self._emit(f"[SANDBOX:CMD] {ln}", "INFO" if res["returncode"] == 0 else "WARN")
                    result = json.dumps(res)
            elif name == "git_diff":
                result = self.tools.git_diff()
                summary = f"Diff: {len(result.splitlines())} lines"
            elif name == "run_analyzer":
                res = self.tools.run_analyzer()
                summary = f"Analyzer ready={res.get('readiness', {}).get('deployment_ready', '?')}"
                result = json.dumps(res)
            elif name == "submit_run_plan":
                candidate, feedback = self._consider_plan(args, self._inspected_files, self._repair_discovery_record)
                if candidate is not None:
                    self._repair_plan = candidate
                    summary = f"Accepted {candidate.workload_type}: {candidate.explanation or candidate.start_command}"
                    result = json.dumps({"status": "accepted", "workload_type": candidate.workload_type, "message": feedback})
                else:
                    summary = f"Rejected plan: {feedback[:100]}"
                    result = json.dumps({"status": "rejected", "problems": feedback})
            else:
                result = f"Unknown tool: {name}"
                summary = "unknown tool"
                self._tool_log.append(ToolCallLog(
                    sequence=self._seq, tool_name=name,
                    arguments=args, result_summary=summary, success=False))
                return result, False

            if default_redactor is not None and isinstance(result, str):
                result = default_redactor.redact(result)

            if name != "run_command":
                self._emit(f"[RUN_AGENT:TOOL] {name} -> {summary}")

            self._tool_log.append(ToolCallLog(
                sequence=self._seq, tool_name=name,
                arguments=args, result_summary=summary, success=True))
            return result, True

        except Exception as exc:
            err = str(exc)
            if default_redactor is not None:
                err = default_redactor.redact(err)
            logger.warning("[RunAgent] Tool %r failed: %s", name, err)
            self._emit(f"[RUN_AGENT:TOOL] {name} FAILED: {err[:200]}", "ERROR")
            self._tool_log.append(ToolCallLog(
                sequence=self._seq, tool_name=name,
                arguments=args, result_summary=f"ERROR: {err[:200]}", success=False))
            return f"Tool error: {err}", False

    # ------------------------------------------------------------------
    # Trace helper
    # ------------------------------------------------------------------

    def _record_trace(self, result: RunResult) -> None:
        """Non-fatal: write a trace record after every run."""
        try:
            from agent.trace_recorder import record as _record_trace
            diff = self.tools.git_diff()
            _record_trace(self.sandbox_id, result, self._tool_log, diff)
        except Exception as exc:
            logger.warning("[RunAgent] Trace recording failed (non-fatal): %s", exc)
