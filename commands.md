# AgentCloud E2E Deployment Test — `tiangolo/full-stack-fastapi-template`

Run every command block **in order** from the project root:

```
/home/mldom/Documents/AgentCloud
```

---

## Step 0 — Verify Prerequisites

```bash
# Docker daemon is running
docker ps

# Sandbox image is present
docker images agentcloud-analyzer-sandbox

# Python venv works
./agent/bin/python --version
```

---

## Step 1 — Configure Environment

```bash
export LLM_PROVIDER="gemini"
export GEMINI_MODEL="gemini-4-carbon"
export GEMINI_API_KEY=$(grep -E '^GEMINI_API_KEY=' apps/backend/.env | cut -d '=' -f2-)
export PYTHONPATH="services/repo-scanner:services/docker-tester/src:$PYTHONPATH"
```

Verify:

```bash
echo "LLM_PROVIDER : $LLM_PROVIDER"
echo "GEMINI_MODEL : $GEMINI_MODEL"
echo "GEMINI_API_KEY set: $([ -n "$GEMINI_API_KEY" ] && echo YES || echo NO)"
```

---

## Step 2 — Verify Gemini Authentication

```bash
./agent/bin/python -c '
import os, sys
from agent.llm_providers import get_provider, GeminiProvider
provider = get_provider()
if not isinstance(provider, GeminiProvider):
    print(f"FAIL: Got {type(provider).__name__}, not GeminiProvider")
    sys.exit(1)
print(f"PASS: Provider = {type(provider).__name__}")
print(f"PASS: Model    = {provider.model_name}")
provider.verify_connectivity()
print("PASS: Gemini authentication verified.")
'
```

> Expected: three PASS lines with no errors.

---

## Step 3 — Provision Sandbox and Clone Repository

```bash
./agent/bin/python -c '
from pathlib import Path
from sandbox.manager import SandboxManager
from sandbox.config import SandboxConfig
from agent.sandbox_tools import SandboxTools

workspace_root = Path.home() / "agentcloud_sandboxes"
workspace_root.mkdir(parents=True, exist_ok=True)

config = SandboxConfig(
    base_image="agentcloud-analyzer-sandbox",
    workspace_root=str(workspace_root),
    memory_limit="1024m",
    setup_commands=[],
)

manager = SandboxManager(default_config=config)
sandbox_id = manager.create_sandbox()

with open(".active_sandbox_id", "w") as f:
    f.write(sandbox_id)

print(f"PASS: Sandbox created: {sandbox_id}")

tools = SandboxTools(sandbox_id)
print("Cloning tiangolo/full-stack-fastapi-template ...")

res = tools._exec_shell(
    "git clone --depth 50 https://github.com/tiangolo/full-stack-fastapi-template /workspace/repository && "
    "git config --global --add safe.directory /workspace/repository"
)

if res.returncode != 0:
    print("FAIL: Clone failed:", res.stderr)
    import sys; sys.exit(1)

commit = tools._exec_shell("cd /workspace/repository && git rev-parse HEAD")
print("PASS: Repository cloned.")
print("Original commit:", commit.stdout.strip())
'
```

---

## Step 4 — Pre-Flight Repository Inspection (Host Side)

```bash
./agent/bin/python -c '
from agent.sandbox_tools import SandboxTools

with open(".active_sandbox_id") as f:
    sandbox_id = f.read().strip()

tools = SandboxTools(sandbox_id)

print("=== TOP-LEVEL FILE LISTING ===")
r = tools._exec_shell("find /workspace/repository -maxdepth 2 -type f | sort | head -60")
print(r.stdout)

print("=== LOOKING FOR KEY CONFIG FILES ===")
r = tools._exec_shell(
    "find /workspace/repository -maxdepth 4 "
    r"\( -name pyproject.toml -o -name requirements.txt -o -name Dockerfile "
    r"-o -name docker-compose.yml -o -name compose.yml -o -name .env.example \) | sort"
)
print(r.stdout)

print("=== README FIRST 60 LINES ===")
r = tools._exec_shell("head -60 /workspace/repository/README.md")
print(r.stdout)
'
```

