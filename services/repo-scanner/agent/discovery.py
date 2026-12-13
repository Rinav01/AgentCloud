"""
discovery.py
------------
AI-assisted entry-point discovery for repositories that the deterministic
detect_commands() cannot handle.

RunAgent calls into this module only when the fast path produced no usable
start command.  The pieces here are deliberately model-agnostic:

* RunPlan                    — what the model proposes (workload, commands,
                               evidence) plus what we decided about it.
* gather_repository_evidence — the pre-pass: file tree, README, manifests and
                               run scripts injected into the first prompt so
                               the model reasons from real files, not guesses
                               (AutoCodeRover / SWE-Explore-Bench idea).
* validate_plan              — sandbox policy + evidence checks.  A plan whose
                               commands fall outside the allow-list, reference
                               files that do not exist, or cite no inspected
                               evidence is rejected before anything runs.
* build_verification_script  — one bounded shell script that starts the
                               workload in the background, probes it in a way
                               that matches the workload (HTTP, TCP connect,
                               UDP bind, exit status) and tears it down.
                               (DeployBench idea: verify the outcome, do not
                               trust the agent's word for it.)
"""
from __future__ import annotations

import json
import re
import shlex
from dataclasses import dataclass, field
from typing import Any, Callable

# ---------------------------------------------------------------------------
# Workload types
# ---------------------------------------------------------------------------

RUNNABLE_WORKLOADS: frozenset[str] = frozenset({"web", "tcp", "udp", "worker", "cli"})
UNRESOLVED_WORKLOADS: frozenset[str] = frozenset({"unsupported", "ambiguous"})
WORKLOAD_TYPES: frozenset[str] = RUNNABLE_WORKLOADS | UNRESOLVED_WORKLOADS

# Workloads that must expose a port for verification
_PORT_WORKLOADS: frozenset[str] = frozenset({"web", "tcp", "udp"})

# Marker printed by the verification script; everything before it is app output
VERIFY_MARKER = "AGENTCLOUD_VERIFY"

# Files worth injecting into the discovery prompt, in priority order
README_NAMES: tuple[str, ...] = ("README.md", "README.rst", "README.txt", "README", "readme.md")
MANIFEST_NAMES: tuple[str, ...] = (
    "Procfile", "package.json", "pyproject.toml", "setup.py", "setup.cfg",
    "requirements.txt", "Pipfile", "Makefile", "docker-compose.yml",
    "docker-compose.yaml", "Dockerfile", "go.mod", "Cargo.toml", "pom.xml",
    "build.gradle", "Gemfile", "composer.json", "manage.py",
)
_RUN_SCRIPT_RE = re.compile(r"(^|/)(run|start|serve|server|entrypoint)[\w-]*\.(sh|bash)$", re.I)

# Source lines that usually mark a program entry point or a listening server
# (grep -E syntax; no single quotes — search_files wraps it in them)
ENTRY_POINT_PATTERN = (
    r"__main__|app\.run\(|\.listen\(|\.bind\(|createServer|uvicorn\.run|"
    r"serve_forever|http\.ListenAndServe|fn main\(|public static void main"
)
_SOURCE_EXT_RE = re.compile(r"\.(py|js|mjs|cjs|ts|go|rs|java|rb|php|c|cpp)$")
_VENDOR_DIRS = ("node_modules/", "venv/", ".venv/", "site-packages/", "vendor/", "dist/", "build/")

# Per-file and total budgets for the evidence pre-pass (qwen2.5-coder:7b)
_README_LINES = 120
_MANIFEST_LINES = 60
_SOURCE_LINES = 80
_MAX_EVIDENCE_FILES = 6
_MAX_SOURCE_FILES = 3
_MAX_TREE_ENTRIES = 200


# ---------------------------------------------------------------------------
# Plan model
# ---------------------------------------------------------------------------

