"""Long-lived repository workspaces: one sandbox per deployment with the repo at /workspace/repository.

Only sandboxes created by this service's SandboxManager are addressable, so callers can no
longer ``docker exec`` into arbitrary host containers by guessing a name.
"""

from __future__ import annotations

import base64
import json
import logging
import re
import sys
from pathlib import Path, PurePosixPath
from typing import Any

guardrails_dir = Path(__file__).resolve().parents[3] / "guardrails"
if str(guardrails_dir.parent) not in sys.path:
    sys.path.insert(0, str(guardrails_dir.parent))

try:
    from guardrails.secret_redactor import scrub_secrets
except ImportError:
    _DEFAULT_SECRET_RE = re.compile(r"(gh[opsu]_[A-Za-z0-9]+|x-access-token:[^@\s]+|AIza[0-9A-Za-z\-_]{35}|sk-(?:proj-)?[A-Za-z0-9_\-]{32,})")
    def scrub_secrets(text: str) -> str:
        return _DEFAULT_SECRET_RE.sub("[REDACTED]", text or "")

from sandbox.config import SandboxConfig
from sandbox.exceptions import SandboxNotFoundError
from sandbox.manager import SandboxManager
from settings import TesterSettings

logger = logging.getLogger("agentcloud.docker_tester.workspaces")

REPO_DIR = "/workspace/repository"
ANALYZER_ENTRYPOINT = "/opt/agentcloud/analyzer/repository_analyzer.py"
MAX_OUTPUT_CHARS = 200_000
MAX_WRITE_BYTES = 1_000_000
MAX_ARGV = 64
MAX_ARG_CHARS = 8_192

_REF_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/\-]{0,199}$")
_FULL_NAME_RE = re.compile(r"^[A-Za-z0-9_.\-]+/[A-Za-z0-9_.\-]+$")
_TOKEN_RE = re.compile(r"(gh[opsu]_[A-Za-z0-9]+|x-access-token:[^@\s]+)")


class WorkspaceError(Exception):
    """Client-visible workspace failure (bad input or a failed git/analyzer step)."""

    def __init__(self, message: str, status_code: int = 400):
        super().__init__(message)
        self.status_code = status_code


_LEGACY_TOKEN_RE = re.compile(r"(gh[opsu]_[A-Za-z0-9_]+|x-access-token:[^@\s]+|\[REDACTED_[A-Z_]+\])")


def scrub(text: str) -> str:
    """Remove secrets (tokens, API keys, credentials) from text we return or log."""
    res = scrub_secrets(text or "")
    return _LEGACY_TOKEN_RE.sub("[REDACTED]", res)


def git_auth_env(token: str, host: str) -> dict[str, str]:
    """One-shot git credentials passed only through the exec environment.

    GIT_CONFIG_COUNT/KEY/VALUE (git >= 2.31) inject ``http.<url>.extraheader`` for this single
    process: the token never appears in argv, in the clone URL, or in .git/config.
    """
    if not token:
        return {"GIT_TERMINAL_PROMPT": "0"}
    basic = base64.b64encode(f"x-access-token:{token}".encode()).decode()
    return {
        "GIT_TERMINAL_PROMPT": "0",
        "GIT_CONFIG_COUNT": "1",
        "GIT_CONFIG_KEY_0": f"http.https://{host}/.extraheader",
        "GIT_CONFIG_VALUE_0": f"AUTHORIZATION: basic {basic}",
    }


