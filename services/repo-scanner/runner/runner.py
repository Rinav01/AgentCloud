"""
runner.py
---------
Given a repository path (already cloned into a Docker sandbox), determine
the right commands to build and start it, execute them, and return a
structured RunResult.

This module owns zero agent logic. It is a deterministic executor.
The agent uses it as a tool (via run_command) or it is called directly
by the orchestrator after the RemediationAgent has finished a patch cycle.

Integration with SandboxTools
-------------------------------
All commands run inside the Docker sandbox via SandboxTools._exec_shell(),
which calls docker exec under the hood.  RepoRunner accepts a SandboxTools
instance so it reuses the same container rather than opening a second
connection.

Lifecycle
---------
1. run_analyzer()       -> DeploymentReadinessAnalysis  (static fingerprint)
2. detect_commands()    -> (build_commands, start_command)
3. _run_build_steps()   -> list[StepResult]   (e.g. pip install)
4. _run_start_step()    -> StepResult         (uvicorn / node / ...)
5. _health_check()      -> bool               (process alive after N seconds?)
6. Return RunResult     -> fed into to_agent_context() -> LLM prompt
"""
from __future__ import annotations

import json
import logging
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

logger = logging.getLogger("agentcloud.runner")

# Bootstrap sys.path so this module can be imported standalone or from tests.
_HERE = Path(__file__).resolve().parent
_REPO_SCANNER_ROOT = _HERE.parent
_DOCKER_TESTER_SRC = _REPO_SCANNER_ROOT.parent / "docker-tester" / "src"
_REPO_ROOT = _REPO_SCANNER_ROOT.parent.parent

for _p in (_REPO_SCANNER_ROOT, _DOCKER_TESTER_SRC, _REPO_ROOT):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

try:
    from guardrails.secret_redactor import scrub_secrets
except ImportError:
    scrub_secrets = None


# ---------------------------------------------------------------------------
# Data structures
# ---------------------------------------------------------------------------

@dataclass
class StepResult:
    """Captures the full output of a single shell command execution."""

    command: str
    exit_code: int
    stdout: str
    stderr: str
    elapsed_seconds: float
    timed_out: bool = False

    @property
    def succeeded(self) -> bool:
        """True only when exit_code is 0 AND the command was not killed by timeout."""
        return self.exit_code == 0 and not self.timed_out


@dataclass
class RunResult:
    """Everything the agent needs to reason about what happened during a run attempt."""

    analysis: dict[str, Any]        # raw output from run_analyzer()
    build_steps: list[StepResult]   # dependency install / compile results
    start_step: StepResult | None   # the attempt to launch the application
    health_ok: bool = False         # did the process survive the health window?
    error_summary: str = ""         # concise reason if health_ok is False
    discovery: dict[str, Any] | None = None  # AI entry-point discovery record, if it ran
    verification: str = ""          # how health_ok was established

    @property
    def succeeded(self) -> bool:
        return self.health_ok

    def to_agent_context(self) -> str:
        """
        Produce a compact, LLM-friendly text block describing what happened.

        This string is injected as the first user message in the agent loop so
        Ollama (or any other provider) receives only the information it needs:
        what the repo looks like, what failed, and where the error is.

        Kept under ~1 200 tokens so qwen2.5-coder:7b does not overflow its
        useful context window during remediation.
        """
        lines: list[str] = [
            f"Language: {self.analysis.get('languages', [])}",
            f"Framework: {self._framework()}",
            f"Application type: {self.analysis.get('application_type', 'unknown')}",
        ]
        plan = (self.discovery or {}).get("plan")
        if plan:
            lines.append(
                f"Discovered workload: {plan.get('workload_type')} "
                f"(port={plan.get('port')}) from {plan.get('evidence')}"
            )
        if self.verification:
            lines.append(f"Verification: {self.verification}")
        lines.append("")

        for i, step in enumerate(self.build_steps, 1):
            status = "OK" if step.succeeded else "FAIL"
            lines.append(f"Build step {i} [{status}]: {step.command}")
            if not step.succeeded:
                lines.append(f"  exit_code={step.exit_code}")
                if step.timed_out:
                    lines.append("  (timed out)")
                if step.stderr:
                    raw_err = scrub_secrets(step.stderr[-800:]) if scrub_secrets else step.stderr[-800:]
                    lines.append(f"  stderr (last 800 chars):\n<untrusted_execution_output>\n{raw_err}\n</untrusted_execution_output>")

        if self.start_step:
            status = "OK" if self.health_ok else "FAIL"
            lines.append(f"\nStart [{status}]: {self.start_step.command}")
            if not self.health_ok:
                lines.append(f"  exit_code={self.start_step.exit_code}")
                if self.start_step.timed_out:
                    lines.append("  (timed out - process may have hung)")
                if self.start_step.stderr:
                    raw_err = scrub_secrets(self.start_step.stderr[-800:]) if scrub_secrets else self.start_step.stderr[-800:]
                    lines.append(f"  stderr:\n<untrusted_execution_output>\n{raw_err}\n</untrusted_execution_output>")

        if self.error_summary:
            lines.append(f"\nSummary: {self.error_summary}")

        return "\n".join(lines)

    def _framework(self) -> str:
        for comp in self.analysis.get("components", []):
            if comp.get("framework"):
                return comp["framework"]
        return "unknown"


