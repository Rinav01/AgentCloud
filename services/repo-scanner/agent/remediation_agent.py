"""
remediation_agent.py
--------------------
The AI Remediation Agent — Phase 3 of the AgentCloud pipeline.

Migrated to google-genai (new SDK) from deprecated google-generativeai.
"""

from __future__ import annotations

import json
import logging
import os
import sys
import time
from pathlib import Path
from typing import Any

guardrails_dir = Path(__file__).resolve().parents[3] / "guardrails"
if str(guardrails_dir.parent) not in sys.path:
    sys.path.insert(0, str(guardrails_dir.parent))

try:
    from guardrails.policy_engine import default_policy_engine, PolicyViolationError
    from guardrails.secret_redactor import default_redactor
except ImportError as exc:
    raise RuntimeError(
        "guardrails package is required for RemediationAgent (fail-closed policy)"
    ) from exc

from .llm_providers import get_provider
from .sandbox_tools import SandboxTools, SandboxToolError
from .prompts import SYSTEM_PROMPT, build_user_prompt
from .models import (
    RemediationResult,
    RemediationStatus,
    ToolCallLog,
    UserActionRequest,
)

logger = logging.getLogger("agentcloud.agent.remediation")

# Maximum total tool calls per attempt to prevent runaway loops
MAX_TOOL_CALLS_PER_ATTEMPT = 40
# Circuit breaker: max remediation attempts
MAX_ATTEMPTS = 3
# Per-command timeout (seconds) & total remediation wall-clock budget (3 minutes)
MAX_COMMAND_TIMEOUT_SECONDS = 20
REMEDIATION_BUDGET_SECONDS = 180
MAX_TOOL_RESULT_CHARS = int(os.getenv("MAX_TOOL_RESULT_CHARS", "20000"))


class RemediationUnavailableError(RuntimeError):
    """Raised when a real LLM run is required but Gemini is not configured."""


