"""Failure classification, root-cause extraction, and duplicate-signature detection."""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum
import re

try:
    from secret_catalog import mask_connection_url
except ImportError:
    from apps.backend.secret_catalog import mask_connection_url


class FailureClass(StrEnum):
    INFRA_DB_UNREACHABLE = "INFRA_DB_UNREACHABLE"
    MISSING_SECRET = "MISSING_SECRET"
    BUILD_OOM = "BUILD_OOM"
    NPM_ENGINE_MISMATCH = "NPM_ENGINE_MISMATCH"
    NATIVE_BINARY_MISMATCH = "NATIVE_BINARY_MISMATCH"
    PACKAGE_MANAGER_INTERNAL_ERROR = "PACKAGE_MANAGER_INTERNAL_ERROR"
    DEPENDENCY_CONFLICT = "DEPENDENCY_CONFLICT"
    LOCKFILE_ERROR = "LOCKFILE_ERROR"
    BUILD_OUTPUT_DIR_MISSING = "BUILD_OUTPUT_DIR_MISSING"
    DOCKERFILE_ERROR = "DOCKERFILE_ERROR"
    APP_RUNTIME_ERROR = "APP_RUNTIME_ERROR"
    HEALTH_PROBE_FAILED = "HEALTH_PROBE_FAILED"
    UNKNOWN = "UNKNOWN"


LLM_REMEDIABLE_CLASSES = frozenset({
    FailureClass.NPM_ENGINE_MISMATCH,
    FailureClass.NATIVE_BINARY_MISMATCH,
    FailureClass.PACKAGE_MANAGER_INTERNAL_ERROR,
    FailureClass.BUILD_OUTPUT_DIR_MISSING,
    FailureClass.DOCKERFILE_ERROR,
    FailureClass.APP_RUNTIME_ERROR,
    FailureClass.UNKNOWN,
})

_URI_RE = re.compile(r"(?:postgres(?:ql)?|mysql|redis|mongodb)://[^\s\"']+", re.IGNORECASE)
_UUID_OR_HEX_RE = re.compile(r"\b[0-9a-f]{8,}\b")
_TIMING_RE = re.compile(r"\b\d+(?:\.\d+)?(?:ms|s)\b")
_NATIVE_ARCH_RE = re.compile(
    r"(?:linux|darwin|win32)-(?:x64|arm64|ia32)-(?:gnu|musl|msvc)(?:\.node)?",
    re.IGNORECASE,
)
_STEP_ECHO_RE = re.compile(r"^The command '/bin/sh -c .*?' returned a non-zero code: \d+\s*$", re.IGNORECASE)
_INJECTED_ENV_RE = re.compile(r'\b(?:DATABASE_URL|SESSION_SECRET)="[^"]*"\s*')
_DOCKER_STEP_INSTR_RE = re.compile(
    r"^(?:Step\s+\d+/\d+\s*:\s*|#\d+\s+\[[^\]]+\]\s+)(.+)$",
    re.IGNORECASE,
)
_ERROR_ANCHOR_RE = re.compile(r"(?:npm error|error:|err!|failed to|\berror\b)", re.IGNORECASE)


def _mask_secrets_in_text(text: str) -> str:
    return _URI_RE.sub(lambda m: mask_connection_url(m.group(0)), text or "")


def strip_command_and_injected_env(text: str) -> str:
    """Strip shell command echoes and platform-injected placeholder env vars before classification."""
    if not text:
        return ""
    cleaned_lines: list[str] = []
    for ln in text.splitlines():
        s = ln.strip()
        if not s:
            continue
        if _STEP_ECHO_RE.match(s):
            continue
        if s.startswith("The command '/bin/sh -c") or s.startswith("Build failed: The command '/bin/sh -c"):
            continue
        if _DOCKER_STEP_INSTR_RE.match(s) or s.startswith("---> "):
            continue
        s = _INJECTED_ENV_RE.sub("", s)
        cleaned_lines.append(_mask_secrets_in_text(s))
    return "\n".join(cleaned_lines)


def extract_failing_instruction(logs_text: str) -> str:
    """Parse and return the last failing Dockerfile instruction text (Step N/M or BuildKit)."""
    last_instr = ""
    for ln in (logs_text or "").splitlines():
        s = ln.strip()
        m = _DOCKER_STEP_INSTR_RE.match(s)
        if m:
            instr = _INJECTED_ENV_RE.sub("", m.group(1)).strip()
            if instr and not instr.startswith("Running in "):
                last_instr = instr
    return last_instr[:200]