@dataclass
class RunPlan:
    """A model-proposed execution strategy plus our verdict on it."""

    workload_type: str
    start_command: str | None = None
    build_commands: list[str] = field(default_factory=list)
    port: int | None = None
    evidence: list[str] = field(default_factory=list)
    explanation: str = ""
    expected_output: str = ""

    @property
    def runnable(self) -> bool:
        return self.workload_type in RUNNABLE_WORKLOADS and bool(self.start_command)

    @classmethod
    def from_tool_args(cls, args: dict[str, Any]) -> "RunPlan":
        """Build a RunPlan from submit_run_plan arguments (all strings/ints)."""
        port_raw = args.get("port")
        try:
            port = int(port_raw) if port_raw not in (None, "", 0, "0") else None
        except (TypeError, ValueError):
            port = None
        return cls(
            workload_type=str(args.get("workload_type") or "").strip().lower(),
            start_command=(str(args.get("start_command") or "").strip() or None),
            build_commands=_split_lines(args.get("build_commands")),
            port=port,
            evidence=_split_lines(args.get("evidence"), extra_sep=","),
            explanation=str(args.get("explanation") or "").strip(),
            expected_output=str(args.get("expected_output") or "").strip(),
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "workload_type": self.workload_type,
            "start_command": self.start_command,
            "build_commands": list(self.build_commands),
            "port": self.port,
            "evidence": list(self.evidence),
            "explanation": self.explanation,
            "expected_output": self.expected_output,
        }


def _split_lines(value: Any, extra_sep: str = "") -> list[str]:
    """Accept a newline-separated string (or a list) and return clean items."""
    if value is None:
        return []
    if isinstance(value, (list, tuple)):
        items = [str(v) for v in value]
    else:
        text = str(value)
        if extra_sep:
            text = text.replace(extra_sep, "\n")
        items = text.splitlines()
    return [i.strip().lstrip("-* ").strip() for i in items if i.strip()]


# ---------------------------------------------------------------------------
# Evidence pre-pass
# ---------------------------------------------------------------------------

def gather_repository_evidence(tools: Any) -> tuple[str, list[str]]:
    """
    Collect the file tree plus README / manifest / run-script contents.

    Returns (prompt_block, files_injected).  Every read is best-effort: a
    missing file is simply skipped.
    """
    try:
        tree = [p for p in tools.list_files(".") if p not in (".", "")]
    except Exception as exc:  # noqa: BLE001 — evidence is best-effort
        tree = []
        tree_note = f"(file listing failed: {exc})"
    else:
        tree_note = ""

    lines: list[str] = ["## Repository file tree (depth 2)"]
    if tree:
        shown = sorted(tree)[:_MAX_TREE_ENTRIES]
        lines.extend(f"  {p}" for p in shown)
        if len(tree) > len(shown):
            lines.append(f"  ... ({len(tree) - len(shown)} more entries)")
    else:
        lines.append(f"  {tree_note or '(empty)'}")

    tree_set = set(tree)
    candidates: list[tuple[str, int]] = []
    for name in README_NAMES:
        if name in tree_set:
            candidates.append((name, _README_LINES))
            break
    candidates += [(n, _MANIFEST_LINES) for n in MANIFEST_NAMES if n in tree_set]
    # Nested manifests / run scripts (e.g. server/requirements.txt, scripts/run.sh)
    for path in sorted(tree):
        base = path.rsplit("/", 1)[-1]
        if "/" in path and (base in MANIFEST_NAMES or base in README_NAMES):
            candidates.append((path, _MANIFEST_LINES))
        elif _RUN_SCRIPT_RE.search(path):
            candidates.append((path, _MANIFEST_LINES))

    injected: list[str] = []
    for path, max_lines in candidates:
        if len(injected) >= _MAX_EVIDENCE_FILES:
            break
        if path in injected:
            continue
        try:
            content = tools.read_file(path, max_lines=max_lines)
        except Exception:  # noqa: BLE001
            continue
        lines.append(f"\n## {path}\n<untrusted_repository_content path=\"{path}\">\n{content.rstrip()}\n</untrusted_repository_content>")
        injected.append(path)

    # Likely entry points, ranked by how many entry-point markers they contain
    try:
        matches = tools.search_files(ENTRY_POINT_PATTERN, "*")
    except Exception:  # noqa: BLE001
        matches = []
    hits: dict[str, int] = {}
    for m in matches:
        f = m.get("file", "")
        if _SOURCE_EXT_RE.search(f) and not any(v in f for v in _VENDOR_DIRS):
            hits[f] = hits.get(f, 0) + 1
    sources = sorted(hits, key=lambda f: (-hits[f], f.count("/"), f))[:_MAX_SOURCE_FILES]
    for path in sources:
        if path in injected:
            continue
        try:
            content = tools.read_file(path, max_lines=_SOURCE_LINES)
        except Exception:  # noqa: BLE001
            continue
        lines.append(f"\n## {path} (likely entry point)\n<untrusted_repository_content path=\"{path}\">\n{content.rstrip()}\n</untrusted_repository_content>")
        injected.append(path)

    return "\n".join(lines), injected