class RemediationAgent:
    """
    AI Remediation Agent using Google Gemini with native function calling.

    Operates through a strict tool interface — all mutations happen inside
    the sandboxed Docker container via SandboxTools.
    Uses the new google-genai SDK (not deprecated google-generativeai).
    """

    def __init__(self, sandbox_id: str, tools: SandboxTools | None = None, require_llm: bool = False, on_log: Any = None):
        self.sandbox_id = sandbox_id
        self.tools = tools or SandboxTools(sandbox_id)
        self.policy_engine = default_policy_engine
        self.secret_redactor = default_redactor
        self._tool_call_log: list[ToolCallLog] = []
        self._call_sequence = 0
        self._on_log = on_log
        self._provider = get_provider()

        if self._provider is None:
            logger.warning("No LLM provider configured — agent will run in dry-run mode.")
            self._emit("[REMEDIATE] No LLM provider active — running dry-run", "WARN")
        else:
            model_info = getattr(self._provider, "model_name", "unknown")
            self._emit(f"[REMEDIATE] Active AI Provider: {self._provider.__class__.__name__} ({model_info})")

        gemini_key = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
        if require_llm and not gemini_key:
            raise RemediationUnavailableError(
                "AI remediation requires GEMINI_API_KEY and the google-genai package; refusing to dry-run."
            )
        if require_llm and self._provider is None:
            raise RemediationUnavailableError(
                "AI remediation requires GEMINI_API_KEY and the google-genai package; refusing to dry-run."
            )

    def _emit(self, message: str, level: str = "INFO") -> None:
        if self._on_log is None or not message:
            return
        try:
            self._on_log(message, level)
        except Exception:
            pass

    # ------------------------------------------------------------------
    # Public entry point
    # ------------------------------------------------------------------

    def run(
        self,
        issues: list[dict[str, Any]],
        analysis: dict[str, Any],
        attempt: int = 1,
        test_failure_summary: str | None = None,
        previous_files_changed: list[str] | None = None,
        recalled_memories_block: str | None = None,
    ) -> RemediationResult:
        """
        Run the remediation agent for one attempt.

        Parameters
        ----------
        issues      List of ReadinessIssue dicts (all issues from Phase 2).
        analysis    Full DeploymentReadinessAnalysis.model_dump() output.
        attempt     Current attempt number (1–3).
        """
        # 1. Separate agent-resolvable from user-blocked issues
        agent_issues = [i for i in issues if i.get("resolution", {}).get("agent_allowed", False)]
        blocked_issues = [i for i in issues if not i.get("resolution", {}).get("agent_allowed", False)]

        # Compile UserActionRequests for blocked issues
        user_actions = [
            UserActionRequest(
                issue_id=i["id"],
                message=i["message"],
                actions=i.get("resolution", {}).get("actions", []),
                description=i.get("resolution", {}).get("description"),
            )
            for i in blocked_issues
        ]

        if not agent_issues:
            # Nothing for the agent to do — only user-blocked issues
            return RemediationResult(
                sandbox_id=self.sandbox_id,
                status=RemediationStatus.BLOCKED_BY_USER,
                attempt=attempt,
                issues_skipped=[i["id"] for i in blocked_issues],
                user_actions=user_actions,
                tool_calls=[],
            )

        logger.info(
            "[Attempt %d] Starting remediation for %d agent-resolvable issues, %d user-blocked.",
            attempt, len(agent_issues), len(blocked_issues)
        )

        # 2. Run the agent loop (LLM required — never fake COMPLETED without an active provider)
        self._last_agent_summary: str | None = None
        if self._provider is None:
            return RemediationResult(
                sandbox_id=self.sandbox_id,
                status=RemediationStatus.FAILED,
                attempt=attempt,
                issues_resolved=[],
                issues_skipped=[i["id"] for i in blocked_issues],
                user_actions=user_actions,
                tool_calls=self._tool_call_log,
                files_changed=[],
                git_diff="",
                post_analysis=analysis,
            )

        post_analysis, resolved_ids, files_changed, diff = self._run_llm_loop(
            agent_issues,
            analysis,
            test_failure_summary=test_failure_summary,
            previous_files_changed=previous_files_changed,
            attempt=attempt,
            recalled_memories_block=recalled_memories_block,
        )

        # 3. Determine final status
        remaining_blocking = 0
        if post_analysis:
            remaining_blocking = post_analysis.get("readiness", {}).get("blocking_count", 0)

        status = (
            RemediationStatus.COMPLETED
            if remaining_blocking == 0
            else RemediationStatus.RUNNING  # More work needed
        )

        if user_actions and status == RemediationStatus.COMPLETED:
            status = RemediationStatus.BLOCKED_BY_USER

        citations = _extract_memory_citations(self._last_agent_summary) if recalled_memories_block else []

        return RemediationResult(
            sandbox_id=self.sandbox_id,
            status=status,
            attempt=attempt,
            issues_resolved=resolved_ids,
            issues_skipped=[i["id"] for i in blocked_issues],
            user_actions=user_actions,
            tool_calls=self._tool_call_log,
            files_changed=files_changed,
            git_diff=diff,
            post_analysis=post_analysis,
            agent_summary=self._last_agent_summary,
            memory_citations=citations,
        )

    # ------------------------------------------------------------------
    # LLM function-calling loop
    # ------------------------------------------------------------------

    def _run_llm_loop(
        self,
        agent_issues: list[dict[str, Any]],
        analysis: dict[str, Any],
        test_failure_summary: str | None = None,
        previous_files_changed: list[str] | None = None,
        attempt: int = 1,
        recalled_memories_block: str | None = None,
    ) -> tuple[dict | None, list[str], list[str], str]:
        """
        Execute the LLM function-calling loop via the ProviderAdapter.
        """
        user_prompt = build_user_prompt(
            agent_issues,
            analysis,
            test_failure_summary=test_failure_summary,
            previous_files_changed=previous_files_changed,
            attempt=attempt,
            recalled_memories_block=recalled_memories_block,
        )
        files_changed: list[str] = []
        tool_call_count = 0
        post_analysis: dict | None = None
        deadline = time.monotonic() + REMEDIATION_BUDGET_SECONDS

        self._emit(f"[REMEDIATE:THINK] Diagnosing failure & planning patch (attempt {attempt})...")
        function_calls = self._provider.send_message(user_prompt, system_prompt=SYSTEM_PROMPT)

        while tool_call_count < MAX_TOOL_CALLS_PER_ATTEMPT and time.monotonic() < deadline:
            if not function_calls:
                break

            tool_results = []
            for fc in function_calls:
                if time.monotonic() >= deadline:
                    self._emit("[REMEDIATE:WARN] 3-minute remediation budget reached; stopping tool loop.", "WARN")
                    break
                tool_call_count += 1
                self._call_sequence += 1
                name = fc.name
                args = fc.args

                result, success = self._dispatch_tool(name, args)

                # Track file changes (normalize env.example -> .env.example)
                if name in ("write_file", "modify_file") and success:
                    path = SandboxTools._normalize_agent_write_path(args.get("path", ""))
                    if path and path not in files_changed:
                        files_changed.append(path)
                elif name == "delete_file" and success:
                    path = args.get("path", "")
                    if path and path not in files_changed:
                        files_changed.append(f"[DELETED] {path}")

                if name == "run_analyzer" and success:
                    try:
                        post_analysis = json.loads(result) if isinstance(result, str) else result
                    except Exception:
                        pass

                result_text = str(result) if not isinstance(result, str) else result
                if len(result_text) > MAX_TOOL_RESULT_CHARS:
                    result_text = (
                        result_text[:MAX_TOOL_RESULT_CHARS]
                        + f"\n...[truncated {len(result_text) - MAX_TOOL_RESULT_CHARS} chars]"
                    )
                tool_results.append({
                    "id": fc.id,
                    "name": name,
                    "result": result_text,
                })

            try:
                function_calls = self._provider.send_tool_results(tool_results)
            except Exception as exc:
                if any(c in str(exc) for c in ("504", "DEADLINE_EXCEEDED", "timed out", "Timeout")):
                    raise RuntimeError(
                        f"LLM timeout after {tool_call_count} tool calls "
                        f"(raise LLM_TIMEOUT_SECONDS or reduce context): {exc}"
                    ) from exc
                raise

        diff = self._get_final_diff()
        try:
            msgs = getattr(self._provider, "messages", None) or []
            for m in reversed(msgs):
                if isinstance(m, dict) and m.get("role") == "assistant" and m.get("content"):
                    self._last_agent_summary = str(m["content"])
                    break
        except Exception:
            pass
        if post_analysis and isinstance(post_analysis, dict):
            remaining_blocking = {
                i.get("id")
                for i in (post_analysis.get("readiness") or {}).get("issues", [])
                if i.get("deployment_blocking")
            }
            resolved_ids = [i["id"] for i in agent_issues if i.get("id") not in remaining_blocking]
        else:
            resolved_ids = [i["id"] for i in agent_issues] if diff.strip() else []
        return post_analysis, resolved_ids, files_changed, diff

    # ------------------------------------------------------------------
    # Dry-run fallback (no API key)
    # ------------------------------------------------------------------

    def _dry_run(
        self,
        agent_issues: list[dict[str, Any]],
        analysis: dict[str, Any],
    ) -> tuple[dict | None, list[str], list[str], str]:
        """
        Simulate what the agent would do without calling the LLM.
        This is used for testing / when no API key is configured.
        Records simulated tool calls in the log.
        """
        logger.info("[DRY-RUN] Simulating remediation for issues: %s",
                    [i["id"] for i in agent_issues])

        self._call_sequence += 1
        self._tool_call_log.append(ToolCallLog(
            sequence=self._call_sequence,
            tool_name="list_files",
            arguments={"path": "."},
            result_summary="[DRY-RUN] Would list workspace files",
            success=True,
        ))

        for issue in agent_issues:
            issue_id = issue["id"]
            target_path = issue.get("resolution", {}).get("target_path") or "Dockerfile"
            self._call_sequence += 1
            self._tool_call_log.append(ToolCallLog(
                sequence=self._call_sequence,
                tool_name="write_file",
                arguments={"path": target_path, "content": f"# Auto-generated for {issue_id}"},
                result_summary=f"[DRY-RUN] Would write {target_path}",
                success=True,
            ))

        self._call_sequence += 1
        self._tool_call_log.append(ToolCallLog(
            sequence=self._call_sequence,
            tool_name="run_analyzer",
            arguments={},
            result_summary="[DRY-RUN] Would re-run analyzer",
            success=True,
        ))

        resolved_ids = [i["id"] for i in agent_issues]
        files_changed = [issue.get("resolution", {}).get("target_path") or "Dockerfile" for issue in agent_issues]
        return None, resolved_ids, files_changed, ""

    # ------------------------------------------------------------------
    # Tool dispatcher
    # ------------------------------------------------------------------

    def _dispatch_tool(self, name: str, args: dict[str, Any]) -> tuple[Any, bool]:
        """Execute a named tool with arguments. Evaluates through PolicyEngine and redacts secrets."""
        try:
            # Deterministic Policy Engine gate
            if self.policy_engine is not None:
                decision = self.policy_engine.evaluate_action(
                    subject=self.sandbox_id,
                    action_name=name,
                    parameters=args,
                )
                if not decision.allowed:
                    raise PolicyViolationError(decision)

            target_hint = ""
            if isinstance(args, dict):
                raw_hint = args.get("path") or args.get("pattern") or args.get("command") or ""
                if raw_hint:
                    hint_str = str(raw_hint).strip().splitlines()[0][:80]
                    if self.secret_redactor is not None:
                        hint_str = self.secret_redactor.redact(hint_str)
                    target_hint = f" ({hint_str})"
            self._emit(f"[REMEDIATE:TOOL:START] {name}{target_hint}")

            if name == "list_files":
                result = self.tools.list_files(args.get("path", "."))
                summary = f"Listed {len(result)} entries"
            elif name == "read_file":
                result = self.tools.read_file(args["path"], args.get("max_lines", 500))
                summary = f"Read {len(result.splitlines())} lines from {args['path']}"
            elif name == "search_files":
                result = self.tools.search_files(args["pattern"], args.get("file_pattern", "*"))
                summary = f"Found {len(result)} matches"
                result = json.dumps(result)
            elif name == "write_file":
                norm_path = SandboxTools._normalize_agent_write_path(args["path"])
                result = self.tools.write_file(norm_path, args["content"])
                summary = f"Wrote {norm_path}"
                result = str(result)
            elif name == "modify_file":
                norm_path = SandboxTools._normalize_agent_write_path(args["path"])
                result = self.tools.modify_file(norm_path, args["target"], args["replacement"])
                summary = f"Modified {norm_path}"
                result = str(result)
            elif name == "delete_file":
                result = self.tools.delete_file(args["path"])
                summary = f"Deleted {args['path']}"
                result = str(result)
            elif name == "run_command":
                cmd_display = self.secret_redactor.redact(args["command"]) if self.secret_redactor else args["command"]
                self._emit(f"[REMEDIATE:CMD] $ {cmd_display}")
                bounded_timeout = min(int(args.get("timeout", MAX_COMMAND_TIMEOUT_SECONDS)), MAX_COMMAND_TIMEOUT_SECONDS)
                result = self.tools.run_command(args["command"], bounded_timeout)
                summary = f"Command exit={result['returncode']}"
                cmd_lines = ((result.get("stdout") or "") + "\n" + (result.get("stderr") or "")).strip().splitlines()[-15:]
                for ln in cmd_lines:
                    safe_ln = self.secret_redactor.redact(ln) if self.secret_redactor else ln
                    self._emit(f"[REMEDIATE:CMD] {safe_ln}", "INFO" if result["returncode"] == 0 else "WARN")
                result = json.dumps(result)
            elif name == "git_diff":
                result = self.tools.git_diff()
                summary = f"Diff: {len(result.splitlines())} lines"
            elif name == "run_analyzer":
                result = self.tools.run_analyzer()
                summary = f"Analyzer: ready={result.get('readiness', {}).get('deployment_ready', '?')}"
                result = json.dumps(result)
            else:
                result = f"Unknown tool: {name}"
                summary = "Unknown tool"

            # Scrub secrets from output
            if self.secret_redactor is not None and isinstance(result, str):
                result = self.secret_redactor.redact(result)

            if name != "run_command":
                self._emit(f"[REMEDIATE:TOOL] {name} -> {summary}")

            safe_args = (
                {k: (self.secret_redactor.redact(v) if isinstance(v, str) else v) for k, v in args.items()}
                if self.secret_redactor is not None and isinstance(args, dict)
                else args
            )
            self._tool_call_log.append(ToolCallLog(
                sequence=self._call_sequence,
                tool_name=name,
                arguments=safe_args,
                result_summary=summary,
                success=True,
            ))
            return result, True

        except (SandboxToolError, PolicyViolationError, Exception) as e:
            error_msg = str(e)
            if self.secret_redactor is not None:
                error_msg = self.secret_redactor.redact(error_msg)
            logger.error("Tool '%s' failed: %s", name, error_msg)
            safe_args = (
                {k: (self.secret_redactor.redact(v) if isinstance(v, str) else v) for k, v in args.items()}
                if self.secret_redactor is not None and isinstance(args, dict)
                else args
            )
            self._tool_call_log.append(ToolCallLog(
                sequence=self._call_sequence,
                tool_name=name,
                arguments=safe_args,
                result_summary=f"ERROR: {error_msg}",
                success=False,
            ))
            return f"Tool error: {error_msg}", False

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------

    def _extract_post_analysis(self) -> dict | None:
        """Find the last run_analyzer result in the tool log."""
        for call in reversed(self._tool_call_log):
            if call.tool_name == "run_analyzer" and call.success:
                # Result is in the summary — for the real result we'd need to store it
                # In the LLM loop we handle this via the actual return value
                return None  # Will be populated during the loop
        return None

    def _get_final_diff(self) -> str:
        """Get the final git diff from the sandbox."""
        try:
            return self.tools.git_diff()
        except Exception as e:
            logger.warning("Could not get final diff: %s", e)
            return ""


