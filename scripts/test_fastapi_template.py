#!/usr/bin/env python3
"""
scripts/test_fastapi_template.py
---------------------------------
AgentCloud End-to-End Autonomous Deployment Test
Target: https://github.com/tiangolo/full-stack-fastapi-template

Runs all 9 steps from commands.md automatically:
  0. Verify prerequisites (Docker + sandbox image)
  1. Load & validate environment (Gemini API key)
  2. Verify Gemini authentication and connectivity
  3. Provision isolated sandbox + clone repository
  4. Pre-flight repository inspection (no changes)
  5. Run RunAgent (analysis -> discovery -> build -> start -> health check -> repair)
  6. Extract git diff -> save agent_repair.diff
  7. Print 14-point structured report + final verdict
  8. Cleanup sandbox container and temp files

Usage (from the AgentCloud project root):
    ./agent/bin/python scripts/test_fastapi_template.py
    ./agent/bin/python scripts/test_fastapi_template.py --skip-cleanup
    ./agent/bin/python scripts/test_fastapi_template.py --verbose
    ./agent/bin/python scripts/test_fastapi_template.py --diff-file /tmp/my.diff
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import subprocess
import sys
import time
from pathlib import Path

# ---------------------------------------------------------------------------
# Bootstrap sys.path — must happen before any AgentCloud imports
# ---------------------------------------------------------------------------
_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(_ROOT / "services" / "repo-scanner"))
sys.path.insert(0, str(_ROOT / "services" / "docker-tester" / "src"))

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------
REPO_URL        = "https://github.com/tiangolo/full-stack-fastapi-template"
WORKSPACE_ROOT  = Path.home() / "agentcloud_sandboxes"
SANDBOX_ID_FILE = _ROOT / ".active_sandbox_id"
RESULT_FILE     = _ROOT / ".agent_run_result.json"
SANDBOX_IMAGE   = "agentcloud-analyzer-sandbox"

GREEN  = "\033[92m"
RED    = "\033[91m"
YELLOW = "\033[93m"
CYAN   = "\033[96m"
BOLD   = "\033[1m"
RESET  = "\033[0m"

# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def _parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(
        description="AgentCloud E2E test: autonomous deployment readiness"
    )
    p.add_argument(
        "--repo-url", default=REPO_URL,
        help=f"Target GitHub repository URL to clone and test (default: {REPO_URL})."
    )
    p.add_argument(
        "--skip-cleanup", action="store_true",
        help="Keep the sandbox container alive after the test for manual inspection."
    )
    p.add_argument(
        "--diff-file", default=str(_ROOT / "agent_repair.diff"),
        help="Path where the agent's git diff is saved (default: agent_repair.diff)."
    )
    p.add_argument(
        "--verbose", action="store_true",
        help="Enable INFO-level logging from the AgentCloud agent."
    )
    return p.parse_args()

# ---------------------------------------------------------------------------
# Output helpers
# ---------------------------------------------------------------------------

def section(title: str) -> None:
    print(f"\n{BOLD}{CYAN}{'=' * 70}{RESET}")
    print(f"{BOLD}{CYAN}  {title}{RESET}")
    print(f"{BOLD}{CYAN}{'=' * 70}{RESET}")


def ok(msg: str) -> None:
    print(f"  {GREEN}[PASS]{RESET} {msg}")


def fail(msg: str) -> None:
    print(f"  {RED}[FAIL]{RESET} {msg}")


def info(msg: str) -> None:
    print(f"  {YELLOW}[INFO]{RESET} {msg}")


def abort(msg: str) -> None:
    print(f"\n  {RED}[ABORT]{RESET} {msg}\n")
    sys.exit(1)

# ---------------------------------------------------------------------------
# STEP 0 — Prerequisites
# ---------------------------------------------------------------------------

def step0_prerequisites() -> None:
    section("STEP 0 — PREREQUISITES")

    # Docker daemon reachable?
    try:
        subprocess.run(["docker", "ps"], capture_output=True, check=True, timeout=10)
        ok("Docker daemon is reachable.")
    except Exception as exc:
        abort(f"Docker daemon not reachable: {exc}")

    # Sandbox image present?
    result = subprocess.run(
        ["docker", "images", "-q", SANDBOX_IMAGE],
        capture_output=True, text=True, timeout=10
    )
    if result.stdout.strip():
        ok(f"Sandbox image '{SANDBOX_IMAGE}' found.")
    else:
        abort(
            f"Sandbox image '{SANDBOX_IMAGE}' not found.\n"
            f"  Build it with:  docker build -f Dockerfile.sandbox -t {SANDBOX_IMAGE} ."
        )

# ---------------------------------------------------------------------------
# STEP 1 — Load and validate environment
# ---------------------------------------------------------------------------

def step1_load_env() -> None:
    section("STEP 1 — ENVIRONMENT CONFIGURATION")

    # Load from .env if keys are not already in the environment
    if not (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")):
        env_path = _ROOT / "apps" / "backend" / ".env"
        if env_path.exists():
            from dotenv import load_dotenv
            load_dotenv(str(env_path))
            info(f"Loaded environment from {env_path}")

    # Force Gemini
    os.environ.setdefault("LLM_PROVIDER", "gemini")
    os.environ.setdefault("GEMINI_MODEL", "gemini-4-carbon")

    api_key = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
    if not api_key:
        abort("GEMINI_API_KEY (or GOOGLE_API_KEY) is not set in environment or apps/backend/.env.")

    ok(f"LLM_PROVIDER  = {os.environ['LLM_PROVIDER']}")
    ok(f"GEMINI_MODEL  = {os.environ['GEMINI_MODEL']}")
    ok("GEMINI_API_KEY is configured (value hidden).")

# ---------------------------------------------------------------------------
# STEP 2 — Verify Gemini authentication
# ---------------------------------------------------------------------------

def step2_verify_gemini():
    section("STEP 2 — GEMINI AUTHENTICATION")

    from agent.llm_providers import get_provider, GeminiProvider

    provider = get_provider()
    if not isinstance(provider, GeminiProvider):
        abort(f"Expected GeminiProvider, got {type(provider).__name__}. "
              "Check LLM_PROVIDER and API key.")

    ok(f"Active Provider : {type(provider).__name__}")
    ok(f"Selected Model  : {provider.model_name}")

    try:
        provider.verify_connectivity()
        ok("Gemini authentication and connectivity verified.")
    except Exception as exc:
        abort(f"Gemini connectivity check failed: {exc}")

    return provider

# ---------------------------------------------------------------------------
# STEP 3 — Provision sandbox + clone repository
# ---------------------------------------------------------------------------

def step3_provision_and_clone(repo_url: str):
    section("STEP 3 — PROVISION SANDBOX + CLONE REPOSITORY")

    from sandbox.manager import SandboxManager
    from sandbox.config import SandboxConfig
    from agent.sandbox_tools import SandboxTools

    WORKSPACE_ROOT.mkdir(parents=True, exist_ok=True)

    config = SandboxConfig(
        base_image=SANDBOX_IMAGE,
        workspace_root=str(WORKSPACE_ROOT),
        memory_limit="1024m",
        setup_commands=[],          # image already has git + python
    )
    manager = SandboxManager(default_config=config)
    sandbox_id = manager.create_sandbox()
    ok(f"Docker sandbox provisioned: {sandbox_id}")

    # Persist sandbox ID for recovery / manual inspection
    SANDBOX_ID_FILE.write_text(sandbox_id)

    tools = SandboxTools(sandbox_id)
    info(f"Cloning {repo_url} ...")

    t0 = time.monotonic()
    res = tools._exec_shell(
        f"git clone --depth 50 {repo_url} /workspace/repository && "
        "git config --global --add safe.directory /workspace/repository"
    )
    elapsed = round(time.monotonic() - t0, 1)

    if res.returncode != 0:
        manager.destroy_sandbox(sandbox_id)
        SANDBOX_ID_FILE.unlink(missing_ok=True)
        abort(f"git clone failed (exit {res.returncode}):\n{res.stderr}")

    ok(f"Repository cloned in {elapsed}s.")

    commit = tools._exec_shell("cd /workspace/repository && git rev-parse HEAD")
    original_commit = commit.stdout.strip()
    ok(f"Original Git commit: {original_commit}")

    return manager, sandbox_id, tools, original_commit

# ---------------------------------------------------------------------------
# STEP 4 — Pre-flight inspection (read-only)
# ---------------------------------------------------------------------------

def step4_preflight_inspect(tools) -> None:
    section("STEP 4 — PRE-FLIGHT REPOSITORY INSPECTION (read-only)")
    info("Do NOT install or modify anything at this step. The agent handles that.")

    print()
    r = tools._exec_shell(
        "find /workspace/repository -maxdepth 2 -type f | sort | head -60"
    )
    print("  [File listing — top 60 entries]\n" + r.stdout)

    r = tools._exec_shell(
        r"find /workspace/repository -maxdepth 4 \( "
        r"-name pyproject.toml -o -name requirements.txt -o -name Dockerfile "
        r"-o -name docker-compose.yml -o -name compose.yml -o -name .env.example \) | sort"
    )
    print("  [Key config files found]\n" + (r.stdout or "  (none found)"))

    r = tools._exec_shell("head -60 /workspace/repository/README.md 2>/dev/null || echo '(no README)'")
    print("  [README — first 60 lines]\n" + r.stdout)

# ---------------------------------------------------------------------------
# STEP 5 — Run the autonomous agent
# ---------------------------------------------------------------------------

def step5_run_agent(sandbox_id: str):
    section("STEP 5 — RUN AGENTCLOUD AUTONOMOUS AGENT")
    info("Agent will: analyze → discover → install → start → health check → repair (max 3x)")

    from agent.run_agent import RunAgent

    agent = RunAgent(sandbox_id)
    info(f"RunAgent initialized on sandbox: {sandbox_id}")

    t0 = time.monotonic()
    result = agent.run()
    elapsed = round(time.monotonic() - t0, 1)

    info(f"Agent finished in {elapsed}s  |  tool calls: {len(agent._tool_log)}")

    # Persist result for the report step
    payload = {
        "succeeded":        result.succeeded,
        "health_ok":        result.health_ok,
        "error_summary":    result.error_summary,
        "verification":     result.verification,
        "discovery":        result.discovery,
        "tool_calls_count": len(agent._tool_log),
        "build_steps": [
            {"cmd": s.command, "exit": s.exit_code, "succeeded": s.succeeded}
            for s in result.build_steps
        ],
        "start_step": (
            {"cmd": result.start_step.command, "exit": result.start_step.exit_code}
            if result.start_step else None
        ),
    }
    RESULT_FILE.write_text(json.dumps(payload, indent=2))

    print()
    print(f"  {'=' * 56}")
    print(f"  Health OK      : {result.health_ok}")
    print(f"  Verification   : {result.verification or 'N/A'}")
    print(f"  Error Summary  : {result.error_summary or '(none)'}")
    print()
    print("  Agent tool call log:")
    for t in agent._tool_log:
        status = f"{GREEN}OK{RESET}" if t.success else f"{RED}FAIL{RESET}"
        print(f"    [{status}] {t.tool_name:18s}  {t.result_summary}")
    print(f"  {'=' * 56}")

    return result, agent

# ---------------------------------------------------------------------------
# STEP 6 — Extract git diff → save agent_repair.diff
# ---------------------------------------------------------------------------

def step6_git_diff(tools, diff_file: str) -> str:
    section("STEP 6 — GIT DIFF + CHANGE REPORT")

    r = tools._exec_shell("cd /workspace/repository && git status --short")
    status_out = r.stdout.strip()
    print(f"\n  git status --short:\n  {status_out or '(clean — no modifications)'}\n")

    r = tools._exec_shell("cd /workspace/repository && git diff --stat")
    stat_out = r.stdout.strip()
    print(f"  git diff --stat:\n  {stat_out or '(no changes)'}\n")

    r = tools._exec_shell("cd /workspace/repository && git diff --check")
    check_out = r.stdout.strip()
    print(f"  git diff --check:\n  {check_out or '(clean)'}\n")

    r = tools._exec_shell("cd /workspace/repository && git diff")
    diff_content = r.stdout

    Path(diff_file).write_text(diff_content, encoding="utf-8")
    size = len(diff_content)
    ok(f"Saved git diff to: {diff_file}  ({size} bytes)")

    if diff_content.strip():
        ok("Agent made file modifications — diff is non-empty.")
    else:
        info("Agent made no file modifications.")

    return diff_content

# ---------------------------------------------------------------------------
# STEP 7 — Structured 14-point report + final verdict
# ---------------------------------------------------------------------------

def step7_report(original_commit: str, diff_content: str, diff_file: str) -> None:
    section("STEP 7 — FINAL DEPLOYMENT READINESS REPORT")

    res = json.loads(RESULT_FILE.read_text())
    files_modified = bool(diff_content.strip())

    plan      = (res.get("discovery") or {}).get("plan")
    start_cmd = (res.get("start_step") or {}).get("cmd") or (plan or {}).get("start_command")

    def _chk(condition: bool | None, na: bool = False) -> str:
        if na:
            return f"{YELLOW}N/A{RESET}"
        return f"{GREEN}PASS{RESET}" if condition else f"{RED}FAIL{RESET}"

    criteria = [
        ("Gemini provider selected",       _chk(os.getenv("LLM_PROVIDER") == "gemini")),
        ("Docker sandbox created",         _chk(True)),
        ("Repository cloned",             _chk(bool(original_commit))),
        ("Repository inspected (tools used)", _chk(res.get("tool_calls_count", 0) > 0)),
        ("Framework identified",          _chk((res.get("discovery") or {}).get("status") == "resolved")),
        ("Startup command discovered",    _chk(bool(start_cmd))),
        ("Dependencies installed",        _chk(bool(res.get("build_steps")))),
        ("Build / validation completed",  _chk(all(s["succeeded"] for s in res.get("build_steps", [])))),
        ("Application started",           _chk(res.get("start_step") is not None and
                                               (res.get("start_step") or {}).get("exit") != 127)),
        ("Health check passed",           _chk(res.get("health_ok"))),
        ("Failure diagnosis performed",   _chk(res.get("tool_calls_count", 0) > 0)),
        ("Files autonomously modified",   _chk(files_modified, na=not files_modified)),
        ("Post-repair verification",      _chk(files_modified and res.get("health_ok"),
                                               na=not files_modified)),
        ("Git diff generated",            _chk(Path(diff_file).exists())),
    ]

    if res.get("health_ok") and not files_modified:
        verdict = "READY FOR DEPLOYMENT"
        verdict_color = GREEN
    elif res.get("health_ok") and files_modified:
        verdict = "READY AFTER AUTONOMOUS REPAIR"
        verdict_color = GREEN
    elif not res.get("health_ok"):
        verdict = "NOT READY FOR DEPLOYMENT"
        verdict_color = RED
    else:
        verdict = "TEST INCONCLUSIVE"
        verdict_color = YELLOW

    print()
    print(f"  {'#':<3} {'Criterion':<42} {'Result'}")
    print(f"  {'-'*3} {'-'*42} {'-'*10}")
    for i, (label, status) in enumerate(criteria, 1):
        print(f"  {i:<3} {label:<42} {status}")

    print()
    print(f"  {'─' * 58}")
    print(f"  Original Commit   : {original_commit}")
    print(f"  Start Command     : {start_cmd or 'N/A'}")
    print(f"  Verification      : {res.get('verification') or 'N/A'}")
    print(f"  Error Summary     : {res.get('error_summary') or '(none)'}")
    print(f"  Tool Calls Made   : {res.get('tool_calls_count', 0)}")
    print(f"  Files Modified    : {'Yes' if files_modified else 'No'}")
    print(f"  Diff File         : {diff_file}")
    print(f"  {'─' * 58}")
    print()
    print(f"  {BOLD}{verdict_color}*** FINAL VERDICT: {verdict} ***{RESET}")
    print()

# ---------------------------------------------------------------------------
# STEP 8 — Cleanup
# ---------------------------------------------------------------------------

def step8_cleanup(manager, sandbox_id: str, skip: bool) -> None:
    section("STEP 8 — CLEANUP")

    if skip:
        info(f"--skip-cleanup: sandbox '{sandbox_id}' is still running.")
        info(f"  Inspect: docker exec -it $(docker ps -qf name={sandbox_id}) /bin/bash")
        info("  When done, destroy it with:")
        info(f"    ./agent/bin/python -c \"import sys; sys.path.insert(0,'services/docker-tester/src'); from sandbox.manager import SandboxManager; SandboxManager().destroy_sandbox('{sandbox_id}')\"")
        return

    try:
        manager.destroy_sandbox(sandbox_id)
        ok(f"Sandbox container '{sandbox_id}' destroyed.")
    except Exception as exc:
        fail(f"Could not destroy sandbox: {exc}")

    for p in (SANDBOX_ID_FILE, RESULT_FILE):
        p.unlink(missing_ok=True)
    ok("Temp files removed.")

# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

def main() -> int:
    args = _parse_args()

    if args.verbose:
        logging.basicConfig(
            level=logging.INFO,
            format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
            datefmt="%H:%M:%S",
        )
    else:
        logging.basicConfig(level=logging.WARNING, format="%(levelname)s: %(message)s")

    print(f"\n{BOLD}{'=' * 70}{RESET}")
    print(f"{BOLD}  AgentCloud E2E Deployment Test{RESET}")
    print(f"{BOLD}  Target : {args.repo_url}{RESET}")
    print(f"{BOLD}{'=' * 70}{RESET}")

    manager    = None
    sandbox_id = None

    try:
        step0_prerequisites()
        step1_load_env()
        step2_verify_gemini()

        manager, sandbox_id, tools, original_commit = step3_provision_and_clone(args.repo_url)
        step4_preflight_inspect(tools)
        result, agent = step5_run_agent(sandbox_id)
        diff_content = step6_git_diff(tools, args.diff_file)
        step7_report(original_commit, diff_content, args.diff_file)

        return 0 if result.health_ok else 1

    except SystemExit:
        raise
    except Exception as exc:
        print(f"\n  {RED}[ERROR]{RESET} Unexpected failure: {exc}")
        import traceback
        traceback.print_exc()
        return 2

    finally:
        if manager and sandbox_id:
            step8_cleanup(manager, sandbox_id, args.skip_cleanup)


if __name__ == "__main__":
    sys.exit(main())