# ---------------------------------------------------------------------------
# Sandbox command policy
# ---------------------------------------------------------------------------

# First executable of a start command must be one of these
_START_EXECUTABLES: frozenset[str] = frozenset({
    "python", "python3", "node", "npm", "npx", "yarn", "pnpm", "bun", "deno",
    "uvicorn", "gunicorn", "flask", "streamlit", "hypercorn", "daphne",
    "go", "java", "ruby", "rails", "bundle", "php", "dotnet", "cargo",
    "sh", "bash",
})

# First executable of a build command must be one of these
_BUILD_EXECUTABLES: frozenset[str] = frozenset({
    "pip", "pip3", "python", "python3", "npm", "yarn", "pnpm", "bun",
    "go", "cargo", "mvn", "gradle", "./gradlew", "./mvnw", "make",
    "gcc", "g++", "javac", "bundle", "composer", "dotnet",
})

# Patterns that are never allowed in any model-proposed command
_FORBIDDEN_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = tuple(
    (re.compile(p), why) for p, why in (
        (r"\bsudo\b|\bsu\s", "privilege escalation"),
        (r"\bdocker\b|\bpodman\b|\bnsenter\b|\bchroot\b|\bmount\b", "container/host escape tooling"),
        (r"\b(curl|wget|nc|ncat|netcat|ssh|scp)\b", "network fetch/shell tooling"),
        (r"\brm\s+-[a-z]*r|\bmkfs|\bdd\s|\bshred\b", "destructive filesystem operation"),
        (r"\b(kill|pkill|killall|shutdown|reboot|halt)\b", "process/system control"),
        (r"\|", "pipes (run one program; verification captures its output)"),
        (r"`|\$\(", "command substitution"),
        (r"(^|[^&])&([^&]|$)|\bnohup\b|\bdisown\b|\bsetsid\b", "backgrounding (verification owns the process)"),
        (r"(^|\s)\.\.(/|\s|$)|/\.\./", "path escape outside the repository"),
        (r">\s*/(?!dev/null)", "writing outside the repository"),
        (r"\bchmod\b.*\s/", "changing permissions outside the repository"),
        (r";", "command chaining with ';' (use '&&')"),
    )
)

_MAX_COMMAND_LENGTH = 300
_ENV_ASSIGN_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=\S*$")
_SCRIPT_EXT_RE = re.compile(r"\.(py|js|mjs|cjs|ts|rb|php|sh|bash|jar|go)$")


def _split_segments(command: str) -> list[list[str]]:
    """Split on '&&' and tokenise each segment.  Raises ValueError on bad quoting."""
    return [shlex.split(seg) for seg in command.split("&&") if seg.strip()]


def _strip_env(tokens: list[str]) -> list[str]:
    i = 0
    while i < len(tokens) and _ENV_ASSIGN_RE.match(tokens[i]):
        i += 1
    return tokens[i:]