_DOCKER_STEP_NUM_RE = re.compile(
    r"^(?:Step\s+(\d+)/\d+\s*:|#(\d+)\s+\[[^\]]+\]\s+)",
    re.IGNORECASE,
)


def extract_failing_step_index(logs_text: str) -> int | None:
    """Return the last Docker Step N/M or BuildKit #N step index seen in logs_text."""
    last_num: int | None = None
    for ln in (logs_text or "").splitlines():
        m = _DOCKER_STEP_NUM_RE.match(ln.strip())
        if m:
            num_str = m.group(1) or m.group(2)
            if num_str:
                try:
                    last_num = int(num_str)
                except ValueError:
                    pass
    return last_num


def extract_error_block(logs_text: str, *, max_lines: int = 50) -> str:
    """Slice from the last Docker/BuildKit step header, then scan backwards to the last real error anchor."""
    raw_lines = [ln for ln in (logs_text or "").splitlines() if ln.strip()]
    if not raw_lines:
        return ""
    # Isolate the current/last Docker step so earlier step warnings never leak into classification
    last_step_idx = 0
    for idx, ln in enumerate(raw_lines):
        if _DOCKER_STEP_INSTR_RE.match(ln.strip()):
            last_step_idx = idx
    lines = raw_lines[last_step_idx:]
    anchor_idx = None
    for idx in range(len(lines) - 1, -1, -1):
        low = lines[idx].lower()
        if (
            "npm error a complete log" in low
            or low.startswith("npm notice")
            or low.startswith("error: failed to build:")
            or low.startswith("error: failed to solve:")
            or "did not complete successfully: exit code:" in low
        ):
            continue
        if _ERROR_ANCHOR_RE.search(lines[idx]):
            anchor_idx = idx
            break
    if anchor_idx is None:
        return "\n".join(lines[-max_lines:])
    start = max(0, anchor_idx - 2)
    return "\n".join(lines[start : start + max_lines])


def build_diagnosis_input(
    stage: str,
    reason: str,
    logs_text: str,
    *,
    max_chars: int = 8000,
) -> str:
    """Build diagnosis prompt: stage + failing instruction + first 30 lines + last 150 lines + error block.

    Always cuts from the middle if exceeding max_chars, never truncating the tail.
    """
    lines = [ln for ln in (logs_text or "").splitlines() if ln.strip()]
    head = "\n".join(lines[:30])
    tail = "\n".join(lines[-150:])
    err_block = extract_error_block(logs_text)
    instr = extract_failing_instruction(logs_text)

    header_parts = [f"Stage: {stage}"]
    if instr:
        header_parts.append(f"Failing instruction: {instr}")
    if reason:
        header_parts.append(f"Reason: {_mask_secrets_in_text(reason)}")
    header = "\n".join(header_parts)

    tail_section = f"[LAST 150 LINES]\n{tail}\n\n[EXTRACTED ERROR BLOCK]\n{err_block}".strip()
    head_section = f"[FIRST 30 LINES]\n{head}" if head else ""

    full = f"{header}\n\n{head_section}\n\n{tail_section}".strip()
    if len(full) <= max_chars:
        return full

    # Preserve header and tail_section; trim from the middle (head_section) first
    budget_for_head = max(0, max_chars - len(header) - len(tail_section) - 40)
    if budget_for_head > 80 and head_section:
        trimmed_head = head_section[:budget_for_head] + "\n... [middle truncated] ..."
        combined = f"{header}\n\n{trimmed_head}\n\n{tail_section}"
    else:
        combined = f"{header}\n\n... [middle truncated] ...\n\n{tail_section}"

    if len(combined) <= max_chars:
        return combined
    # If tail_section itself exceeds max_chars, keep the very end of tail_section
    keep_tail = max(500, max_chars - len(header) - 40)
    return f"{header}\n\n... [truncated] ...\n\n{tail_section[-keep_tail:]}"


_STACK_FRAME_RE = re.compile(r"^(?:#\d+\s+[\d.]+\s+)?\s*at\s+.*:\d+:\d+\)?\s*$")


