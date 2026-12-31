"""
trace_recorder.py
-----------------
Persists a structured record of every RunAgent execution.

Each trace contains:
  - the sandbox id and a compact snapshot of the analyzer output
  - every build step and the start command
  - every tool call the agent made
  - the run result (succeeded/failed, error summary)
  - a git diff of all changes the agent made

Traces are written as JSONL to ~/.agentcloud/traces/traces.jsonl
(override the directory with AGENTCLOUD_TRACE_DIR).  One JSON object per
line; each line is self-contained.

These records are the raw material for:
  - debugging agent failures
  - RAG retrieval (inject similar past fixes into the prompt)
  - future fine-tuning dataset construction
"""
from __future__ import annotations

import json
import logging
import os
from datetime import datetime, timezone
from pathlib import Path

logger = logging.getLogger("agentcloud.agent.trace_recorder")

_DEFAULT_TRACE_DIR = Path.home() / ".agentcloud" / "traces"


def record(
    sandbox_id: str,
    run_result,          # RunResult from runner.py
    tool_log: list,      # list[ToolCallLog]
    git_diff: str = "",
) -> Path:
    """Append one execution trace to disk. Returns the path of the trace file."""
    trace_dir = Path(os.getenv("AGENTCLOUD_TRACE_DIR", str(_DEFAULT_TRACE_DIR)))
    trace_dir.mkdir(parents=True, exist_ok=True)
    trace_file = trace_dir / "traces.jsonl"

    analysis = run_result.analysis or {}
    trace = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "sandbox_id": sandbox_id,
        "succeeded": run_result.succeeded,
        "error_summary": run_result.error_summary,
        "analysis_snapshot": {
            "languages": analysis.get("languages", []),
            "application_type": analysis.get("application_type"),
            "components": [
                {
                    "type": c.get("type"),
                    "framework": c.get("framework"),
                    "package_manager": c.get("package_manager"),
                }
                for c in analysis.get("components", [])
            ],
        },
        "build_steps": [
            {
                "command": s.command,
                "exit_code": s.exit_code,
                "stderr_tail": s.stderr[-500:] if s.stderr else "",
                "elapsed_seconds": round(s.elapsed_seconds, 2),
            }
            for s in run_result.build_steps
        ],
        "start_command": run_result.start_step.command if run_result.start_step else None,
        "health_ok": run_result.health_ok,
        "verification": getattr(run_result, "verification", ""),
        "discovery": getattr(run_result, "discovery", None),
        "tool_calls": [
            {
                "seq": t.sequence,
                "tool": t.tool_name,
                "args": t.arguments,
                "summary": t.result_summary[:300],
                "success": t.success,
            }
            for t in tool_log
        ],
        "git_diff": git_diff,
    }

    with trace_file.open("a", encoding="utf-8") as f:
        f.write(json.dumps(trace, default=str) + "\n")

    logger.info("Trace written to %s (%d tool calls)", trace_file, len(tool_log))
    return trace_file