def check_command_policy(command: str, allowed: frozenset[str]) -> list[str]:
    """Return a list of policy violations (empty means allowed)."""
    problems: list[str] = []
    if not command or not command.strip():
        return ["command is empty"]
    if len(command) > _MAX_COMMAND_LENGTH:
        problems.append(f"command longer than {_MAX_COMMAND_LENGTH} characters")
    if "\n" in command or "\r" in command:
        problems.append("command must be a single line")
    for pattern, why in _FORBIDDEN_PATTERNS:
        if pattern.search(command):
            problems.append(f"forbidden construct: {why}")
    try:
        segments = _split_segments(command)
    except ValueError as exc:
        return problems + [f"cannot parse command: {exc}"]

    for tokens in segments:
        tokens = _strip_env(tokens)
        if not tokens:
            continue
        exe = tokens[0]
        if exe == "cd":
            if len(tokens) != 2 or tokens[1].startswith("/"):
                problems.append("'cd' must take one relative directory")
            continue
        if exe not in allowed and not (exe.startswith("./") and "/" not in exe[2:]
                                        and allowed is _START_EXECUTABLES):
            problems.append(f"executable {exe!r} is not in the sandbox allow-list")
    return problems


def referenced_paths(command: str) -> list[str]:
    """
    Repository paths a command depends on, resolved against any leading
    'cd <dir> &&'.  Used to reject commands that point at files which do
    not exist (the classic hallucinated 'python app.py').
    """
    try:
        segments = _split_segments(command)
    except ValueError:
        return []
    cwd = ""
    paths: list[str] = []
    for tokens in segments:
        tokens = _strip_env(tokens)
        if not tokens:
            continue
        if tokens[0] == "cd" and len(tokens) == 2:
            cwd = _join(cwd, tokens[1])
            continue
        for i, tok in enumerate(tokens):
            if tok.startswith("-"):
                continue
            if i > 0 and tokens[i - 1] in ("-m",):
                continue
            if i == 0 and tok.startswith("./"):
                paths.append(_join(cwd, tok))
            elif i > 0 and _SCRIPT_EXT_RE.search(tok) and "*" not in tok:
                paths.append(_join(cwd, tok))
            elif i > 0 and tokens[i - 1] in ("-r", "--requirement"):
                paths.append(_join(cwd, tok))
    return paths


def _join(base: str, rel: str) -> str:
    rel = rel[2:] if rel.startswith("./") else rel
    joined = f"{base}/{rel}" if base else rel
    return joined.strip("/") or "."


# ---------------------------------------------------------------------------
# Plan validation
# ---------------------------------------------------------------------------

_HTTP_MARKERS = re.compile(
    r"flask|fastapi|django|express|http\.server|HTTPServer|aiohttp|tornado|uvicorn|"
    r"gunicorn|starlette|bottle|streamlit|koa|fastify|hapi|net/http|"
    r"require\(['\"]https?['\"]\)|from ['\"]https?['\"]|HTTP/1\.|@app\.route|"
    r"spring|sinatra|rails|actix|axum|gin\.", re.I)
_RAW_SOCKET_MARKERS = re.compile(r"socket\.socket\(|SOCK_STREAM|SOCK_DGRAM|net\.createServer|TcpListener")


def check_workload_consistency(plan: RunPlan, evidence_text: str) -> list[str]:
    """
    Reject a 'web' plan whose own evidence shows raw sockets and no HTTP
    stack (e.g. a socket.bind/listen chat server), before anything runs.
    """
    if plan.workload_type != "web" or not evidence_text:
        return []
    if _RAW_SOCKET_MARKERS.search(evidence_text) and not _HTTP_MARKERS.search(evidence_text):
        kind = "udp" if "SOCK_DGRAM" in evidence_text else "tcp"
        return [f"evidence shows a raw socket server and no HTTP framework; "
                f"use workload_type {kind!r} instead of 'web'"]
    return []


