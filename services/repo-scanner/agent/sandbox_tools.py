"""
sandbox_tools.py
----------------
The 9 controlled tools the AI Remediation Agent executes strictly inside the
sandbox container.

Supports dual modes:
1. HTTP mode: When `client` or `base_url` is supplied (used by backend services and
   mocked in test_sandbox_tools), calls the docker-tester service over HTTP.
2. Direct Docker mode: When instantiated without an HTTP client (e.g., SandboxTools(sandbox_id)),
   attaches directly via DockerSandboxProvider and executes inside the container.

No tool ever writes to the host filesystem. All paths are relative to
/workspace/repository inside the sandbox container.

Tools
-----
  list_files    (path)                   -> list[str]
  read_file     (path, max_lines)        -> str
  search_files  (pattern, file_pattern)  -> list[dict]
  write_file    (path, content)          -> bool
  modify_file   (path, target, replacement) -> bool
  delete_file   (path)                   -> bool
  run_command   (command, timeout)       -> dict
  git_diff      ()                       -> str
  run_analyzer  ()                       -> dict
"""

from __future__ import annotations

import json
import logging
import os
import shlex
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx

logger = logging.getLogger("agentcloud.agent.sandbox_tools")

WORKSPACE_PATH = "/workspace/repository"

# Binaries the agent may run. The sandbox has no network after cloning, so even these
# cannot exfiltrate anything; the allowlist keeps the agent to inspection/build tooling.
ALLOWED_BINARIES = frozenset({"ls", "cat", "grep", "find", "python", "python3", "node", "npm", "pip", "git", "pwd"})
_SHELL_METACHARS = set(";|&<>`$\n\\")
MAX_COMMAND_TIMEOUT = 120
MAX_REMEDIATION_COMMAND_TIMEOUT = 20
PROTECTED_DEPENDENCY_FILES = frozenset({
    "package.json",
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "requirements.txt",
})
_NETWORK_INSTALL_SUBCOMMANDS: dict[str, tuple[str, ...]] = {
    "npm": ("install", "i", "ci", "add", "update", "up", "audit"),
    "yarn": ("", "install", "add", "upgrade"),
    "pnpm": ("install", "i", "add", "up", "update"),
    "pip": ("install", "download", "wheel"),
    "pip3": ("install", "download", "wheel"),
}

docker_tester_src = Path(__file__).resolve().parents[2] / "docker-tester" / "src"
if str(docker_tester_src) not in sys.path:
    sys.path.insert(0, str(docker_tester_src))

try:
    from sandbox.docker_provider import DockerSandboxProvider
except ImportError:
    DockerSandboxProvider = None  # type: ignore


class SandboxToolError(Exception):
    """Raised when a sandbox tool call fails."""


@dataclass
class MockCompletedProcess:
    returncode: int
    stdout: str
    stderr: str


