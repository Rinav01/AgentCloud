"""Image builds from a workspace's repository checkout."""

from __future__ import annotations

import concurrent.futures
import json
import logging
import re
import threading
import time
from pathlib import Path, PurePosixPath
from typing import Any, Callable

from sandbox.config import parse_memory_to_bytes
from sandbox.observability.log_collector import LogCollector
from sandbox.observability.store import ObservabilityStore
from settings import TesterSettings

logger = logging.getLogger("agentcloud.docker_tester.builder")

_TAG_RE = re.compile(r"^agentcloud/app-[a-z0-9-]{1,64}:[a-z0-9._-]{1,64}$")
MAX_RETURNED_LOG_LINES = 400
MAX_STREAMED_LOG_LINES = 5000
_STEP_RE = re.compile(r"^(Step\s+\d+/\d+)\s*:", re.IGNORECASE)
_EXIT_CODE_RE = re.compile(r"(?:non-zero code:\s*|exit code[:=]\s*|exited with code\s+)(\d+)", re.IGNORECASE)

# Serialize container image builds across concurrent deployments on the host
# so two Next.js / Rust / Vite builds do not compete for host RAM and trigger OOM kills.
_HOST_BUILD_LOCK = threading.Lock()


def _normalized_dockerignore_patterns(dockerignore_path: Path) -> set[str]:
    if not dockerignore_path.is_file():
        return set()
    patterns: set[str] = set()
    for raw in dockerignore_path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or line.startswith("!"):
            continue
        cleaned = line.lstrip("./").rstrip("/")
        if cleaned:
            patterns.add(cleaned)
    return patterns


def validate_build_context(context_dir: Path) -> str | None:
    """Fail fast if heavy or sensitive directories exist in build context unignored."""
    dockerignore_path = context_dir / ".dockerignore"
    patterns = _normalized_dockerignore_patterns(dockerignore_path)

    def _ignores(name: str) -> bool:
        if not patterns:
            return False
        candidates = {name, f"**/{name}", f"*/{name}", "*"}
        return bool(patterns & candidates)

    if (context_dir / "node_modules").exists() and not _ignores("node_modules"):
        return (
            "Pre-build check failed: 'node_modules' exists in the build context and is not ignored by '.dockerignore'."
        )
    if (context_dir / ".env").exists() and not (_ignores(".env") or ".env*" in patterns):
        return (
            "Pre-build check failed: '.env' exists in the build context and must be excluded by '.dockerignore'."
        )
    return None


    if (context_dir / ".env").exists() and not (_ignores(".env") or ".env*" in patterns):
        return (
            "Pre-build check failed: '.env' exists in the build context and must be excluded by '.dockerignore'."
        )
    return None


def _has_prisma_postinstall(context_dir: Path) -> bool:
    pkg_path = context_dir / "package.json"
    if not pkg_path.is_file():
        return False
    try:
        data = json.loads(pkg_path.read_text(encoding="utf-8", errors="replace"))
    except (OSError, ValueError):
        return False
    scripts = data.get("scripts") if isinstance(data, dict) else None
    if not isinstance(scripts, dict):
        return False
    postinstall = str(scripts.get("postinstall") or "")
    return "prisma" in postinstall.lower() and "generate" in postinstall.lower()


def validate_dockerfile_prisma_order(dockerfile_path: Path, context_dir: Path) -> str | None:
    """Catch Dockerfiles that run `npm install`/`ci` before copying `prisma/` when postinstall runs `prisma generate`."""
    if not _has_prisma_postinstall(context_dir):
        return None
    if not (context_dir / "prisma").exists():
        return None

    try:
        raw_lines = dockerfile_path.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return None

    # Handle backslash line continuations simply
    logical_lines: list[str] = []
    buf = ""
    for line in raw_lines:
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.endswith("\\"):
            buf += stripped[:-1] + " "
        else:
            logical_lines.append((buf + stripped).strip())
            buf = ""
    if buf:
        logical_lines.append(buf.strip())

    prisma_copied = False
    prisma_config_exists = any((context_dir / name).is_file() for name in ("prisma.config.ts", "prisma.config.js", "prisma.config.mjs"))
    prisma_config_copied = not prisma_config_exists
    for stmt in logical_lines:
        upper = stmt.upper()
        if upper.startswith("FROM "):
            prisma_copied = False
            prisma_config_copied = not prisma_config_exists
            continue
        if upper.startswith(("COPY ", "ADD ")):
            lower = stmt.lower()
            if " . ." in lower or " ./ " in lower or "prisma" in lower:
                prisma_copied = True
            if " . ." in lower or " ./ " in lower or "prisma.config" in lower:
                prisma_config_copied = True
            continue
        if upper.startswith("RUN "):
            lower = stmt.lower()
            runs_npm_install = bool(re.search(r"\b(?:npm\s+(?:ci|install)|yarn\s+install|pnpm\s+install)\b", lower))
            ignores_scripts = "--ignore-scripts" in lower
            if runs_npm_install and not ignores_scripts and (not prisma_copied or not prisma_config_copied):
                missing = []
                if not prisma_copied:
                    missing.append("'prisma/'")
                if not prisma_config_copied:
                    missing.append("'prisma.config.*'")
                return (
                    "Pre-build Dockerfile check failed: package.json runs `prisma generate` in postinstall, "
                    f"but Dockerfile runs package install before copying {', '.join(missing)}. "
                    "COPY prisma/ (and prisma.config.*) before `npm ci`, or pass `--ignore-scripts` and run `npx prisma generate` after `COPY . .`."
                )
    return None