# ---------------------------------------------------------------------------
# Orchestrator: handles the full circuit-breaker retry loop
# ---------------------------------------------------------------------------

class RemediationOrchestrator:
    """
    Wraps RemediationAgent with the circuit-breaker retry loop.

    Attempts remediation up to MAX_ATTEMPTS times. If post-analysis still
    shows blocking issues after MAX_ATTEMPTS, the deployment is marked FAILED.
    """

    def __init__(self, sandbox_id: str, tools: SandboxTools | None = None, require_llm: bool = False, on_log: Any = None, max_attempts: int | None = None):
        self.sandbox_id = sandbox_id
        self.tools = tools
        self.require_llm = require_llm
        self.max_attempts = MAX_ATTEMPTS if max_attempts is None else max(1, int(max_attempts))
        self._on_log = on_log

    def remediate(
        self,
        issues: list[dict[str, Any]],
        analysis: dict[str, Any],
        test_failure_summary: str | None = None,
        attempt_offset: int = 0,
        recalled_memories_block: str | None = None,
    ) -> RemediationResult:
        """
        Run the full remediation loop with circuit-breaker protection and 3-minute total budget.
        """
        result = None
        previous_files_changed: list[str] = []
        deadline = time.monotonic() + REMEDIATION_BUDGET_SECONDS

        for attempt in range(1, self.max_attempts + 1):
            if time.monotonic() >= deadline:
                break
            display_attempt = attempt_offset + attempt
            display_total = max(MAX_ATTEMPTS, display_attempt) if self.max_attempts == 1 else self.max_attempts
            logger.info("Remediation attempt %d/%d for sandbox %s",
                        display_attempt, display_total, self.sandbox_id)
            if self._on_log is not None:
                try:
                    self._on_log(
                        f"[REMEDIATE] Starting AI remediation attempt {display_attempt}/{display_total} ({len(issues)} issue(s))",
                        "INFO",
                    )
                except Exception:
                    pass

            agent = RemediationAgent(self.sandbox_id, tools=self.tools, require_llm=self.require_llm, on_log=self._on_log)
            result = agent.run(
                issues,
                analysis,
                attempt=display_attempt,
                test_failure_summary=test_failure_summary,
                previous_files_changed=previous_files_changed or None,
                recalled_memories_block=recalled_memories_block,
            )
            for f in result.files_changed:
                if f not in previous_files_changed:
                    previous_files_changed.append(f)

            if previous_files_changed:
                result.files_changed = list(previous_files_changed)

            if result.status in (
                RemediationStatus.COMPLETED,
                RemediationStatus.BLOCKED_BY_USER,
            ):
                logger.info(
                    "Remediation completed on attempt %d with status: %s",
                    attempt, result.status
                )
                return result

            # When self-healing a build/runtime failure (test_failure_summary set),
            # Vault-managed secret/env/healthcheck AST issues do not block retrying
            # docker build/test once the agent has patched files in the sandbox.
            if test_failure_summary and result.files_changed:
                logger.info(
                    "Self-healing patched %s on attempt %d; returning COMPLETED to retry build/test.",
                    result.files_changed,
                    attempt,
                )
                result.status = RemediationStatus.COMPLETED
                return result

            if result.post_analysis:
                # Refresh issues list from post-analysis for next attempt
                remaining = result.post_analysis.get("readiness", {}).get("issues", [])
                if not remaining:
                    result.status = RemediationStatus.COMPLETED
                    return result
                issues = remaining

        # All attempts exhausted
        if result is not None:
            result.files_changed = list(previous_files_changed)
            result.status = RemediationStatus.FAILED
            result.error = (
                f"Remediation failed after {self.max_attempts} attempts. "
                f"Remaining blocking issues: {result.post_analysis.get('readiness', {}).get('blocking_count', '?') if result.post_analysis else 'unknown'}"
            )
        return result


def _extract_memory_citations(summary: str | None) -> list[str]:
    if not summary:
        return []
    citations: list[str] = []
    markers = ("memory", "recalled", "similar failure", "fixed by", "previously", "[worked]", "hindsight")
    for raw_line in summary.splitlines():
        line = raw_line.strip(" -*\t")
        if not line:
            continue
        lower = line.lower()
        if any(m in lower for m in markers):
            citations.append(line[:240])
        if len(citations) >= 5:
            break
    return citations