> This tells you the repo structure before the agent runs. Do **not** install or repair anything here.

---

## Step 5 — Run the AgentCloud Autonomous Agent

> This runs the full agent loop:
> static analysis → detect / discover commands via Gemini → install dependencies → start application → health check → repair on failure (max 3 attempts) → record trace.

```bash
./agent/bin/python -c '
import os, sys, json, logging
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")

from agent.run_agent import RunAgent

with open(".active_sandbox_id") as f:
    sandbox_id = f.read().strip()

print(f"Running RunAgent on sandbox: {sandbox_id}")
agent = RunAgent(sandbox_id)
result = agent.run()

with open(".agent_run_result.json", "w") as f:
    json.dump({
        "succeeded":        result.succeeded,
        "health_ok":        result.health_ok,
        "error_summary":    result.error_summary,
        "verification":     result.verification,
        "discovery":        result.discovery,
        "tool_calls_count": len(agent._tool_log),
        "build_steps":      [{"cmd": s.command, "exit": s.exit_code} for s in result.build_steps],
        "start_step":       {"cmd": result.start_step.command, "exit": result.start_step.exit_code}
                            if result.start_step else None,
    }, f, indent=2)

print()
print("=" * 60)
print(f"Health OK:       {result.health_ok}")
print(f"Verification:    {result.verification or \"N/A\"}")
print(f"Error Summary:   {result.error_summary or \"(none)\"}")
print(f"Tool Calls Made: {len(agent._tool_log)}")
print()
print("Agent tool call log:")
for t in agent._tool_log:
    status = "OK" if t.success else "FAIL"
    print(f"  [{status}] {t.tool_name}: {t.result_summary}")
print("=" * 60)
'
```

---

## Step 6 — Inspect Agent-Generated Changes (Git Diff)

```bash
./agent/bin/python -c '
from agent.sandbox_tools import SandboxTools

with open(".active_sandbox_id") as f:
    sandbox_id = f.read().strip()

tools = SandboxTools(sandbox_id)

print("=== git status --short ===")
r = tools._exec_shell("cd /workspace/repository && git status --short")
print(r.stdout or "(clean)")

print("\n=== git diff --stat ===")
r = tools._exec_shell("cd /workspace/repository && git diff --stat")
print(r.stdout or "(no changes)")

print("\n=== git diff --check ===")
r = tools._exec_shell("cd /workspace/repository && git diff --check")
print(r.stdout or "(no whitespace issues)")

print("\n=== Saving full diff to agent_repair.diff ===")
r = tools._exec_shell("cd /workspace/repository && git diff")
with open("agent_repair.diff", "w") as f:
    f.write(r.stdout)
print(f"Saved agent_repair.diff ({len(r.stdout)} bytes)")
'
```

---

## Step 7 — Print Final Structured Report