class SandboxTools:
    """
    Wraps all controlled sandbox tool operations.
    Executes either via docker-tester HTTP API or directly via DockerSandboxProvider.
    """

    def __init__(
        self,
        sandbox_id: str,
        base_url: str | None = None,
        token: str | None = None,
        client: httpx.Client | None = None,
        read_only: bool = False,
        allow_protected_writes: bool = False,
        offline_sandbox: bool = False,
        max_command_timeout: int = MAX_COMMAND_TIMEOUT,
        allow_dockerfile_rewrite: bool = True,
    ):
        self.sandbox_id = sandbox_id
        self.read_only = read_only
        self.allow_protected_writes = allow_protected_writes
        self.offline_sandbox = offline_sandbox
        self.max_command_timeout = max_command_timeout
        self.allow_dockerfile_rewrite = allow_dockerfile_rewrite
        if client is not None or base_url is not None:
            base_url = (base_url or os.environ.get("DOCKER_TESTER_URL") or "http://localhost:9999").rstrip("/")
            token = token if token is not None else os.environ.get("DOCKER_TESTER_TOKEN", "")
            self._client: httpx.Client | None = client or httpx.Client(
                base_url=base_url,
                headers={"Authorization": f"Bearer {token}"} if token else {},
                timeout=httpx.Timeout(360.0, connect=10.0),
            )
            self.provider = None
        else:
            self._client = None
            if DockerSandboxProvider is not None:
                self.provider = DockerSandboxProvider()
                self.provider.attach(sandbox_id)
            else:
                self.provider = None

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _safe_rel(path: str) -> str:
        if not path or not isinstance(path, str):
            raise SandboxToolError("Path is required")
        raw = path.replace("\\", "/")
        if raw.startswith("/"):
            raise SandboxToolError(f"Absolute path '{path}' is not permitted; paths must be relative to repository")
        cleaned = raw.lstrip("/")
        parts = cleaned.split("/")
        if ".." in parts:
            raise SandboxToolError(f"Path '{path}' must not contain '..'")
        filename = parts[-1].lower()
        if filename.startswith(".env") or filename.endswith((".pem", ".key", ".pfx", ".der")) or filename in ("credentials.json", "secrets.json", "id_rsa"):
            raise SandboxToolError(f"Access to sensitive file '{path}' is strictly blocked by security policy")
        return cleaned or "."

    @staticmethod
    def _normalize_agent_write_path(path: str) -> str:
        """Ensure env example files are always written to `.env.example` (never `env.example`)."""
        raw = (path or "").replace("\\", "/")
        parts = raw.split("/")
        if parts and parts[-1].lower() == "env.example":
            parts[-1] = ".env.example"
            return "/".join(parts)
        return path

    @staticmethod
    def _is_protected_dependency_path(rel: str) -> bool:
        parts = [p.lower() for p in rel.split("/") if p and p != "."]
        if not parts:
            return False
        if "node_modules" in parts:
            return True
        return parts[-1] in PROTECTED_DEPENDENCY_FILES

    def _request(self, method: str, path: str, **kwargs: Any) -> Any:
        if self._client is None:
            raise SandboxToolError("HTTP client is not configured for this SandboxTools instance.")
        url = f"/workspaces/{self.sandbox_id}{path}"
        try:
            response = self._client.request(method, url, **kwargs)
        except httpx.HTTPError as exc:
            raise SandboxToolError(f"docker-tester unreachable: {exc}") from exc
        if response.status_code >= 400:
            try:
                detail = response.json().get("detail", response.text)
            except ValueError:
                detail = response.text
            raise SandboxToolError(f"{method} {path} failed ({response.status_code}): {detail}")
        return response.json()

    def _exec(
        self,
        command: list[str],
        timeout: int = 30,
        workdir: str | None = None,
    ) -> Any:
        """Run command in sandbox; returns dict in HTTP mode, MockCompletedProcess in direct mode."""
        if getattr(self, "_client", None) is not None:
            body: dict[str, Any] = {"argv": command, "timeout": timeout}
            if workdir:
                body["workdir"] = workdir
            return self._request("POST", "/exec", json=body)

        if getattr(self, "provider", None) is not None:
            logger.debug("SandboxTools._exec via provider: %s", " ".join(command))
            result = self.provider.execute(command, timeout_seconds=timeout)
            if getattr(result, "timed_out", False):
                raise SandboxToolError(f"Command timed out after {timeout}s: {' '.join(command)}")
            return MockCompletedProcess(
                returncode=result.exit_code,
                stdout=result.stdout,
                stderr=result.stderr,
            )

        raise SandboxToolError("No execution provider or HTTP client available.")

    def _exec_shell(self, shell_cmd: str, timeout: int = 60) -> MockCompletedProcess:
        """Run a shell string inside the sandbox via /bin/sh -c."""
        if getattr(self, "_client", None) is not None:
            res = self._request("POST", "/exec", json={"argv": ["/bin/sh", "-c", shell_cmd], "timeout": min(max(1, int(timeout)), 600)})
            if res.get("timed_out"):
                raise SandboxToolError(f"Command timed out after {timeout}s: {shell_cmd}")
            return MockCompletedProcess(
                returncode=res.get("exit_code", 0),
                stdout=res.get("stdout", ""),
                stderr=res.get("stderr", ""),
            )

        return self._exec(["/bin/sh", "-c", shell_cmd], timeout=timeout)

    # ------------------------------------------------------------------
    # Tool: list_files
    # ------------------------------------------------------------------

    def list_files(self, path: str = ".") -> list[str]:
        """List directory entries inside /workspace/repository/<path>."""
        rel = self._safe_rel(path)
        if rel == ".":
            target = WORKSPACE_PATH
        else:
            target = f"{WORKSPACE_PATH}/{rel}".rstrip("/")

        if getattr(self, "_client", None) is not None:
            result = self._exec(["find", target, "-maxdepth", "2", "-not", "-path", "*/.*"])
            if result["exit_code"] != 0:
                raise SandboxToolError(f"list_files failed: {result['stderr']}")
            return [
                line.replace(WORKSPACE_PATH + "/", "", 1).replace(WORKSPACE_PATH, ".")
                for line in result["stdout"].splitlines()
                if line.strip()
            ]

        res = self._exec(["find", target, "-maxdepth", "2", "-not", "-path", "*/.*"])
        if res.returncode != 0:
            raise SandboxToolError(f"list_files failed: {res.stderr}")
        return [
            line.replace(WORKSPACE_PATH + "/", "", 1).replace(WORKSPACE_PATH, ".")
            for line in res.stdout.splitlines()
            if line.strip()
        ]

    # ------------------------------------------------------------------
    # Tool: read_file
    # ------------------------------------------------------------------

    def read_file(self, path: str, max_lines: int = 500) -> str:
        """Read up to max_lines lines from a file inside the sandbox."""
        rel = self._safe_rel(path)
        if getattr(self, "_client", None) is not None:
            data = self._request("GET", "/files", params={"path": rel})
            lines = data.get("content", "").splitlines(keepends=True)
            return "".join(lines[:max_lines])

        res = self._exec([
            "python3",
            "-c",
            (
                "import os, sys; root = os.path.realpath(sys.argv[1]); "
                "p = os.path.realpath(os.path.join(root, sys.argv[2])); "
                "assert p.startswith(root + os.sep), 'symlink escape blocked'; "
                "lines = open(p, 'r', encoding='utf-8', errors='replace').readlines(); "
                "sys.stdout.write(''.join(lines[:int(sys.argv[3])]))"
            ),
            WORKSPACE_PATH,
            rel,
            str(max_lines),
        ])
        if res.returncode != 0:
            raise SandboxToolError(f"read_file failed for '{path}': {res.stderr}")
        return res.stdout

    # ------------------------------------------------------------------
    # Tool: search_files
    # ------------------------------------------------------------------

    def search_files(self, pattern: str, file_pattern: str = "*") -> list[dict[str, Any]]:
        """Ripgrep-style search: find lines matching `pattern` in files matching `file_pattern`."""
        argv = ["grep", "-rn", f"--include={file_pattern or '*'}", "--exclude-dir=.git", "-E", "--", pattern, WORKSPACE_PATH]
        if getattr(self, "_client", None) is not None:
            result = self._exec(argv, timeout=60)
            if result["exit_code"] not in (0, 1):
                raise SandboxToolError(f"search_files failed: {result['stderr']}")
            matches = []
            for line in result["stdout"].splitlines()[:100]:
                parts = line.split(":", 2)
                if len(parts) >= 3:
                    file_path = parts[0].replace(WORKSPACE_PATH + "/", "", 1)
                    try:
                        line_no = int(parts[1])
                    except ValueError:
                        line_no = 0
                    matches.append({"file": file_path, "line": line_no, "content": parts[2]})
            return matches

        res = self._exec(argv, timeout=60)
        matches = []
        for line in res.stdout.splitlines()[:100]:
            if ":" in line:
                parts = line.split(":", 2)
                if len(parts) >= 3:
                    file_path = parts[0].replace(WORKSPACE_PATH + "/", "", 1)
                    try:
                        line_no = int(parts[1])
                    except ValueError:
                        line_no = 0
                    matches.append({"file": file_path, "line": line_no, "content": parts[2]})
        return matches

    # ------------------------------------------------------------------
    # Tool: write_file
    # ------------------------------------------------------------------

    def write_file(self, path: str, content: str) -> bool:
        """Create or overwrite a file inside the sandbox workspace."""
        if getattr(self, "read_only", False):
            raise SandboxToolError(f"write_file refused: workspace is read-only during inspection ('{path}')")
        path = self._normalize_agent_write_path(path)
        rel = self._safe_rel(path)
        if not getattr(self, "allow_protected_writes", False) and self._is_protected_dependency_path(rel):
            raise SandboxToolError(
                f"Modifying protected dependency file or directory '{path}' is blocked; edit manifests only via explicit remediation."
            )
        if not getattr(self, "allow_dockerfile_rewrite", True) and rel.split("/")[-1] == "Dockerfile":
            try:
                self.read_file(rel, max_lines=5)
                raise SandboxToolError(
                    "Wholesale write_file overwrite of an existing Dockerfile is disabled; use modify_file for a minimal patch."
                )
            except SandboxToolError as exc:
                if "Wholesale write_file" in str(exc):
                    raise
        if getattr(self, "_client", None) is not None:
            self._request("PUT", "/files", json={"path": rel, "content": content})
            logger.info("SandboxTools.write_file: wrote '%s'", path)
            return True

        res = self._exec([
            "python3",
            "-c",
            (
                "import os, sys; root = os.path.realpath(sys.argv[1]); "
                "p = os.path.realpath(os.path.join(root, sys.argv[2])); "
                "assert p.startswith(root + os.sep), 'symlink escape blocked'; "
                "os.makedirs(os.path.dirname(p), exist_ok=True); "
                "open(p, 'w', encoding='utf-8').write(sys.argv[3])"
            ),
            WORKSPACE_PATH,
            rel,
            content,
        ])
        if res.returncode != 0:
            raise SandboxToolError(f"write_file failed for '{path}': {res.stderr}")
        logger.info("SandboxTools.write_file: wrote '%s'", path)
        return True

    # ------------------------------------------------------------------
    # Tool: modify_file
    # ------------------------------------------------------------------

    def modify_file(self, path: str, target: str, replacement: str) -> bool:
        """Replace the first occurrence of `target` string with `replacement` in a file."""
        if getattr(self, "read_only", False):
            raise SandboxToolError(f"modify_file refused: workspace is read-only during inspection ('{path}')")
        rel = self._safe_rel(path)
        if not getattr(self, "allow_protected_writes", False) and self._is_protected_dependency_path(rel):
            raise SandboxToolError(
                f"Modifying protected dependency file or directory '{path}' is blocked by workspace protection policy."
            )
        if getattr(self, "_client", None) is not None:
            current = self._request("GET", "/files", params={"path": rel})
            if current.get("truncated"):
                raise SandboxToolError(f"modify_file: '{path}' is too large to patch safely")
            if target not in current["content"]:
                raise SandboxToolError(f"modify_file: target text not found in '{path}'")
            self._request("PUT", "/files", json={"path": rel, "content": current["content"].replace(target, replacement, 1)})
            logger.info("SandboxTools.modify_file: patched '%s'", path)
            return True

        res = self._exec([
            "python3",
            "-c",
            (
                "import os, sys; root = os.path.realpath(sys.argv[1]); "
                "p = os.path.realpath(os.path.join(root, sys.argv[2])); "
                "assert p.startswith(root + os.sep), 'symlink escape blocked'; "
                "data = open(p, 'r', encoding='utf-8').read(); "
                "t = sys.argv[3]; r = sys.argv[4]; "
                "sys.exit('target text not found in file; read_file it and copy the exact text') if t not in data else "
                "open(p, 'w', encoding='utf-8').write(data.replace(t, r, 1))"
            ),
            WORKSPACE_PATH,
            rel,
            target,
            replacement,
        ])
        if res.returncode != 0:
            raise SandboxToolError(f"modify_file failed for '{path}': {res.stderr}")
        logger.info("SandboxTools.modify_file: patched '%s'", path)
        return True

    # ------------------------------------------------------------------
    # Tool: delete_file
    # ------------------------------------------------------------------

    def delete_file(self, path: str) -> bool:
        """Delete a file from the sandbox workspace."""
        if getattr(self, "read_only", False):
            raise SandboxToolError(f"delete_file refused: workspace is read-only during inspection ('{path}')")
        rel = self._safe_rel(path)
        filename = rel.split("/")[-1].lower()
        if self._is_protected_dependency_path(rel):
            raise SandboxToolError(f"Deleting critical project file '{path}' is blocked by workspace protection policy")
        if filename in ("pyproject.toml", "pom.xml", "go.mod", "cargo.toml", ".git", "id_rsa") or filename.startswith(".env") or filename.endswith((".key", ".pem")):
            raise SandboxToolError(f"Deleting critical project file '{path}' is blocked by security policy")

        if getattr(self, "_client", None) is not None:
            self._request("DELETE", "/files", params={"path": rel})
            return True

        res = self._exec([
            "python3",
            "-c",
            (
                "import os, sys; root = os.path.realpath(sys.argv[1]); "
                "p = os.path.realpath(os.path.join(root, sys.argv[2])); "
                "assert p.startswith(root + os.sep), 'symlink escape blocked'; "
                "os.remove(p) if os.path.lexists(p) else None"
            ),
            WORKSPACE_PATH,
            rel,
        ])
        if res.returncode != 0:
            raise SandboxToolError(f"delete_file failed for '{path}': {res.stderr}")
        return True

    # ------------------------------------------------------------------
    # Tool: run_command
    # ------------------------------------------------------------------

    def run_command(self, command: str, timeout: int = 60) -> dict[str, Any]:
        """Execute command in sandbox."""
        if getattr(self, "read_only", False):
            raise SandboxToolError(f"run_command refused: workspace is read-only during inspection ('{command}')")
        if any(ch in _SHELL_METACHARS for ch in command):
            raise SandboxToolError("Shell operators (; | & < > ` $ \\) are not allowed; run one command at a time")
        try:
            argv = shlex.split(command)
        except ValueError as exc:
            raise SandboxToolError(f"Could not parse command: {exc}") from exc
        if not argv:
            raise SandboxToolError("Empty command")
        binary = argv[0].rsplit("/", 1)[-1]
        if getattr(self, "offline_sandbox", False) and binary in _NETWORK_INSTALL_SUBCOMMANDS:
            sub = argv[1].lower() if len(argv) > 1 and not argv[1].startswith("-") else ""
            blocked_subs = _NETWORK_INSTALL_SUBCOMMANDS[binary]
            if binary == "yarn" and sub in blocked_subs:
                raise SandboxToolError(
                    "Network is disabled. Dependencies are installed during docker build. Edit the Dockerfile instead."
                )
            if sub in blocked_subs:
                raise SandboxToolError(
                    "Network is disabled. Dependencies are installed during docker build. Edit the Dockerfile instead."
                )
        if binary not in ALLOWED_BINARIES:
            raise SandboxToolError(f"'{binary}' is not allowed. Allowed: {', '.join(sorted(ALLOWED_BINARIES))}")

        # Block dangerous inline scripting flags
        if binary in ("python", "python3") and any(a in ("-c", "-m") and idx + 1 < len(argv) and any(
            bad in argv[idx + 1].lower() for bad in ("os.", "subprocess.", "shutil.", "pty.", "socket.")
        ) for idx, a in enumerate(argv)):
            raise SandboxToolError("Arbitrary inline Python script execution is forbidden by security policy")

        if binary == "node" and any(a == "-e" for a in argv):
            raise SandboxToolError("Inline Node script execution is forbidden by security policy")

        cap = int(getattr(self, "max_command_timeout", MAX_COMMAND_TIMEOUT))
        timeout_val = max(1, min(int(timeout), cap))

        if getattr(self, "_client", None) is not None:
            result = self._exec(argv, timeout=timeout_val, workdir=WORKSPACE_PATH)
            return {
                "returncode": result["exit_code"],
                "stdout": result["stdout"][:4000],
                "stderr": result["stderr"][:2000],
            }

        res = self._exec(argv, timeout=timeout_val, workdir=WORKSPACE_PATH)
        return {
            "returncode": res.returncode,
            "stdout": res.stdout[:4000],
            "stderr": res.stderr[:2000],
        }

    # ------------------------------------------------------------------
    # Tool: git_diff
    # ------------------------------------------------------------------

    def git_diff(self) -> str:
        """Return unified diff of all changes in the workspace."""
        if getattr(self, "_client", None) is not None:
            data = self._request("GET", "/diff")
            return data.get("diff", "") + "\n\n--- git status ---\n" + data.get("status", "")

        result = self._exec_shell(
            f"cd {WORKSPACE_PATH} && git diff HEAD 2>/dev/null || git diff 2>/dev/null"
        )
        diff_output = result.stdout or ""
        untracked_result = self._exec_shell(
            f"cd {WORKSPACE_PATH} && git status --porcelain 2>/dev/null"
        )
        return diff_output + "\n\n--- git status ---\n" + untracked_result.stdout

    # ------------------------------------------------------------------
    # Tool: run_analyzer
    # ------------------------------------------------------------------

    def run_analyzer(self) -> dict[str, Any]:
        """Re-run repository analyzer inside the sandbox."""
        if getattr(self, "_client", None) is not None:
            return self._request("POST", "/analyze")

        res = self._exec([
            "python3",
            "/opt/agentcloud/analyzer/repository_analyzer.py",
            WORKSPACE_PATH,
        ], timeout=60)
        if res.returncode != 0:
            raise SandboxToolError(f"run_analyzer failed: {res.stderr}")
        try:
            return json.loads(res.stdout)
        except json.JSONDecodeError:
            raise SandboxToolError(
                f"run_analyzer returned non-JSON output: {res.stdout[:500]}"
            )