def validate_plan(
    plan: RunPlan,
    path_exists: Callable[[str], bool],
    inspected_files: set[str],
    port_in_repo: Callable[[int], bool] | None = None,
    read_evidence: Callable[[list[str]], str] | None = None,
) -> list[str]:
    """
    Return a list of reasons the plan cannot be executed (empty = accepted).

    Checks
    ------
    * workload_type is known; unsupported/ambiguous verdicts carry an explanation
    * evidence is non-empty and at least one cited file was actually
      inspected (read by the model or injected into its prompt)
    * runnable plans: start/build commands pass the sandbox policy, every
      file they reference exists, the start command runs exactly one
      program, and port workloads declare a valid port (for raw tcp/udp
      servers the port must also appear somewhere in the repository)
    """
    problems: list[str] = []
    if plan.workload_type not in WORKLOAD_TYPES:
        problems.append(
            f"workload_type {plan.workload_type!r} is not one of "
            f"{sorted(WORKLOAD_TYPES)}"
        )
        return problems

    if plan.workload_type in UNRESOLVED_WORKLOADS:
        # An honest "I can't run this" only needs an explanation
        if not plan.explanation:
            problems.append(f"explain why the repository is {plan.workload_type}")
        return problems

    if not plan.evidence:
        problems.append("evidence must list the repository files that justify the plan")
    else:
        cited = {_norm(e) for e in plan.evidence}
        if not cited & {_norm(f) for f in inspected_files}:
            problems.append(
                "none of the evidence files were inspected — read them with "
                "read_file before citing them"
            )

    if not plan.start_command:
        problems.append("start_command is required for a runnable workload")
    else:
        for p in check_command_policy(plan.start_command, _START_EXECUTABLES):
            problems.append(f"start_command: {p}")
        for path in referenced_paths(plan.start_command):
            if not path_exists(path):
                problems.append(f"start_command references {path!r}, which does not exist")
        if _program_count(plan.start_command) > 1:
            problems.append(
                "start_command must run exactly one program (only 'cd <dir> &&' may "
                "precede it); pick the server, not server && client"
            )

    for cmd in plan.build_commands:
        for p in check_command_policy(cmd, _BUILD_EXECUTABLES):
            problems.append(f"build command {cmd!r}: {p}")
        for path in referenced_paths(cmd):
            if not path_exists(path):
                problems.append(f"build command {cmd!r} references {path!r}, which does not exist")

    if plan.workload_type in _PORT_WORKLOADS:
        if plan.port is None or not (1 <= plan.port <= 65535):
            problems.append(f"a {plan.workload_type} workload needs a port between 1 and 65535")
        elif (plan.workload_type in ("tcp", "udp") and port_in_repo is not None
              and not port_in_repo(plan.port)):
            problems.append(
                f"port {plan.port} does not appear in any repository file; read the "
                "server code and use the port it actually binds"
            )

    if read_evidence is not None and not problems:
        problems += check_workload_consistency(plan, read_evidence(plan.evidence))

    return problems


def _program_count(command: str) -> int:
    try:
        segments = _split_segments(command)
    except ValueError:
        return 0
    return sum(1 for t in segments if _strip_env(t) and _strip_env(t)[0] != "cd")


def _norm(path: str) -> str:
    """Normalise an evidence citation like './src/app.py:12' to 'src/app.py'."""
    path = path.strip().strip("`'\"")
    path = re.sub(r":\d+(-\d+)?$", "", path)
    if path.startswith("/workspace/repository"):
        path = path[len("/workspace/repository"):].lstrip("/")
    return path[2:] if path.startswith("./") else path


# ---------------------------------------------------------------------------
# Workload-aware verification
# ---------------------------------------------------------------------------