class WorkspaceService:
    def __init__(self, manager: SandboxManager, settings: TesterSettings) -> None:
        self.manager = manager
        self.settings = settings

    # ------------------------------------------------------------------
    # Lifecycle
    # ------------------------------------------------------------------

    def sandbox_config(self) -> SandboxConfig:
        return SandboxConfig(
            base_image=self.settings.sandbox_image,
            network_policy="restricted_egress",
            workspace_root=self.settings.workspace_root,
            memory_limit=self.settings.sandbox_memory_limit,
            cpu_limit=self.settings.sandbox_cpu_limit,
            execution_timeout_seconds=self.settings.sandbox_exec_timeout_seconds,
            max_concurrent_sandboxes=self.settings.max_concurrent_sandboxes,
            run_as_user=self.settings.sandbox_run_as_user,
        )

    def create(self, repo_full_name: str, clone_url: str, ref: str | None, github_token: str) -> dict[str, Any]:
        self._validate_clone_request(repo_full_name, clone_url, ref)
        sandbox_id = self.manager.create_sandbox(self.sandbox_config())
        try:
            argv = ["git", "clone", "--depth", "1", "--single-branch"]
            if ref:
                argv += ["--branch", ref]
            argv += ["--", clone_url, REPO_DIR]
            result = self.manager.execute_in_sandbox(
                sandbox_id,
                argv,
                timeout_seconds=self.settings.clone_timeout_seconds,
                environment=git_auth_env(github_token, self.settings.git_host),
            )
            # If requested branch (e.g. default "main") does not exist on remote (e.g. repo uses "master"), retry default branch
            if result.exit_code != 0 and ref and (
                "not found in upstream origin" in (result.stderr or "")
                or "Remote branch" in (result.stderr or "")
            ):
                fallback_argv = ["git", "clone", "--depth", "1", "--single-branch", "--", clone_url, REPO_DIR]
                result = self.manager.execute_in_sandbox(
                    sandbox_id,
                    fallback_argv,
                    timeout_seconds=self.settings.clone_timeout_seconds,
                    environment=git_auth_env(github_token, self.settings.git_host),
                )
            if result.exit_code != 0:
                raise WorkspaceError(f"git clone failed: {scrub(result.stderr).strip()[-2000:]}", status_code=422)

            # The URL is already tokenless; reset it anyway so nothing credential-shaped survives.
            self._git(sandbox_id, ["remote", "set-url", "origin", clone_url])
            sha = self._git(sandbox_id, ["rev-parse", "HEAD"]).stdout.strip()

            # Agent and analyzer never need egress: cut the network now that the code is on disk.
            self.manager.isolate_network(sandbox_id)
            logger.info("workspace created", extra={"sandbox_id": sandbox_id, "repo": repo_full_name})
            return {"sandbox_id": sandbox_id, "commit_sha": sha}
        except Exception:
            self.manager.destroy_sandbox(sandbox_id)
            raise

    def delete(self, sandbox_id: str) -> None:
        self._require(sandbox_id)
        self.manager.destroy_sandbox(sandbox_id)

    # ------------------------------------------------------------------
    # Operations
    # ------------------------------------------------------------------

    def analyze(self, sandbox_id: str) -> dict[str, Any]:
        self._require(sandbox_id)
        result = self.manager.execute_in_sandbox(
            sandbox_id, ["python", ANALYZER_ENTRYPOINT, REPO_DIR], timeout_seconds=180
        )
        if result.exit_code != 0:
            raise WorkspaceError(f"Analyzer failed: {result.stderr.strip()[-2000:]}", status_code=422)
        try:
            return json.loads(result.stdout)
        except json.JSONDecodeError as exc:
            raise WorkspaceError("Analyzer returned non-JSON output", status_code=502) from exc

    def exec(self, sandbox_id: str, argv: list[str], timeout: int = 60, workdir: str | None = None) -> dict[str, Any]:
        self._require(sandbox_id)
        if not argv or len(argv) > MAX_ARGV or any(not isinstance(a, str) or len(a) > MAX_ARG_CHARS for a in argv):
            raise WorkspaceError("argv must be a non-empty list of strings")
        if any("\x00" in a for a in argv):
            raise WorkspaceError("argv must not contain NUL bytes")
        workdir = workdir or REPO_DIR
        if not PurePosixPath(workdir).is_absolute() or not (workdir + "/").startswith("/workspace/") or ".." in workdir:
            raise WorkspaceError("workdir must be inside /workspace")
        timeout = max(1, min(int(timeout), 600))
        result = self.manager.execute_in_sandbox(sandbox_id, argv, timeout_seconds=timeout, workdir=workdir)
        return {
            "exit_code": result.exit_code,
            "stdout": result.stdout[:MAX_OUTPUT_CHARS],
            "stderr": result.stderr[:MAX_OUTPUT_CHARS],
            "duration": result.duration_seconds,
            "timed_out": result.timed_out,
        }

    def read_file(self, sandbox_id: str, path: str, max_bytes: int = 512_000) -> dict[str, Any]:
        target = self._resolve(sandbox_id, path)
        if not target.exists():
            raise WorkspaceError(f"File not found: {path}", status_code=404)
        if target.is_dir():
            raise WorkspaceError(f"Path is a directory: {path}")
        data = target.read_bytes()
        truncated = len(data) > max_bytes
        return {
            "path": path,
            "content": data[:max_bytes].decode("utf-8", errors="replace"),
            "truncated": truncated,
            "size": len(data),
        }

    def write_file(self, sandbox_id: str, path: str, content: str) -> dict[str, Any]:
        target = self._resolve(sandbox_id, path, for_write=True)
        encoded = content.encode("utf-8")
        if len(encoded) > MAX_WRITE_BYTES:
            raise WorkspaceError("File content exceeds 1 MB limit", status_code=413)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(encoded)
        return {"path": path, "bytes": len(encoded)}

    def delete_file(self, sandbox_id: str, path: str) -> dict[str, Any]:
        target = self._resolve(sandbox_id, path, for_write=True)
        if target.is_dir():
            raise WorkspaceError("Refusing to delete a directory")
        existed = target.exists()
        if existed:
            target.unlink()
        return {"path": path, "deleted": existed}

    def diff(self, sandbox_id: str) -> dict[str, Any]:
        self._require(sandbox_id)
        self._mark_untracked_intent_to_add(sandbox_id)
        diff = self._git(sandbox_id, ["diff", "HEAD"], check=False).stdout
        status = self._git(sandbox_id, ["status", "--porcelain=v1", "--untracked-files=all"], check=False).stdout
        return {"diff": diff[:MAX_OUTPUT_CHARS], "status": status, "files": [c["path"] for c in self._parse_status(sandbox_id)]}

    def changes(self, sandbox_id: str) -> list[dict[str, Any]]:
        """Changed files with full contents, for committing them through the GitHub API."""
        self._require(sandbox_id)
        out: list[dict[str, Any]] = []
        for change in self._parse_status(sandbox_id):
            if change["status"] == "deleted":
                out.append({**change, "content": None})
                continue
            out.append({**change, "content": self.read_file(sandbox_id, change["path"], MAX_WRITE_BYTES)["content"]})
        return out

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------

    def _require(self, sandbox_id: str) -> None:
        if not self.manager.owns(sandbox_id):
            raise SandboxNotFoundError(f"Workspace '{sandbox_id}' not found.")

    def _git(self, sandbox_id: str, args: list[str], check: bool = True):
        result = self.manager.execute_in_sandbox(sandbox_id, ["git", "-C", REPO_DIR, *args], timeout_seconds=60)
        if check and result.exit_code != 0:
            raise WorkspaceError(f"git {args[0]} failed: {scrub(result.stderr).strip()[-1000:]}", status_code=500)
        return result

    def _mark_untracked_intent_to_add(self, sandbox_id: str) -> None:
        untracked = self._git(sandbox_id, ["ls-files", "--others", "--exclude-standard", "-z"], check=False).stdout
        files = [f for f in untracked.split("\x00") if f]
        if files:
            self._git(sandbox_id, ["add", "--intent-to-add", "--", *files], check=False)

    def _parse_status(self, sandbox_id: str) -> list[dict[str, str]]:
        raw = self._git(sandbox_id, ["status", "--porcelain=v1", "-z", "--untracked-files=all"], check=False).stdout
        entries = raw.split("\x00")
        changes: list[dict[str, str]] = []
        i = 0
        while i < len(entries):
            entry = entries[i]
            i += 1
            if len(entry) < 4:
                continue
            code, path = entry[:2], entry[3:]
            if "R" in code or "C" in code:
                old_path = entries[i] if i < len(entries) else ""
                i += 1
                if "R" in code and old_path:
                    changes.append({"path": old_path, "status": "deleted"})
                changes.append({"path": path, "status": "added"})
            elif "D" in code:
                changes.append({"path": path, "status": "deleted"})
            elif code == "??" or "A" in code:
                changes.append({"path": path, "status": "added"})
            else:
                changes.append({"path": path, "status": "modified"})
        return changes

    def _resolve(self, sandbox_id: str, path: str, for_write: bool = False) -> Path:
        self._require(sandbox_id)
        if not path or "\x00" in path:
            raise WorkspaceError("path is required")
        rel = PurePosixPath(path.replace("\\", "/"))
        if rel.is_absolute() or ".." in rel.parts:
            raise WorkspaceError("path must be relative to the repository and must not contain '..'")
        def _is_sensitive_name(name: str) -> bool:
            low = name.lower()
            return (
                low.startswith(".env")
                or low.endswith((".pem", ".key", ".pfx", ".der", ".crt"))
                or low in ("credentials.json", "secrets.json", "id_rsa", "id_ecdsa", "id_ed25519")
            )

        if _is_sensitive_name(rel.name):
            raise WorkspaceError(
                f"Access to sensitive file '{path}' is strictly blocked by security policy",
                status_code=403,
            )
        if for_write and rel.parts and rel.parts[0] == ".git":
            raise WorkspaceError("Writing inside .git is not allowed")

        repo_root = (self.manager.get_workspace_path(sandbox_id) / "repository").resolve()
        target = (repo_root / Path(*rel.parts)).resolve() if rel.parts else repo_root
        try:
            resolved_rel = target.relative_to(repo_root)
        except ValueError as exc:
            raise WorkspaceError("path escapes the repository") from exc

        if _is_sensitive_name(target.name):
            raise WorkspaceError(
                f"Access to sensitive file '{path}' is strictly blocked by security policy",
                status_code=403,
            )
        if for_write and resolved_rel.parts and resolved_rel.parts[0] == ".git":
            raise WorkspaceError("Writing inside .git is not allowed")
        return target

    def _validate_clone_request(self, repo_full_name: str, clone_url: str, ref: str | None) -> None:
        if not _FULL_NAME_RE.match(repo_full_name or ""):
            raise WorkspaceError("repo_full_name must look like 'owner/name'")
        expected = {
            f"https://{self.settings.git_host}/{repo_full_name}.git",
            f"https://{self.settings.git_host}/{repo_full_name}",
        }
        if clone_url not in expected:
            raise WorkspaceError(f"clone_url must be https://{self.settings.git_host}/{repo_full_name}.git")
        if ref and (not _REF_RE.match(ref) or ".." in ref):
            raise WorkspaceError("Invalid ref")
