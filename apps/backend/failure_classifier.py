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
    DOCKERFILE_ERROR = "DOCKERFILE_ERROR"
    APP_RUNTIME_ERROR = "APP_RUNTIME_ERROR"
    HEALTH_PROBE_FAILED = "HEALTH_PROBE_FAILED"
    UNKNOWN = "UNKNOWN"


LLM_REMEDIABLE_CLASSES = frozenset({
    FailureClass.DOCKERFILE_ERROR,
    FailureClass.APP_RUNTIME_ERROR,
    FailureClass.UNKNOWN,
})

_URI_RE = re.compile(r"(?:postgres(?:ql)?|mysql|redis|mongodb)://[^\s\"']+", re.IGNORECASE)
_UUID_OR_HEX_RE = re.compile(r"\b[0-9a-f]{8,}\b")
_TIMING_RE = re.compile(r"\b\d+(?:\.\d+)?(?:ms|s)\b")


def _mask_secrets_in_text(text: str) -> str:
    return _URI_RE.sub(lambda m: mask_connection_url(m.group(0)), text or "")


def extract_short_root_cause(reason: str, logs_text: str, *, max_lines: int = 5) -> str:
    """Return meaningful error lines without dumping huge RUN shell commands."""
    raw = f"{logs_text or ''}\n{reason or ''}".strip()
    lines: list[str] = []
    for ln in raw.splitlines():
        s = ln.strip()
        if not s:
            continue
        # Skip verbose Dockerfile RUN echo blocks and npm noise
        if s.startswith("The command '/bin/sh -c") or s.startswith("Step ") or s.startswith("---> "):
            continue
        if s.startswith("npm notice") or "npm error A complete log" in s:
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
            )
        )
    ]
    chosen = (meaningful or lines)[-max_lines:]
    summary = " | ".join(chosen) if chosen else _mask_secrets_in_text(reason or "Deployment step failed")
    return summary[:500]


def normalize_signature(failure_class: FailureClass, root_cause: str) -> str:
    norm = root_cause.lower().strip()
    norm = _UUID_OR_HEX_RE.sub("<id>", norm)
    norm = _TIMING_RE.sub("<t>", norm)
    norm = re.sub(r"\s+", " ", norm)[:200]
    return f"{failure_class.value}:{norm}"


@dataclass(frozen=True)
class FailureClassification:
    failure_class: FailureClass
    short_root_cause: str
    signature: str
    requires_llm: bool
    skip_rebuild: bool
    next_steps: tuple[str, ...]

    @property
    def is_code_fixable(self) -> bool:
        return self.requires_llm


def classify_failure(
    stage: str,
    reason: str,
    logs_text: str = "",
    *,
    exit_code: int | None = None,
    oom_killed: bool = False,
    build_step: str | None = None,
) -> FailureClassification:
    combined = f"{reason or ''}\n{logs_text or ''}"
    low = combined.lower()
    short = extract_short_root_cause(reason, logs_text)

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
            signature=normalize_signature(fc, "sigkill_oom"),
            requires_llm=False,
            skip_rebuild=False,
            next_steps=("Increase Docker memory limit to 6 GB", "Retry build with reduced worker parallelism"),
        )

    # 2. INFRA_DB_UNREACHABLE (TCP probe or DB connection failure)
    if (
        "cannot reach postgres" in low
        or "cannot reach database" in low
        or "[db_probe]" in low
        or "p1001" in low  # Prisma can't reach database server
        or ("econnrefused" in low and ("5432" in low or "5433" in low or "postgres" in low or "database" in low))
        or ("database" in low and "unreachable" in low)
        or "pg_isready" in low
    ):
        fc = FailureClass.INFRA_DB_UNREACHABLE
        return FailureClassification(
            failure_class=fc,
            short_root_cause=short,
            signature=normalize_signature(fc, short),
            requires_llm=False,
            skip_rebuild=True,
            next_steps=(
                "Provision a managed container database for this deployment",
                "Or update DATABASE_URL to a host reachable from Docker and re-run TESTING",
            ),
        )

    # 3. MISSING_SECRET (env/secret missing at runtime/config, NOT Dockerfile missing package)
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
            signature=normalize_signature(fc, short),
            requires_llm=False,
            skip_rebuild=True,
            next_steps=("Add missing credentials in Settings & Secrets", "Re-run TESTING using existing image"),
        )

    # 4. HEALTH_PROBE_FAILED (post-deploy or live health endpoint check)
    if stage == "health_check" or "live health probe failed" in low:
        fc = FailureClass.HEALTH_PROBE_FAILED
        return FailureClassification(
            failure_class=fc,
            short_root_cause=short,
            signature=normalize_signature(fc, short),
            requires_llm=False,
            skip_rebuild=True,
            next_steps=("Check detected health endpoint route (/api/health, /healthz, /health)", "Inspect app startup logs"),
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
            signature=normalize_signature(fc, short),
            requires_llm=True,
            skip_rebuild=False,
            next_steps=("Inspect Dockerfile / .dockerignore diff", "Retry build with patched Dockerfile"),
        )

    # 6. APP_RUNTIME_ERROR (container test crash / non-zero exit during startup)
    if stage == "test" or "container exited" in low or "never answered http" in low:
        return FailureClassification(
            failure_class=FailureClass.APP_RUNTIME_ERROR,
            short_root_cause=short,
            signature=normalize_signature(FailureClass.APP_RUNTIME_ERROR, short),
            requires_llm=True,
            skip_rebuild=False,
            next_steps=("Inspect container startup logs", "Check start command, PORT binding (0.0.0.0), or database URL"),
        )

    return FailureClassification(
        failure_class=FailureClass.UNKNOWN,
        short_root_cause=short,
        signature=normalize_signature(FailureClass.UNKNOWN, short),
        requires_llm=True,
        skip_rebuild=False,
        next_steps=("Inspect full console logs",),
    )