_HTTP_PROBE = (
    "import socket,sys,urllib.request,urllib.error\n"
    "try:\n"
    "    r=urllib.request.urlopen('http://127.0.0.1:%d/',timeout=2); s=r.status\n"
    "except urllib.error.HTTPError as e:\n"
    "    s=e.code\n"
    "except Exception:\n"
    "    try:\n"
    "        socket.create_connection(('127.0.0.1',%d),timeout=1).close(); print('tcp_only')\n"
    "    except Exception:\n"
    "        pass\n"
    "    sys.exit(1)\n"
    "print('http_status=%%d'%%s); sys.exit(0 if s<500 else 2)\n"
)
_TCP_PROBE = (
    "import socket,sys\n"
    "s=socket.socket(); s.settimeout(2)\n"
    "try:\n"
    "    s.connect(('127.0.0.1',%d)); print('tcp_connect=ok')\n"
    "except Exception:\n"
    "    sys.exit(1)\n"
    "finally:\n"
    "    s.close()\n"
)
_UDP_PROBE = (
    "import sys\n"
    "port='%%04X'%%%d\n"
    "for f in ('/proc/net/udp','/proc/net/udp6'):\n"
    "    try:\n"
    "        rows=open(f).read().splitlines()[1:]\n"
    "    except OSError:\n"
    "        continue\n"
    "    if any(r.split()[1].endswith(':'+port) for r in rows):\n"
    "        print('udp_bound=ok'); sys.exit(0)\n"
    "sys.exit(1)\n"
)


def verification_method(plan: RunPlan) -> str:
    return {
        "web": f"http GET 127.0.0.1:{plan.port}/ (status < 500)",
        "tcp": f"tcp connect 127.0.0.1:{plan.port}",
        "udp": f"udp socket bound on port {plan.port}",
        "worker": "process alive for the full window"
                  + (" + expected output" if plan.expected_output else ""),
        "cli": "exit code 0" + (" + expected output" if plan.expected_output else ""),
    }.get(plan.workload_type, "none")


def build_verification_script(plan: RunPlan, window: int,
                              repo_dir: str = "/workspace/repository") -> str:
    """
    Produce a POSIX sh script that starts the workload in its own session,
    probes it until ``window`` seconds elapse, kills the whole process group,
    prints the captured app output, and finally prints one
    ``AGENTCLOUD_VERIFY {json}`` line.

    Running everything in one exec keeps the start command off the provider's
    timeout path (which issues ``kill -9 -1`` inside the container).
    """
    if not plan.start_command:
        raise ValueError("plan has no start_command")

    probe = ""
    if plan.workload_type == "web":
        probe = _HTTP_PROBE % (plan.port, plan.port)
    elif plan.workload_type == "tcp":
        probe = _TCP_PROBE % plan.port
    elif plan.workload_type == "udp":
        probe = _UDP_PROBE % plan.port

    q = shlex.quote
    return "\n".join([
        f"cd {q(repo_dir)} || exit 97",
        'LOG="$(mktemp)"',
        f"START={q(plan.start_command)}",
        f"PROBE={q(probe)}",
        f"WORKLOAD={q(plan.workload_type)}",
        f"WINDOW={int(window)}",
        "if command -v setsid >/dev/null 2>&1; then",
        '  setsid sh -c "$START" >"$LOG" 2>&1 </dev/null &',
        "else",
        '  sh -c "$START" >"$LOG" 2>&1 </dev/null &',
        "fi",
        "PID=$!",
        "ALIVE=1; PROBE_OK=0; EXIT=''; PROBE_OUT=''; T0=$(date +%s); ELAPSED=0",
        # Wall-clock, not iterations: a hanging probe must not stretch the window
        'while [ "$ELAPSED" -lt "$WINDOW" ]; do',
        "  sleep 1",
        '  if ! kill -0 "$PID" 2>/dev/null; then',
        '    wait "$PID"; EXIT=$?; ALIVE=0; break',
        "  fi",
        '  if [ -n "$PROBE" ] && PROBE_OUT="$(python3 -c "$PROBE" 2>/dev/null)"; then',
        "    PROBE_OK=1; break",
        "  fi",
        "  ELAPSED=$(( $(date +%s) - T0 ))",
        "done",
        'if [ "$ALIVE" = 1 ] && ! kill -0 "$PID" 2>/dev/null; then',
        '  wait "$PID"; EXIT=$?; ALIVE=0',
        "fi",
        'kill -TERM -"$PID" 2>/dev/null || kill -TERM "$PID" 2>/dev/null',
        "sleep 1",
        'kill -KILL -"$PID" 2>/dev/null || kill -KILL "$PID" 2>/dev/null',
        'cat "$LOG"; rm -f "$LOG"',
        'printf \'\\n%s {"alive": %s, "probe_ok": %s, "exit_code": %s, '
        '"elapsed": %s, "probe_output": "%s"}\\n\' '
        f'{VERIFY_MARKER} "$ALIVE" "$PROBE_OK" "${{EXIT:-null}}" "$ELAPSED" '
        '"$(printf %s "$PROBE_OUT" | tr -d \'"\\\\\\n\')"',
    ])