def _extract_exit_code_and_oom(error_msg: str | None, lines: list[str]) -> tuple[int | None, bool]:
    combined = "\n".join([*(lines[-40:]), error_msg or ""])
    exit_code: int | None = None
    match = _EXIT_CODE_RE.search(combined)
    if match:
        try:
            exit_code = int(match.group(1))
        except ValueError:
            exit_code = None
    lower = combined.lower()
    oom_killed = (
        exit_code == 137
        or "sigkill" in lower
        or "oomkilled" in lower
        or "out of memory" in lower
        or "cannot allocate memory" in lower
        or "javascript heap out of memory" in lower
    )
    if oom_killed and exit_code is None:
        exit_code = 137
    return exit_code, oom_killed


class BuildRequestError(ValueError):
    pass


class ImageBuilder:
    def __init__(
        self,
        client_provider: Callable[[], Any],
        settings: TesterSettings,
        store: ObservabilityStore | None = None,
    ) -> None:
        self._client_provider = client_provider
        self.settings = settings
        self.store = store
        self._log_lock = threading.Lock()
        self._build_logs: dict[str, list[str]] = {}
        self._build_done: dict[str, bool] = {}

    def get_build_logs(self, log_key: str, offset: int = 0) -> dict[str, Any]:
        with self._log_lock:
            buf = self._build_logs.get(log_key, [])
            safe_offset = max(0, min(offset, len(buf)))
            return {
                "lines": list(buf[safe_offset:]),
                "next_offset": len(buf),
                "done": bool(self._build_done.get(log_key, False)),
            }

    def _append_build_log(self, log_key: str, line: str) -> None:
        with self._log_lock:
            buf = self._build_logs.setdefault(log_key, [])
            buf.append(line)
            if len(buf) > MAX_STREAMED_LOG_LINES:
                del buf[: len(buf) - MAX_STREAMED_LOG_LINES]

    def build(
        self,
        *,
        repo_root: Path,
        context: str,
        dockerfile: str,
        tag: str,
        log_key: str,
        labels: dict[str, str] | None = None,
        low_memory_mode: bool = False,
    ) -> dict[str, Any]:
        """Build ``tag`` from ``repo_root/context`` with ``dockerfile`` (relative to the context).

        Never raises for a failed build: the result carries ``success`` and ``failure_reason``
        so the pipeline can move the deployment to FAILED with readable logs.
        """
        if not _TAG_RE.match(tag):
            raise BuildRequestError("tag must look like agentcloud/app-<id>:<sha>")
        with self._log_lock:
            self._build_logs[log_key] = []
            self._build_done[log_key] = False

        context_dir = self._inside(repo_root, context or ".")
        dockerfile_path = self._inside(repo_root, str(PurePosixPath(context or ".") / dockerfile))
        if not dockerfile_path.is_file():
            with self._log_lock:
                self._build_done[log_key] = True
            return {
                "success": False,
                "failure_reason": f"No Dockerfile at '{PurePosixPath(context or '.') / dockerfile}'.",
                "logs": "",
                "duration": 0.0,
                "exit_code": None,
                "oom_killed": False,
                "build_step": None,
            }

        prebuild_err = validate_build_context(context_dir) or validate_dockerfile_prisma_order(
            dockerfile_path, context_dir
        )
        if prebuild_err:
            self._append_build_log(log_key, prebuild_err)
            with self._log_lock:
                self._build_done[log_key] = True
            return {
                "success": False,
                "failure_reason": prebuild_err,
                "logs": prebuild_err,
                "duration": 0.0,
                "exit_code": 1,
                "oom_killed": False,
                "build_step": "pre-build",
            }

        base_memory = parse_memory_to_bytes(self.settings.build_memory_limit)
        memory = max(base_memory, 6 * 1024**3) if low_memory_mode else base_memory
        buildargs = (
            {
                "NEXT_BUILD_WORKERS": "1",
                "UV_THREADPOOL_SIZE": "2",
                "NODE_OPTIONS": "--max-old-space-size=3072",
            }
            if low_memory_mode
            else None
        )
        client = self._client_provider()
        lines: list[str] = []
        state: dict[str, Any] = {"error": None, "image_id": None, "step": None}

        def _stream() -> None:
            import os as _os
            build_kwargs: dict[str, Any] = {
                "path": str(context_dir),
                "dockerfile": dockerfile_path.relative_to(context_dir).as_posix(),
                "tag": tag,
                "rm": True,
                "forcerm": True,
                "pull": True,
                "decode": True,
                "labels": {"agentcloud.managed": "true", **(labels or {})},
                "container_limits": {
                    "memory": memory,
                    "memswap": memory,
                    "cpuperiod": 100_000,
                    "cpuquota": 200_000,
                },
                "shmsize": 64 * 1024 * 1024,
            }
            build_network = (_os.getenv("BUILD_NETWORK_MODE") or "").strip()
            if build_network:
                build_kwargs["network_mode"] = build_network
            if buildargs:
                build_kwargs["buildargs"] = buildargs
            for chunk in client.api.build(**build_kwargs):
                text = chunk.get("stream")
                if text:
                    for line in text.rstrip().splitlines():
                        lines.append(line)
                        self._append_build_log(log_key, line)
                        self._record(log_key, line, "stdout")
                        step_match = _STEP_RE.match(line.strip())
                        if step_match:
                            state["step"] = step_match.group(1)
                if "error" in chunk or "errorDetail" in chunk:
                    message = chunk.get("error") or chunk.get("errorDetail", {}).get("message", "build error")
                    cleaned_msg = message.strip()
                    state["error"] = cleaned_msg
                    lines.append(cleaned_msg)
                    self._append_build_log(log_key, cleaned_msg)
                    self._record(log_key, cleaned_msg, "stderr")
                aux = chunk.get("aux")
                if isinstance(aux, dict) and aux.get("ID"):
                    state["image_id"] = aux["ID"]

        started = time.monotonic()
        with _HOST_BUILD_LOCK:
            executor = concurrent.futures.ThreadPoolExecutor(max_workers=1)
            future = executor.submit(_stream)
            try:
                future.result(timeout=self.settings.build_timeout_seconds)
            except concurrent.futures.TimeoutError:
                state["error"] = f"Build exceeded the {self.settings.build_timeout_seconds}s timeout"
            except Exception as exc:  # docker API errors (bad Dockerfile syntax, daemon issues)
                state["error"] = str(exc)
            finally:
                executor.shutdown(wait=False, cancel_futures=True)
                with self._log_lock:
                    self._build_done[log_key] = True

        duration = round(time.monotonic() - started, 2)
        logs = "\n".join(lines[-MAX_RETURNED_LOG_LINES:])
        if state["error"]:
            exit_code, oom_killed = _extract_exit_code_and_oom(state["error"], lines)
            return {
                "success": False,
                "failure_reason": state["error"],
                "logs": logs,
                "duration": duration,
                "exit_code": exit_code,
                "oom_killed": oom_killed,
                "build_step": state["step"],
            }
        return {
            "success": True,
            "image": tag,
            "image_id": state["image_id"],
            "logs": logs,
            "duration": duration,
            "exit_code": 0,
            "oom_killed": False,
            "build_step": state["step"],
        }

    def _record(self, log_key: str, line: str, stream: str) -> None:
        if self.store is None:
            return
        event = LogCollector.parse_log_line(log_key, line, stream=stream, service="build")
        self.store.record_logs(log_key, [event])

    @staticmethod
    def _inside(root: Path, relative: str) -> Path:
        rel = PurePosixPath(relative.replace("\\", "/"))
        if rel.is_absolute() or ".." in rel.parts:
            raise BuildRequestError(f"Path '{relative}' must be relative to the repository")
        resolved_root = root.resolve()
        target = (resolved_root / Path(*rel.parts)).resolve() if rel.parts else resolved_root
        try:
            target.relative_to(resolved_root)
        except ValueError as exc:
            raise BuildRequestError(f"Path '{relative}' escapes the repository") from exc
        return target