```bash
./agent/bin/python -c '
import os, json
from agent.sandbox_tools import SandboxTools

with open(".active_sandbox_id") as f:
    sandbox_id = f.read().strip()

with open(".agent_run_result.json") as f:
    res = json.load(f)

tools = SandboxTools(sandbox_id)
commit = tools._exec_shell("cd /workspace/repository && git rev-parse HEAD").stdout.strip()
diff   = open("agent_repair.diff").read()
files_modified = bool(diff.strip())

plan      = (res.get("discovery") or {}).get("plan")
start_cmd = (res.get("start_step") or {}).get("cmd") or (plan or {}).get("start_command")

c = {
    1:  ("Gemini provider selected",         "PASS" if os.getenv("LLM_PROVIDER") == "gemini"                          else "FAIL"),
    2:  ("Docker sandbox created",           "PASS" if sandbox_id                                                      else "FAIL"),
    3:  ("Repository cloned",               "PASS" if commit                                                           else "FAIL"),
    4:  ("Repository inspected",            "PASS" if res.get("tool_calls_count", 0) > 0                              else "FAIL"),
    5:  ("Framework identified",            "PASS" if (res.get("discovery") or {}).get("status") == "resolved"        else "FAIL"),
    6:  ("Startup command discovered",      "PASS" if start_cmd                                                        else "FAIL"),
    7:  ("Dependencies installed",          "PASS" if res.get("build_steps")                                          else "FAIL"),
    8:  ("Build/validation completed",      "PASS" if all(s["exit"] == 0 for s in res.get("build_steps", []))         else "FAIL"),
    9:  ("Application started",             "PASS" if res.get("start_step") and res["start_step"]["exit"] != 127      else "FAIL"),
    10: ("Health check passed",             "PASS" if res.get("health_ok")                                            else "FAIL"),
    11: ("Failure diagnosis performed",     "PASS" if res.get("tool_calls_count", 0) > 0                              else "N/A"),
    12: ("Files autonomously modified",     "PASS" if files_modified                                                   else "N/A"),
    13: ("Post-repair verification",        "PASS" if (files_modified and res.get("health_ok")) else ("FAIL" if files_modified else "N/A")),
    14: ("Git diff generated",              "PASS" if os.path.exists("agent_repair.diff")                             else "FAIL"),
}

if res.get("health_ok") and not files_modified:
    verdict = "READY FOR DEPLOYMENT"
elif res.get("health_ok") and files_modified:
    verdict = "READY AFTER AUTONOMOUS REPAIR"
elif not res.get("health_ok"):
    verdict = "NOT READY FOR DEPLOYMENT"
else:
    verdict = "TEST INCONCLUSIVE"

print("\n" + "=" * 65)
print("### AgentCloud Test Results — tiangolo/full-stack-fastapi-template")
print("=" * 65)
for num, (label, status) in c.items():
    print(f"  {num:>2}. {label:<38} {status}")
print()
print(f"  Original Git Commit : {commit}")
print(f"  Start Command       : {start_cmd or \"N/A\"}")
print(f"  Verification Method : {res.get(\"verification\") or \"N/A\"}")
print(f"  Tool Calls Made     : {res.get(\"tool_calls_count\", 0)}")
print(f"  Files Modified      : {\"Yes\" if files_modified else \"No\"}")
print(f"  Diff File           : agent_repair.diff")
print()
print(f"  *** FINAL VERDICT: {verdict} ***")
print("=" * 65 + "\n")
'
```

---

## Step 8 — (Optional) Manual Sandbox Inspection

If you want to shell directly into the container:

```bash
# Find the container name
docker ps

# Shell in
docker exec -it <CONTAINER_ID_OR_NAME> /bin/bash

# Inside the container:
cd /workspace/repository
git status --short
git diff
ls -la
cat README.md
exit
```

---

## Step 9 — Cleanup

```bash
./agent/bin/python -c '
import os
from sandbox.manager import SandboxManager

with open(".active_sandbox_id") as f:
    sandbox_id = f.read().strip()

SandboxManager().destroy_sandbox(sandbox_id)
print(f"Destroyed sandbox: {sandbox_id}")

for f in (".active_sandbox_id", ".agent_run_result.json"):
    if os.path.exists(f): os.remove(f)
print("Temp files cleaned up.")
'
```

---

## Quick Checklist

| # | What to check | Pass condition |
| --- | --- | --- |
| 1 | `LLM_PROVIDER=gemini` is set | `echo $LLM_PROVIDER` → `gemini` |
| 2 | Sandbox container provisioned | `.active_sandbox_id` file created |
| 3 | Repository cloned at `/workspace/repository` | Commit hash printed |
| 4 | Gemini called AgentCloud tools (not just text) | Tool call log shows `list_files`, `read_file`, etc. |
| 5 | `submit_run_plan` was called with `workload_type=web` | Discovery status = `resolved` |
| 6 | `pip install` or similar ran | Build steps logged |
| 7 | Application process started | Start step exit code is not 127 |
| 8 | Health check actually probed the port | `verification` field is not empty |
| 9 | `agent_repair.diff` saved | File exists on disk |
| 10 | Final verdict printed | One of the four verdicts shown |