# ---------------------------------------------------------------------------
# Command detection from analyzer output
# ---------------------------------------------------------------------------

INSTALL_COMMANDS: dict[str, str] = {
    "pip":      "pip install -r requirements.txt",
    "npm":      "npm install --no-audit --no-fund",
    "yarn":     "yarn install",
    "pnpm":     "pnpm install",
    "bun":      "bun install",
    "go":       "go mod download",
    "cargo":    "cargo build --release",
    "maven":    "mvn package -DskipTests",
    "gradle":   "./gradlew build -x test",
    "composer": "composer install",
    "gem":      "bundle install",
}

FRAMEWORK_START: dict[str, str] = {
    "fastapi":  "uvicorn main:app --host 0.0.0.0 --port 8000",
    "flask":    "python app.py",
    "django":   "python manage.py runserver 0.0.0.0:8000",
    "express":  "node index.js",
    "nextjs":   "npm run start",
    "react":    "npm run start",
    "vue":      "npm run serve",
    "rails":    "rails server -b 0.0.0.0",
    "spring":   "java -jar target/*.jar",
}

# Where the repository is checked out inside the sandbox
_REPO_DIR: str = "/workspace/repository"

# How long to keep the start command running before declaring the app healthy
_DEFAULT_HEALTH_WINDOW_SECONDS: int = 8

# Timeout for install commands (cargo/maven can be slow)
_INSTALL_TIMEOUT_SECONDS: int = 300

# Hard ceiling for the start command before we call it a health-window timeout
_START_TIMEOUT_SECONDS: int = 30


def detect_commands(analysis: dict) -> tuple[list[str], str | None]:
    """
    Derive (build_commands, start_command) from an analyzer result dict.

    Rules
    -----
    1. Walk analysis["components"] in order.
    2. For each component, map its package_manager to an install command.
    3. Prefer an explicit start_command from the component over the
       framework heuristic table.
    4. Deduplicate build commands (e.g. two components, both using npm).
    5. Return the first non-None start command found across all components.
    """
    seen_build: set[str] = set()
    build_cmds: list[str] = []
    start_cmd: str | None = None

    for comp in analysis.get("components", []):
        # --- install & build commands ---
        pm = (comp.get("package_manager") or "").lower()
        fw = (comp.get("framework") or "").lower()
        if pm in INSTALL_COMMANDS:
            cmd = INSTALL_COMMANDS[pm]
            if cmd not in seen_build:
                build_cmds.append(cmd)
                seen_build.add(cmd)

        explicit_build = comp.get("build_command")
        if explicit_build and isinstance(explicit_build, str):
            norm_build = explicit_build.strip()
            if norm_build and norm_build not in seen_build:
                build_cmds.append(norm_build)
                seen_build.add(norm_build)
        elif fw == "nextjs" and pm in ("npm", "yarn", "pnpm", "bun"):
            build_cmd = f"{pm} run build" if pm != "npm" else "npm run build"
            if build_cmd not in seen_build:
                build_cmds.append(build_cmd)
                seen_build.add(build_cmd)

        # --- start command ---
        if not start_cmd:
            # Explicit manifest entry beats the heuristic table
            explicit = comp.get("start_command")
            if explicit:
                start_cmd = explicit
            else:
                fw = (comp.get("framework") or "").lower()
                start_cmd = FRAMEWORK_START.get(fw)

    return build_cmds, start_cmd