def extract_short_root_cause(reason: str, logs_text: str, *, max_lines: int = 5) -> str:
    """Return meaningful error lines from the output tail without dumping huge RUN shell commands."""
    stripped_logs = strip_command_and_injected_env(logs_text or "")
    stripped_reason = strip_command_and_injected_env(reason or "")
    raw = f"{stripped_logs}\n{stripped_reason}".strip()
    lines: list[str] = []
    for ln in raw.splitlines():
        s = ln.strip()
        if not s:
            continue
        if s.startswith("npm notice") or "npm error A complete log" in s or _STACK_FRAME_RE.match(s):
            continue
        lines.append(_mask_secrets_in_text(s))

    meaningful = [
        ln
        for ln in lines
        if any(
            kw in ln.lower()
            for kw in (
                "error",
                "cannot",
                "could not",
                "file:",
                "failed",
                "missing",
                "sigkill",
                "enot",
                "refused",
                "module not found",
                "prisma",
                "exception",
                "traceback",
                "timeout",
                "edgesout",
                "ebadengine",
                ".node",
            )
        )
    ]
    chosen = (meaningful or lines)[-max_lines:]
    summary = " | ".join(chosen) if chosen else _mask_secrets_in_text(stripped_reason or "Deployment step failed")
    return summary[:500]


def extract_evidence_line(stripped_output: str, fallback: str = "") -> str:
    """Return a single literal line from the output that serves as quoted evidence."""
    lines = [
        ln.strip() for ln in (stripped_output or "").splitlines() if ln.strip() and not _STACK_FRAME_RE.match(ln)
    ]
    for ln in reversed(lines):
        low = ln.lower()
        if "npm error a complete log" in low or low.startswith("npm notice"):
            continue
        if _ERROR_ANCHOR_RE.search(ln) or "cannot" in low or "could not resolve" in low or "p1001" in low or "econnrefused" in low:
            return ln[:300]
    if lines:
        return lines[-1][:300]
    return (fallback or "")[:300]


_ANSI_RE = re.compile(r"(?:\x1b\[[0-9;]*[a-zA-Z]|\[[0-9;]*m)")
_BUILDKIT_PREFIX_RE = re.compile(r"(?m)^\s*#\d+\s+\d+(?:\.\d+)?\s+")