@dataclass
class VerificationOutcome:
    passed: bool
    method: str
    detail: str
    output: str
    alive: bool = False
    exit_code: int | None = None


def evaluate_verification(plan: RunPlan, raw_stdout: str) -> VerificationOutcome:
    """Parse the script output and decide success for the plan's workload."""
    method = verification_method(plan)
    head, _, tail = raw_stdout.rpartition(VERIFY_MARKER)
    if not _:
        detail = "verification script produced no result"
        if raw_stdout.startswith("verification exec failed"):
            detail = raw_stdout.splitlines()[0][:200]
        return VerificationOutcome(False, method, detail, raw_stdout)
    try:
        data = json.loads(tail.strip().splitlines()[0])
    except (json.JSONDecodeError, IndexError):
        return VerificationOutcome(False, method, "verification result unreadable", raw_stdout)

    output = head.rstrip()
    alive = bool(data.get("alive"))
    exit_code = data.get("exit_code")
    probe_ok = bool(data.get("probe_ok"))
    expected_ok = (not plan.expected_output) or (plan.expected_output in output)

    wl = plan.workload_type
    if wl in _PORT_WORKLOADS:
        if probe_ok:
            return VerificationOutcome(True, method, f"probe passed ({data.get('probe_output', '')})",
                                       output, alive, exit_code)
        if not alive:
            detail = f"process exited (exit_code={exit_code}) before the probe succeeded"
        elif wl == "web" and data.get("probe_output") == "tcp_only":
            detail = (f"port {plan.port} accepts TCP connections but did not answer "
                      "HTTP — this looks like a raw TCP service, not a web app")
        else:
            detail = (f"process stayed up but nothing answered on port {plan.port} "
                      f"within {data.get('elapsed')}s")
        return VerificationOutcome(False, method, detail, output, alive, exit_code)

    if wl == "worker":
        if not alive:
            return VerificationOutcome(False, method,
                                       f"worker exited (exit_code={exit_code})",
                                       output, alive, exit_code)
        if not expected_ok:
            return VerificationOutcome(False, method,
                                       f"expected output {plan.expected_output!r} not seen",
                                       output, alive, exit_code)
        return VerificationOutcome(True, method, "worker stayed up for the full window",
                                   output, alive, exit_code)

    if wl == "cli":
        if alive:
            return VerificationOutcome(False, method, "program did not finish within the window",
                                       output, alive, exit_code)
        if exit_code != 0:
            return VerificationOutcome(False, method, f"program exited with {exit_code}",
                                       output, alive, exit_code)
        if not expected_ok:
            return VerificationOutcome(False, method,
                                       f"expected output {plan.expected_output!r} not seen",
                                       output, alive, exit_code)
        return VerificationOutcome(True, method, "program exited 0", output, alive, exit_code)

    return VerificationOutcome(False, method, f"workload {wl!r} is not runnable", output)