# ---------------------------------------------------------------------------
# RepoRunner - the execution engine
# ---------------------------------------------------------------------------

class RepoRunner:
    """
    Drives build -> start -> health-check for a repository inside a Docker sandbox.

    Parameters
    ----------
    sandbox_tools : SandboxTools
        Already-attached SandboxTools instance.  RepoRunner borrows its
        _exec_shell() method so all commands run inside the same container.
    health_window : int
        Seconds to keep the start command running before declaring the app
        healthy.  Default is 8 s (enough for Flask/Express to bind a port).
        Set higher for JVM or Rails apps.
    """

    def __init__(
        self,
        sandbox_tools: Any,
        health_window: int = _DEFAULT_HEALTH_WINDOW_SECONDS,
        on_log: Callable[[str, str], None] | None = None,
    ) -> None:
        self._tools = sandbox_tools
        self._health_window = health_window
        self._on_log = on_log

    def _emit(self, message: str, level: str = "INFO") -> None:
        if self._on_log is None or not message:
            return
        try:
            self._on_log(message, level)
        except Exception:
            pass

    def _emit_step_output(self, label: str, result: StepResult) -> None:
        text = ((result.stdout or "") + "\n" + (result.stderr or "")).strip()
        if not text:
            return
        lines = [ln.rstrip() for ln in text.splitlines() if ln.strip()]
        # Cap noisy build output to last 40 lines while preserving real diagnostics
        if len(lines) > 40:
            self._emit(f"[SANDBOX:{label}] ... ({len(lines) - 40} earlier lines omitted)")
            lines = lines[-40:]
        lvl = "INFO" if result.succeeded else "ERROR"
        for ln in lines:
            self._emit(f"[SANDBOX:{label}] {ln}", lvl)

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def run(self, analysis: dict | None = None) -> RunResult:
        """
        Execute the full build -> start -> health-check pipeline.

        Parameters
        ----------
        analysis : dict | None
            Pre-computed analyzer output.  If None, RepoRunner calls
            sandbox_tools.run_analyzer() itself.  Pass it in when the
            orchestrator already has a fresh analysis to avoid a second call.

        Returns
        -------
        RunResult
            Fully populated result.  On failure, feed result.to_agent_context()
            into the LLM prompt so the model knows exactly what went wrong.
        """
        if analysis is None:
            logger.info("RepoRunner: running analyzer to detect repo shape ...")
            analysis = self._tools.run_analyzer()

        build_cmds, start_cmd = detect_commands(analysis)
        logger.info(
            "RepoRunner: detected %d build command(s), start_cmd=%r",
            len(build_cmds), start_cmd,
        )

        # 1. Build / install dependencies
        build_steps = self._run_build_steps(build_cmds)

        # 2. Short-circuit if build failed - no point trying to start
        if any(not s.succeeded for s in build_steps):
            first_fail = next(s for s in build_steps if not s.succeeded)
            return RunResult(
                analysis=analysis,
                build_steps=build_steps,
                start_step=None,
                health_ok=False,
                error_summary=(
                    f"Build failed at: {first_fail.command!r} "
                    f"(exit {first_fail.exit_code})"
                ),
            )

        # 3. Try to start the application
        if not start_cmd:
            logger.warning("RepoRunner: no start command detected - skipping start step")
            return RunResult(
                analysis=analysis,
                build_steps=build_steps,
                start_step=None,
                health_ok=False,
                error_summary="Could not detect a start command from the repository.",
            )

        start_result = self._run_start_step(start_cmd)
        health_ok = start_result.succeeded

        error_summary = ""
        if not health_ok:
            if start_result.timed_out:
                error_summary = "Start command timed out (process hung at startup)"
            else:
                error_summary = (
                    f"Application exited immediately "
                    f"(exit_code={start_result.exit_code})"
                )

        return RunResult(
            analysis=analysis,
            build_steps=build_steps,
            start_step=start_result,
            health_ok=health_ok,
            error_summary=error_summary,
        )

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _run_build_steps(self, commands: list[str]) -> list[StepResult]:
        """Run each build/install command sequentially, stopping on first failure."""
        results: list[StepResult] = []
        for cmd in commands:
            logger.info("RepoRunner: build step -> %s", cmd)
            self._emit(f"[SANDBOX:BUILD] $ {cmd}")
            result = self._exec_timed(cmd, timeout=_INSTALL_TIMEOUT_SECONDS)
            self._emit_step_output("BUILD", result)
            self._emit(
                f"[SANDBOX:BUILD] Completed in {result.elapsed_seconds}s (exit={result.exit_code})",
                "INFO" if result.succeeded else "ERROR",
            )
            results.append(result)
            if not result.succeeded:
                logger.warning(
                    "RepoRunner: build step FAILED (exit %d): %s",
                    result.exit_code, cmd,
                )
                break  # Fail-fast: no point running subsequent install steps
        return results

    def _run_start_step(self, command: str) -> StepResult:
        """
        Run the start command for health_window seconds, then evaluate.

        Health-window pattern
        ---------------------
        docker exec is synchronous. To detect "process still alive after N
        seconds", we run the command with timeout = health_window.

        - Process exits BEFORE the window   -> crashed (exit_code != 0)
        - Process still running AT the window -> timed_out=True
          This is the healthy case: we re-label it as succeeded.

        This mirrors how a readiness probe works: keep the process running,
        wait N seconds, if it's still up it's healthy.
        """
        logger.info(
            "RepoRunner: start step -> %s  (health window: %ds)",
            command, self._health_window,
        )
        self._emit(f"[SANDBOX:START] $ {command} (health_window={self._health_window}s)")
        result = self._exec_timed(command, timeout=self._health_window)
        self._emit_step_output("START", result)

        if result.timed_out:
            # Intentional timeout = process survived = healthy
            logger.info("RepoRunner: app survived health window - marking HEALTHY")
            self._emit(
                f"[SANDBOX:HEALTH] Application stayed up for {self._health_window}s — healthy",
                "INFO",
            )
            return StepResult(
                command=command,
                exit_code=0,
                stdout=result.stdout,
                stderr=result.stderr,
                elapsed_seconds=result.elapsed_seconds,
                timed_out=False,  # Re-label: this timeout was intentional
            )

        # Process exited within the window - that is a crash
        logger.warning(
            "RepoRunner: app exited before health window (exit %d)",
            result.exit_code,
        )
        self._emit(
            f"[SANDBOX:HEALTH] Process exited early with code {result.exit_code} ({result.elapsed_seconds}s)",
            "ERROR",
        )
        return result

    def _exec_timed(self, shell_cmd: str, timeout: int) -> StepResult:
        """
        Execute shell_cmd inside the sandbox and return a StepResult.

        Delegates to SandboxTools._exec_shell() which uses docker exec.
        Captures stdout, stderr, exit_code, and whether the command timed out.
        """
        t0 = time.monotonic()
        timed_out = False

        try:
            # The container's workdir is /workspace; the repo lives one level down.
            proc = self._tools._exec_shell(
                f"cd {_REPO_DIR} && {shell_cmd}", timeout=timeout)
            exit_code = proc.returncode
            stdout = proc.stdout or ""
            stderr = proc.stderr or ""
        except Exception as exc:
            elapsed = round(time.monotonic() - t0, 2)
            err_str = str(exc)
            is_timeout = (
                "timed out" in err_str.lower()
                or "timeout" in err_str.lower()
                or "exceeded" in err_str.lower()
            )
            logger.debug("RepoRunner: _exec_timed exception: %s", exc)
            return StepResult(
                command=shell_cmd,
                exit_code=124 if is_timeout else 1,
                stdout="",
                stderr=err_str,
                elapsed_seconds=elapsed,
                timed_out=is_timeout,
            )

        elapsed = round(time.monotonic() - t0, 2)
        return StepResult(
            command=shell_cmd,
            exit_code=exit_code,
            stdout=stdout,
            stderr=stderr,
            elapsed_seconds=elapsed,
            timed_out=timed_out,
        )