def _normalize_evidence_text(text: str) -> str:
    cleaned = _ANSI_RE.sub("", text or "")
    cleaned = _BUILDKIT_PREFIX_RE.sub("", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def verify_llm_evidence(root_cause_line: str, logs_text: str) -> bool:
    """Reject any LLM diagnosis whose quoted root_cause_line does not appear in the log."""
    needle = _normalize_evidence_text(root_cause_line)
    if not needle or len(needle) < 6:
        return False
    haystack = _normalize_evidence_text(logs_text)
    return needle in haystack


def normalize_signature(
    failure_class: FailureClass,
    root_cause: str,
    failing_instruction: str = "",
) -> str:
    norm = root_cause.lower().strip()
    norm = _NATIVE_ARCH_RE.sub("<native-binary>", norm)
    norm = _UUID_OR_HEX_RE.sub("<id>", norm)
    norm = _TIMING_RE.sub("<t>", norm)
    norm = re.sub(r"\b\d+\.\d+\.\d+\b", "<ver>", norm)
    norm = re.sub(r"\s+", " ", norm)[:180]
    instr = re.sub(r"\s+", " ", (failing_instruction or "").lower().strip())[:80]
    return f"{failure_class.value}:{norm}" + (f":{instr}" if instr else "")


@dataclass(frozen=True)
class FailureClassification:
    failure_class: FailureClass
    short_root_cause: str
    signature: str
    requires_llm: bool
    skip_rebuild: bool
    next_steps: tuple[str, ...]
    evidence_line: str = ""
    failing_instruction: str = ""

    @property
    def is_code_fixable(self) -> bool:
        return self.requires_llm


def _is_native_binary_mismatch(low: str) -> bool:
    """Detect native addon / musl vs glibc / ABI / optional-dependency binary mismatches."""
    if re.search(r"cannot find module\s+['\"][^'\"]*\.node['\"]", low):
        return True
    if "npm has a bug related to optional dependencies" in low or "ebadplatform" in low:
        return True
    if any(
        kw in low
        for kw in (
            "error loading shared library",
            "cannot open shared object file",
            "invalid elf header",
            "wrong elf class",
            "was compiled against a different node.js version",
            "node_module_version",
            "glibc_",
        )
    ):
        return True
    if ("linux-x64-musl" in low or "linux-arm64-musl" in low or "-musl.node" in low) and (
        "cannot find" in low or "not found" in low or "failed" in low or "error" in low
    ):
        return True
    native_pkgs = (
        "lightningcss",
        "@tailwindcss/oxide",
        "@rollup/rollup-",
        "@rolldown/binding-",
        "rolldown-binding",
        "@emnapi/core",
        "@swc/core",
        "esbuild",
        "sharp",
        "better-sqlite3",
        "bcrypt",
        "canvas",
        "node-sass",
        "sass-embedded",
        "argon2",
        "sqlite3",
    )
    if any(pkg in low for pkg in native_pkgs) and any(
        err in low
        for err in (
            "cannot find module",
            "cannot load",
            "failed to load",
            "could not load",
            "prebuilt",
            "libvips",
            "musl",
            "glibc",
            "linux-x64-gnu",
            "linux-arm64-gnu",
            "platform",
            "binary",
            "installed for",
            ".node",
        )
    ):
        return True
    if "prisma" in low and any(
        err in low for err in ("binary target", "binarytargets", "query engine", "linux-musl", "libssl")
    ):
        return True
    return False


def classify_failure(
    stage: str,
    reason: str,
    logs_text: str = "",
    *,
    exit_code: int | None = None,
    oom_killed: bool = False,
    build_step: str | None = None,
) -> FailureClassification:
    # Classify from stripped OUTPUT only (never from platform-injected command env vars)
    # Extract the last Docker step's error block BEFORE stripping step headers!
    raw_error_tail = extract_error_block(logs_text or "")
    error_tail = strip_command_and_injected_env(raw_error_tail)
    stripped_logs = strip_command_and_injected_env(logs_text or "")
    stripped_reason = strip_command_and_injected_env(reason or "")
    # Scan error_tail first, falling back to stripped output
    combined_output = f"{error_tail}\n{stripped_logs}\n{stripped_reason}".strip()
    low = combined_output.lower()
    tail_low = f"{error_tail}\n{stripped_reason}".lower()
    short = extract_short_root_cause(reason, raw_error_tail or logs_text)
    evidence = extract_evidence_line(f"{error_tail}\n{stripped_reason}", short)
    instr = extract_failing_instruction(logs_text)

    # 1. BUILD_OOM (SIGKILL / exit 137 / out of memory)
    if (
        oom_killed
        or exit_code == 137
        or "signal sigkill" in low
        or "exit code 137" in low
        or "out of memory" in low
        or "oomkilled" in low
    ):
        fc = FailureClass.BUILD_OOM
        return FailureClassification(
            failure_class=fc,
            short_root_cause="Build process terminated with SIGKILL (out of memory)",
            signature=normalize_signature(fc, "sigkill_oom", instr),
            requires_llm=False,
            skip_rebuild=False,
            next_steps=("Increase Docker memory limit to 6 GB", "Retry build with reduced worker parallelism"),
            evidence_line=evidence,
            failing_instruction=instr,
        )

    # 2. INFRA_DB_UNREACHABLE (only on real DB signatures in OUTPUT, never command-line DATABASE_URL)
    if (
        "cannot reach postgres" in low
        or "cannot reach database" in low
        or "[db_probe]" in low
        or "p1001" in low
        or "p1002" in low
        or "could not connect to server" in low
        or "password authentication failed" in low
        or ("econnrefused" in low and any(p in low for p in ("5432", "5433", "3306", "6379", "27017", "postgres", "database")))
        or ("database" in low and "unreachable" in low)
        or "pg_isready" in low
    ):
        fc = FailureClass.INFRA_DB_UNREACHABLE
        return FailureClassification(
            failure_class=fc,
            short_root_cause=short,
            signature=normalize_signature(fc, short, instr),
            requires_llm=False,
            skip_rebuild=True,
            next_steps=(
                "Provision a managed container database for this deployment",
                "Or update DATABASE_URL to a host reachable from Docker and re-run TESTING",
            ),
            evidence_line=evidence,
            failing_instruction=instr,
        )

    # 3. MISSING_SECRET (env/secret missing at runtime/config)
    if (
        "secret_missing_" in low
        or "missing required secret" in low
        or "environment variable not found" in low
        or ("environment variable" in low and ("required" in low or "missing" in low or "not set" in low or "must be set" in low))
        or "prismaconfigenverror" in low
        or "is not configured in your environment" in low
        or ("missing" in low and "api_key" in low)
    ):
        fc = FailureClass.MISSING_SECRET
        return FailureClassification(
            failure_class=fc,
            short_root_cause=short,
            signature=normalize_signature(fc, short, instr),
            requires_llm=False,
            skip_rebuild=True,
            next_steps=("Add missing credentials in Settings & Secrets", "Re-run TESTING using existing image"),
            evidence_line=evidence,
            failing_instruction=instr,
        )

    # 4. HEALTH_PROBE_FAILED (post-deploy or live health endpoint check)
    if stage == "health_check" or "live health probe failed" in low:
        fc = FailureClass.HEALTH_PROBE_FAILED
        return FailureClassification(
            failure_class=fc,
            short_root_cause=short,
            signature=normalize_signature(fc, short, instr),
            requires_llm=False,
            skip_rebuild=True,
            next_steps=("Check detected health endpoint route (/api/health, /healthz, /health)", "Inspect app startup logs"),
            evidence_line=evidence,
            failing_instruction=instr,
        )

    # 4a. NPM_ENGINE_MISMATCH (e.g. npm@11.6.0 failing on older Node < 20.17 / < 22.9 — ignore warnings)
    tail_non_warn = "\n".join(
        ln for ln in tail_low.splitlines() if "npm warn ebadengine" not in ln
    )
    is_ebadengine_err = (
        "npm error code ebadengine" in tail_non_warn
        or ("ebadengine" in tail_non_warn and ("npm error" in tail_non_warn or "notsup" in tail_non_warn))
        or ("unsupported engine" in tail_non_warn and "npm" in tail_non_warn)
    )
    if is_ebadengine_err:
        fc = FailureClass.NPM_ENGINE_MISMATCH
        return FailureClassification(
            failure_class=fc,
            short_root_cause=short,
            signature=normalize_signature(fc, short, instr),
            requires_llm=True,
            skip_rebuild=False,
            next_steps=("Upgrade Node base image to node:22-slim before installing npm@11.6.0",),
            evidence_line=evidence,
            failing_instruction=instr,
        )

    # 4b. PACKAGE_MANAGER_INTERNAL_ERROR (npm arborist / internal package manager crash)
    if (
        "edgesout" in tail_low
        or "cannot read properties of null" in tail_low
        or "@npmcli/arborist" in tail_low
        or "npm error code eunknown" in tail_low
    ):
        fc = FailureClass.PACKAGE_MANAGER_INTERNAL_ERROR
        return FailureClassification(
            failure_class=fc,
            short_root_cause=short,
            signature=normalize_signature(fc, short, instr),
            requires_llm=False,
            skip_rebuild=False,
            next_steps=(
                "UPGRADE_NPM_AND_PRESERVE_LOCKFILE: Upgrade npm (npm install -g npm@11.6.0) and preserve package-lock.json",
                "Run npm ci --include=optional --no-audit --no-fund without deleting the lockfile",
            ),
            evidence_line=evidence,
            failing_instruction=instr,
        )

    # 4c. DEPENDENCY_CONFLICT (peer dependency / ERESOLVE / version resolution failure)
    if (
        "eresolve" in tail_low
        or "unable to resolve dependency tree" in tail_low
        or "could not resolve dependency" in tail_low
        or ("peer dep" in tail_low and "conflict" in tail_low)
        or "resolutionimpossible" in tail_low
    ):
        fc = FailureClass.DEPENDENCY_CONFLICT
        return FailureClassification(
            failure_class=fc,
            short_root_cause=short,
            signature=normalize_signature(fc, short, instr),
            requires_llm=False,
            skip_rebuild=False,
            next_steps=(
                "Analyze dependency constraints in package.json / requirements",
                "Resolve conflicting peer dependency versions before redeploying",
            ),
            evidence_line=evidence,
            failing_instruction=instr,
        )

    # 4d. LOCKFILE_ERROR (npm ci / yarn / pnpm lockfile out of sync)
    if (
        "can only install packages when your package.json and package-lock.json" in tail_low
        or ("missing:" in tail_low and "from lock file" in tail_low)
        or ("in sync with" in tail_low and "package-lock.json" in tail_low)
        or ("lockfile" in tail_low and ("out of date" in tail_low or "mismatch" in tail_low or "frozen-lockfile" in tail_low))
        or "err_pnpm_outdated_lockfile" in tail_low
    ):
        fc = FailureClass.LOCKFILE_ERROR
        return FailureClassification(
            failure_class=fc,
            short_root_cause=short,
            signature=normalize_signature(fc, "lockfile_out_of_sync", instr),
            requires_llm=False,
            skip_rebuild=False,
            next_steps=(
                "Regenerate lockfile cleanly in-container (Rung 3: rm -f package-lock.json && npm install --include=optional)",
                "Validate package-lock.json / yarn.lock / pnpm-lock.yaml against package.json",
            ),
            evidence_line=evidence,
            failing_instruction=instr,
        )

    # 4e. NATIVE_BINARY_MISMATCH (Alpine musl vs glibc, missing *.node / native bindings)
    if _is_native_binary_mismatch(tail_low):
        fc = FailureClass.NATIVE_BINARY_MISMATCH
        return FailureClassification(
            failure_class=fc,
            short_root_cause=short,
            signature=normalize_signature(fc, short, instr),
            requires_llm=True,
            skip_rebuild=False,
            next_steps=(
                "Switch base image from -alpine (musl) to -slim (glibc) and upgrade npm@11.6.0",
                "Repair .dockerignore and ensure COPY package*.json + install runs before COPY . .",
                "Regenerate lockfile in-container or pin native binary with npm install --no-save",
            ),
            evidence_line=evidence,
            failing_instruction=instr,
        )

    # 5a-0. BUILD_OUTPUT_DIR_MISSING (COPY --from=builder failed: stat .../dist: file does not exist / not found)
    if (
        ("copy failed" in tail_low or "failed to compute cache key" in tail_low or "not found" in tail_low)
        and (
            "stat " in tail_low
            or "file does not exist" in tail_low
            or "--from=" in (instr or "").lower()
            or "/app/dist" in tail_low
            or "/app/build" in tail_low
            or "/app/.output" in tail_low
        )
    ):
        fc = FailureClass.BUILD_OUTPUT_DIR_MISSING
        return FailureClassification(
            failure_class=fc,
            short_root_cause=short,
            signature=normalize_signature(fc, short, instr),
            requires_llm=True,
            skip_rebuild=False,
            next_steps=(
                "Inspect builder stage output directory (.output, dist, build, .next, out)",
                "Patch final stage COPY path or switch to Node SSR runtime if .output/server/index.mjs exists",
            ),
            evidence_line=evidence,
            failing_instruction=instr,
        )

    # 5a. DOCKERFILE_ERROR — distinct signature for apt-get "Unable to locate package <pkg>"
    if "unable to locate package" in low:
        fc = FailureClass.DOCKERFILE_ERROR
        m_pkg = re.search(r"unable to locate package\s+([^\s]+)", low)
        pkg_name = m_pkg.group(1) if m_pkg else ""
        sig_cause = f"unable_to_locate_package:{pkg_name}" if pkg_name else "unable_to_locate_package"
        return FailureClassification(
            failure_class=fc,
            short_root_cause=short,
            signature=normalize_signature(fc, sig_cause, instr),
            requires_llm=True,
            skip_rebuild=False,
            next_steps=("Replace unmapped Alpine package name with its Debian/Ubuntu apt equivalent",),
            evidence_line=evidence,
            failing_instruction=instr,
        )

    # 5. DOCKERFILE_ERROR (build stage failures cleanly attributable to Dockerfile/copy/packages)
    if stage == "build" or any(
        kw in low
        for kw in (
            "dockerfile",
            "copy failed",
            "returned a non-zero code",
            "no dockerfile at",
            "failed to compute cache key",
            "prisma generate",
            "can't resolve",
            "module not found",
            "npm error",
            "pre-build check failed",
        )
    ):
        fc = FailureClass.DOCKERFILE_ERROR
        return FailureClassification(
            failure_class=fc,
            short_root_cause=short,
            signature=normalize_signature(fc, short, instr),
            requires_llm=True,
            skip_rebuild=False,
            next_steps=("Inspect Dockerfile / .dockerignore diff", "Retry build with patched Dockerfile"),
            evidence_line=evidence,
            failing_instruction=instr,
        )

    # 6. APP_RUNTIME_ERROR (container test crash / non-zero exit during startup)
    if stage == "test" or "container exited" in low or "never answered http" in low:
        return FailureClassification(
            failure_class=FailureClass.APP_RUNTIME_ERROR,
            short_root_cause=short,
            signature=normalize_signature(FailureClass.APP_RUNTIME_ERROR, short, instr),
            requires_llm=True,
            skip_rebuild=False,
            next_steps=("Inspect container startup logs", "Check start command, PORT binding (0.0.0.0), or database URL"),
            evidence_line=evidence,
            failing_instruction=instr,
        )

    return FailureClassification(
        failure_class=FailureClass.UNKNOWN,
        short_root_cause=short,
        signature=normalize_signature(FailureClass.UNKNOWN, short, instr),
        requires_llm=True,
        skip_rebuild=False,
        next_steps=("Inspect full console logs",),
        evidence_line=evidence,
        failing_instruction=instr,
    )
