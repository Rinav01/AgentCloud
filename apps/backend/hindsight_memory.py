"""
hindsight_memory.py
-------------------
Single typed wrapper around Hindsight (`hindsight-client`) for AgentCloud.

Supports both Hindsight Cloud (https://api.hindsight.vectorize.io + API key)
and self-hosted Hindsight instances. Degrades gracefully on timeout, missing
configuration, or service unavailability so memory never blocks a deploy.
"""

from __future__ import annotations

import logging
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
from dataclasses import dataclass, field
from typing import Any

try:
    from guardrails.secret_redactor import default_redactor
except ImportError:
    default_redactor = None  # type: ignore[assignment]

logger = logging.getLogger("agentcloud.hindsight_memory")

# Extra secret patterns beyond guardrails.secret_redactor (Groq, fine-grained GitHub PAT, Stripe, .env lines)
_EXTRA_SECRET_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("GITHUB_PAT", re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b")),
    ("GROQ_API_KEY", re.compile(r"\bgsk_[A-Za-z0-9]{20,}\b")),
    ("STRIPE_KEY", re.compile(r"\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b")),
    (
        "GENERIC_BEARER",
        re.compile(r"(?i)\b(Authorization\s*:\s*Bearer\s+)([^\s\"']+)"),
    ),
]

_SENSITIVE_ENV_KEY_RE = re.compile(
    r"(?im)^(\s*(?:export\s+)?[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|APIKEY|PRIVATE_KEY|ACCESS_KEY|AUTH_KEY|LICENSE_KEY|CREDENTIALS|DATABASE_URL)[A-Z0-9_]*\s*=\s*)([^\r\n]+)$"
)


def redact_memory_text(text: str | None) -> str:
    """Scrub all secrets, tokens, keys, DB passwords, and sensitive .env lines."""
    if not text or not isinstance(text, str):
        return text or ""

    out = default_redactor.redact(text) if default_redactor is not None else text

    for name, pattern in _EXTRA_SECRET_PATTERNS:
        if name == "GENERIC_BEARER":
            out = pattern.sub(r"\1[REDACTED_TOKEN]", out)
        else:
            out = pattern.sub(f"[REDACTED_{name}]", out)

    def _redact_env_line(match: re.Match[str]) -> str:
        prefix, value = match.group(1), match.group(2).strip()
        if not value or value in ('""', "''", "[REDACTED]"):
            return match.group(0)
        if value.startswith("[REDACTED"):
            return match.group(0)
        return f"{prefix}[REDACTED]"

    out = _SENSITIVE_ENV_KEY_RE.sub(_redact_env_line, out)
    return out


def redact_memory_data(data: Any) -> Any:
    """Recursively redact secrets in dicts/lists/strings."""
    if isinstance(data, str):
        return redact_memory_text(data)
    if isinstance(data, dict):
        sanitized: dict[str, Any] = {}
        for k, v in data.items():
            key_str = str(k)
            if re.search(r"(?i)(secret|token|password|passwd|api_key|apikey|private_key|license_key|credential)", key_str):
                sanitized[key_str] = "[REDACTED]" if v else v
            else:
                sanitized[key_str] = redact_memory_data(v)
        return sanitized
    if isinstance(data, list):
        return [redact_memory_data(item) for item in data]
    if isinstance(data, tuple):
        return tuple(redact_memory_data(item) for item in data)
    return data


def truncate_log_excerpt(log_text: str | None, max_chars: int = 1500) -> str:
    """Redacts secrets and keeps head + tail of long logs so the root-cause tail is preserved."""
    cleaned = redact_memory_text(log_text or "").strip()
    if len(cleaned) <= max_chars:
        return cleaned
    head_len = max_chars // 3
    tail_len = max_chars - head_len - 40
    omitted = len(cleaned) - head_len - tail_len
    return f"{cleaned[:head_len]}\n... [truncated {omitted} chars] ...\n{cleaned[-tail_len:]}"


def _sanitize_tag(value: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_.:/-]+", "-", (value or "").strip().lower()).strip("-")
    return cleaned[:80] or "unknown"


@dataclass
class DeploymentMemoryRecord:
    project_id: str
    framework: str = "unknown"
    runtime: str = "unknown"
    platform: str = "docker"
    config_summary: dict[str, Any] = field(default_factory=dict)
    outcome: str = "failure"  # "success" | "failure"
    error_class: str = ""
    error_signature: str = ""
    log_excerpt: str = ""
    remediation_action: str = ""
    remediation_worked: bool = False
    duration_sec: float = 0.0
    retries: int = 0
    quirks: list[str] = field(default_factory=list)
    deployment_id: str = ""

    def to_tags(self) -> list[str]:
        tags = [
            f"project:{_sanitize_tag(self.project_id)}",
            f"framework:{_sanitize_tag(self.framework)}",
            f"platform:{_sanitize_tag(self.platform)}",
            f"outcome:{_sanitize_tag(self.outcome)}",
        ]
        if self.error_class:
            tags.append(f"error:{_sanitize_tag(self.error_class)}")
        if self.remediation_action:
            tags.append("worked:true" if self.remediation_worked else "worked:false")
        return tags

    def to_content(self) -> str:
        safe_cfg = redact_memory_data(self.config_summary)
        safe_sig = redact_memory_text(self.error_signature)
        safe_action = redact_memory_text(self.remediation_action)
        safe_log = truncate_log_excerpt(self.log_excerpt, max_chars=1200)
        safe_quirks = [redact_memory_text(q) for q in self.quirks if q]

        lines = [
            f"Deployment outcome for project '{redact_memory_text(self.project_id)}': {self.outcome.upper()}",
            f"Framework: {self.framework} | Runtime: {self.runtime} | Platform: {self.platform}",
            f"Config summary: {safe_cfg}",
        ]
        if self.error_class or safe_sig:
            lines.append(f"Error ({self.error_class or 'unknown'}): {safe_sig}")
        if safe_action:
            status_word = "SUCCEEDED" if self.remediation_worked else "FAILED"
            lines.append(f"Remediation attempted ({status_word}): {safe_action}")
        if safe_quirks:
            lines.append(f"Project quirks: {', '.join(safe_quirks)}")
        lines.append(f"Metrics: duration={self.duration_sec:.1f}s, retries={self.retries}")
        if safe_log:
            lines.append(f"Log excerpt:\n{safe_log}")
        return "\n".join(lines)

    def to_metadata(self) -> dict[str, str]:
        return {
            "project_id": redact_memory_text(self.project_id)[:120],
            "framework": str(self.framework)[:60],
            "runtime": str(self.runtime)[:60],
            "platform": str(self.platform)[:60],
            "outcome": str(self.outcome)[:20],
            "error_class": str(self.error_class)[:80],
            "remediation_worked": "true" if self.remediation_worked else "false",
            "duration_sec": f"{self.duration_sec:.2f}",
            "retries": str(self.retries),
            "deployment_id": str(self.deployment_id)[:80],
        }


@dataclass
class RecalledMemory:
    memory_id: str
    text: str
    memory_type: str = "experience"
    tags: list[str] = field(default_factory=list)
    metadata: dict[str, str] = field(default_factory=dict)
    worked: bool | None = None
    same_project: bool = False


@dataclass
class RecallResult:
    memories: list[RecalledMemory] = field(default_factory=list)
    reflection: str | None = None
    source: str = "hindsight"  # "hindsight" | "disabled" | "unavailable" | "empty"
    latency_ms: float = 0.0
    error: str | None = None

    def format_for_prompt(self, max_items: int = 5) -> str:
        """Format recalled memories so the agent prefers winning fixes and avoids failed ones."""
        if not self.memories and not self.reflection:
            return ""
        lines = [
            "## Recalled Hindsight Memories (Past Deployments)",
            "Use these past deployment experiences to guide your diagnosis and fix.",
            "RULES FOR USING MEMORY:",
            "1. PREFER remediation actions marked [WORKED] on the same project or same framework/error.",
            "2. DEPRIORITIZE or AVOID actions marked [FAILED BEFORE] unless new evidence contradicts them.",
            "3. You MUST explicitly state in your final summary which past memories you used and why (e.g. 'Similar failure on project X was fixed by Y').",
            "",
        ]
        if self.reflection:
            lines.append(f"Synthesized pattern: {redact_memory_text(self.reflection)}")
            lines.append("")
        for idx, mem in enumerate(self.memories[:max_items], 1):
            badge = "[WORKED]" if mem.worked is True else ("[FAILED BEFORE]" if mem.worked is False else "[INFO]")
            scope = "same-project" if mem.same_project else "cross-project"
            lines.append(f"{idx}. {badge} ({scope}) {redact_memory_text(mem.text)}")
        return "\n".join(lines)


class HindsightMemoryService:
    """Typed, fail-safe wrapper around Hindsight Cloud / self-hosted SDK."""

    def __init__(
        self,
        *,
        base_url: str | None = None,
        api_key: str | None = None,
        default_bank_id: str | None = None,
        demo_bank_id: str | None = None,
        timeout_seconds: float | None = None,
        enabled: bool | None = None,
        client: Any | None = None,
    ) -> None:
        self.base_url = (
            base_url
            or os.getenv("HINDSIGHT_BASE_URL")
            or "https://api.hindsight.vectorize.io"
        ).rstrip("/")
        self.api_key = api_key if api_key is not None else os.getenv("HINDSIGHT_API_KEY")
        self.default_bank_id = default_bank_id or os.getenv("HINDSIGHT_BANK_ID") or "agentcloud-workspace"
        self.demo_bank_id = demo_bank_id or os.getenv("HINDSIGHT_DEMO_BANK_ID") or "agentcloud-demo"
        self.timeout_seconds = (
            timeout_seconds
            if timeout_seconds is not None
            else float(os.getenv("HINDSIGHT_TIMEOUT_SECONDS", "8.0"))
        )
        env_enabled = os.getenv("HINDSIGHT_ENABLED", "true").strip().lower() in {"1", "true", "yes", "on"}
        self.enabled = env_enabled if enabled is None else enabled
        self._client = client
        self._ensured_banks: set[str] = set()
        self._executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="hindsight")

    # ------------------------------------------------------------------
    # Honest health reporting
    # ------------------------------------------------------------------

    _HEALTH_TTL_SECONDS = 15.0
    _health_cache: dict[str, Any] | None = None
    _health_cache_at: float = 0.0

    @staticmethod
    def describe_error(exc: BaseException, base_url: str) -> str:
        """Short, secret-free reason, e.g. 'connection refused to http://hindsight:8888'."""
        text = redact_memory_text(str(exc)) or type(exc).__name__
        low = text.lower()
        if "connection refused" in low or "errno 111" in low:
            return f"connection refused to {base_url}"
        if "name or service not known" in low or "nodename nor servname" in low or "temporary failure in name resolution" in low:
            return f"DNS lookup failed for {base_url}"
        if "timed out" in low or "timeout" in low:
            return f"timed out contacting {base_url}"
        if "401" in low or "unauthorized" in low:
            return f"{base_url} rejected the API key (HTTP 401)"
        if "403" in low or "forbidden" in low:
            return f"{base_url} denied access (HTTP 403)"
        return f"{type(exc).__name__}: {text[:200]}"

    def health(self, *, force: bool = False, bank_id: str | None = None) -> dict[str, Any]:
        """Probe Hindsight (service, auth, bank) and say exactly what is wrong.

        Returns ``{"state": "available"|"unavailable"|"disabled"|"misconfigured", "reason": str|None, ...}``.
        Cached for a few seconds so the UI polling it does not hammer the service.
        """
        now = time.monotonic()
        if not force and self._health_cache is not None and now - self._health_cache_at < self._HEALTH_TTL_SECONDS:
            return self._health_cache
        bank = bank_id or self.default_bank_id
        result: dict[str, Any] = {
            "state": "unavailable",
            "reason": None,
            "base_url": self.base_url,
            "bank_id": bank,
            "bank_exists": None,
            "latency_ms": None,
        }
        problem = self.config_problem()
        if problem:
            result["state"] = "disabled" if not self.enabled else "misconfigured"
            result["reason"] = problem
        else:
            import httpx

            headers = {"Authorization": f"Bearer {self.api_key}"} if self.api_key else {}
            t0 = time.monotonic()
            try:
                with httpx.Client(timeout=min(self.timeout_seconds, 5.0), headers=headers) as http:
                    h = http.get(f"{self.base_url}/health")
                    if h.status_code >= 400:
                        raise RuntimeError(f"GET /health returned HTTP {h.status_code}")
                    r = http.get(f"{self.base_url}/v1/default/banks")
                    if r.status_code in (401, 403):
                        result["reason"] = (
                            f"{self.base_url} rejected the API key (HTTP {r.status_code}); check HINDSIGHT_API_KEY"
                        )
                    elif r.status_code >= 400:
                        result["reason"] = f"GET /v1/default/banks returned HTTP {r.status_code}"
                    else:
                        ids = {b.get("bank_id") for b in (r.json().get("banks") or [])}
                        result["bank_exists"] = bank in ids
                        result["state"] = "available"
                        if not result["bank_exists"]:
                            result["reason"] = f"service reachable but bank '{bank}' does not exist yet (created on first use)"
            except Exception as exc:
                result["reason"] = self.describe_error(exc, self.base_url)
            result["latency_ms"] = round((time.monotonic() - t0) * 1000.0, 1)
        self._health_cache, self._health_cache_at = result, now
        return result

    def startup_check(self) -> dict[str, Any]:
        """Run at backend startup: log reachability, and create the workspace bank when missing."""
        report = self.health(force=True)
        if report["state"] == "available":
            if report["bank_exists"] is False and self.ensure_bank(self.default_bank_id):
                report = self.health(force=True)
            logger.info(
                "Hindsight memory AVAILABLE base_url=%s bank=%s bank_exists=%s latency_ms=%s",
                report["base_url"], report["bank_id"], report["bank_exists"], report["latency_ms"],
            )
        elif report["state"] == "disabled":
            logger.info("Hindsight memory DISABLED: %s", report["reason"])
        else:
            logger.error("Hindsight memory %s: %s (base_url=%s bank=%s)", report["state"].upper(), report["reason"], report["base_url"], report["bank_id"])
        return report

    def bank_id_for(self, *, user_id: str | None = None, demo: bool = False) -> str:
        if demo:
            return self.demo_bank_id
        if user_id:
            return f"{self.default_bank_id}-{_sanitize_tag(user_id)}"
        return self.default_bank_id

    def config_problem(self) -> str | None:
        """Why the client cannot be built, or None when configuration is usable."""
        if not self.enabled:
            return "memory is disabled (HINDSIGHT_ENABLED=false or toggled OFF)"
        # Cloud URL requires an API key; self-hosted (e.g. localhost) may not
        if ("api.hindsight.ai" in self.base_url or "api.hindsight.vectorize.io" in self.base_url) and not self.api_key:
            return "HINDSIGHT_API_KEY is not set for the Hindsight cloud URL"
        return None

    def _get_client(self) -> Any | None:
        if not self.enabled:
            return None
        if self._client is not None:
            return self._client
        if self.config_problem():
            return None
        try:
            from hindsight_client import Hindsight

            self._client = Hindsight(
                base_url=self.base_url,
                api_key=self.api_key,
                timeout=self.timeout_seconds,
                max_attempts=1,
            )
            return self._client
        except Exception as exc:
            logger.warning("Hindsight client initialization failed: %s", exc)
            return None

    def _run_with_timeout(self, fn: Any, *args: Any, timeout: float | None = None, **kwargs: Any) -> Any:
        limit = self.timeout_seconds if timeout is None else timeout
        future = self._executor.submit(fn, *args, **kwargs)
        try:
            return future.result(timeout=limit)
        except FuturesTimeoutError:
            future.cancel()
            raise TimeoutError(f"Hindsight call timed out after {limit:.1f}s")

    def ensure_bank(self, bank_id: str) -> bool:
        if bank_id in self._ensured_banks:
            return True
        client = self._get_client()
        if client is None:
            return False
        try:
            self._run_with_timeout(
                client.create_bank,
                bank_id=bank_id,
                name=f"AgentCloud ({bank_id})",
                background=(
                    "Deployment and remediation memory for AgentCloud. Tracks build/runtime "
                    "failures, frameworks, project quirks, and which fixes worked or failed."
                ),
            )
            self._ensured_banks.add(bank_id)
            self._health_cache = None
            return True
        except Exception as exc:
            logger.warning("Hindsight create_bank(%s) failed (degrading gracefully): %s", bank_id, exc)
            return False

    def retain_attempt(
        self,
        record: DeploymentMemoryRecord,
        *,
        user_id: str | None = None,
        demo: bool = False,
        memory_enabled: bool = True,
    ) -> bool:
        """Persist a redacted deployment/remediation attempt. No-op when memory is OFF."""
        if not memory_enabled or not self.enabled or not (user_id or demo):
            return False  # without an owner it would end up in a bank everyone shares
        client = self._get_client()
        if client is None:
            logger.info("Hindsight not configured/available; skipping retain.")
            return False

        bank_id = self.bank_id_for(user_id=user_id, demo=demo)
        self.ensure_bank(bank_id)

        content = record.to_content()
        tags = record.to_tags()
        metadata = record.to_metadata()
        try:
            retain_timeout = max(self.timeout_seconds, 20.0)
            self._run_with_timeout(
                client.retain,
                bank_id=bank_id,
                content=content,
                context=f"AgentCloud deploy {record.outcome} ({record.framework}/{record.platform})",
                metadata=metadata,
                tags=tags,
                retain_async=False,
                timeout=retain_timeout,
            )
            self._record_local_metric(record, demo=demo)
            return True
        except Exception as exc:
            logger.warning("Hindsight retain(%s) failed (degrading gracefully): %s", bank_id, exc)
            return False

    def recall_for_failure(
        self,
        *,
        project_id: str,
        framework: str = "unknown",
        platform: str = "docker",
        error_class: str = "",
        error_summary: str = "",
        user_id: str | None = None,
        demo: bool = False,
        memory_enabled: bool = True,
        include_reflection: bool = False,
    ) -> RecallResult:
        """Query Hindsight for same-project and cross-project memories relevant to a failure."""
        t0 = time.monotonic()
        if not memory_enabled or not self.enabled or not (user_id or demo):
            return RecallResult(source="disabled", latency_ms=0.0)

        client = self._get_client()
        if client is None:
            return RecallResult(
                source="unavailable",
                latency_ms=(time.monotonic() - t0) * 1000.0,
                error="Hindsight not configured",
            )

        bank_id = self.bank_id_for(user_id=user_id, demo=demo)
        safe_summary = truncate_log_excerpt(error_summary, max_chars=400)
        query = (
            f"Project: {redact_memory_text(project_id)}. Framework: {framework}. Platform: {platform}. "
            f"Error class: {error_class or 'unknown'}. Error: {safe_summary}. "
            "Which remediation fixes worked before and which failed?"
        )

        # Query with framework/error tags (any) so both same-project and cross-project lessons surface
        filter_tags = [
            f"project:{_sanitize_tag(project_id)}",
            f"framework:{_sanitize_tag(framework)}",
        ]
        if error_class:
            filter_tags.append(f"error:{_sanitize_tag(error_class)}")

        try:
            resp = self._run_with_timeout(
                client.recall,
                bank_id=bank_id,
                query=query,
                tags=filter_tags,
                tags_match="any",
                max_tokens=2048,
                budget="mid",
            )
            raw_results = list(getattr(resp, "results", None) or [])
            proj_tag = f"project:{_sanitize_tag(project_id)}"
            parsed: list[RecalledMemory] = []
            for item in raw_results:
                tags = list(getattr(item, "tags", None) or [])
                meta = dict(getattr(item, "metadata", None) or {})
                text = str(getattr(item, "text", None) or "")
                worked: bool | None = None
                if "worked:true" in tags or meta.get("remediation_worked") == "true" or "SUCCEEDED" in text:
                    worked = True
                elif "worked:false" in tags or meta.get("remediation_worked") == "false" or "FAILED" in text:
                    worked = False
                same_proj = proj_tag in tags or meta.get("project_id") == project_id
                parsed.append(
                    RecalledMemory(
                        memory_id=str(getattr(item, "id", "") or ""),
                        text=text,
                        memory_type=str(getattr(item, "type", "experience") or "experience"),
                        tags=tags,
                        metadata=meta,
                        worked=worked,
                        same_project=same_proj,
                    )
                )

            # Rank: worked=True first, same_project second, worked=False last
            parsed.sort(
                key=lambda m: (
                    0 if m.worked is True else (1 if m.worked is None else 2),
                    0 if m.same_project else 1,
                )
            )

            reflection_text: str | None = None
            if include_reflection and parsed:
                try:
                    refl = self._run_with_timeout(
                        client.reflect,
                        bank_id=bank_id,
                        query=query,
                        tags=filter_tags,
                        tags_match="any",
                        budget="low",
                    )
                    reflection_text = getattr(refl, "text", None)
                except Exception as exc:
                    logger.debug("Hindsight reflect skipped: %s", exc)

            latency = (time.monotonic() - t0) * 1000.0
            return RecallResult(
                memories=parsed,
                reflection=reflection_text,
                source="hindsight" if parsed else "empty",
                latency_ms=latency,
            )
        except Exception as exc:
            if "404" in str(exc) and "not found" in str(exc).lower():
                return RecallResult(
                    source="empty",
                    latency_ms=(time.monotonic() - t0) * 1000.0,
                )
            logger.warning("Hindsight recall(%s) failed (degrading gracefully): %s", bank_id, exc)
            return RecallResult(
                source="unavailable",
                latency_ms=(time.monotonic() - t0) * 1000.0,
                error=str(exc),
            )

    def delete_user_memory(self, user_id: str) -> None:
        """Delete everything remembered for one person. Raises if it could still be there."""
        client = self._get_client()
        if client is None:
            if self.api_key:
                raise RuntimeError("AI memory is switched off on this server, so it can't be deleted now")
            return  # never set up, so nothing was ever saved
        bank_id = self.bank_id_for(user_id=user_id)
        try:
            self._run_with_timeout(client.delete_bank, bank_id=bank_id)
        except Exception as exc:
            if getattr(exc, "status", None) != 404 and "(404)" not in str(exc):
                raise
        self._ensured_banks.discard(bank_id)

    def reset_bank(self, *, user_id: str | None = None, demo: bool = False) -> bool:
        """Delete and clear a bank (typically the dedicated demo bank)."""
        self.clear_local_metrics(demo=demo)
        client = self._get_client()
        if client is None:
            return False
        bank_id = self.bank_id_for(user_id=user_id, demo=demo)
        try:
            self._run_with_timeout(client.delete_bank, bank_id=bank_id)
            self._ensured_banks.discard(bank_id)
            return True
        except Exception as exc:
            logger.warning("Hindsight delete_bank(%s) failed: %s", bank_id, exc)
            return False

    # ------------------------------------------------------------------
    # Observability & Learning Curve helpers for UI / Demo
    # ------------------------------------------------------------------

    _metrics_lock = __import__("threading").Lock()
    _workspace_metrics: list[dict[str, Any]] = []
    _demo_metrics: list[dict[str, Any]] = []
    _last_recalled_by_project: dict[str, list[dict[str, Any]]] = {}

    def _record_local_metric(self, record: DeploymentMemoryRecord, *, demo: bool = False) -> None:
        entry = {
            "project_id": redact_memory_text(record.project_id),
            "framework": record.framework,
            "error_class": record.error_class or "DEPLOY_SUCCESS",
            "outcome": record.outcome,
            "remediation_action": redact_memory_text(record.remediation_action),
            "remediation_worked": record.remediation_worked,
            "retries": record.retries,
            "duration_sec": round(float(record.duration_sec), 2),
            "timestamp": time.time(),
        }
        with self._metrics_lock:
            target = self._demo_metrics if demo else self._workspace_metrics
            target.append(entry)
            if len(target) > 100:
                del target[:-100]

    def record_recalled_for_ui(self, project_id: str, recall_res: RecallResult) -> None:
        with self._metrics_lock:
            self._last_recalled_by_project[project_id] = [
                {
                    "memory_id": m.memory_id,
                    "text": redact_memory_text(m.text),
                    "worked": m.worked,
                    "same_project": m.same_project,
                    "tags": m.tags,
                }
                for m in recall_res.memories[:5]
            ]

    def get_learning_curve(self, *, demo: bool = False) -> list[dict[str, Any]]:
        with self._metrics_lock:
            src = self._demo_metrics if demo else self._workspace_metrics
            return [dict(item, deploy_index=idx + 1) for idx, item in enumerate(src)]

    def clear_local_metrics(self, *, demo: bool = False) -> None:
        with self._metrics_lock:
            if demo:
                self._demo_metrics.clear()
            else:
                self._workspace_metrics.clear()
            self._last_recalled_by_project.clear()

    def list_bank_memories(
        self,
        *,
        user_id: str | None = None,
        demo: bool = False,
        limit: int = 50,
    ) -> dict[str, Any]:
        """List memories from Hindsight grouped by project, with graceful fallback."""
        bank_id = self.bank_id_for(user_id=user_id, demo=demo)
        client = self._get_client()
        items: list[dict[str, Any]] = []
        source = "unavailable"
        error: str | None = self.config_problem() if client is None else None
        if client is not None:
            try:
                try:
                    resp = self._run_with_timeout(client.list_memories, bank_id=bank_id, limit=limit)
                except Exception as first_exc:
                    if "404" in str(first_exc) or "not found" in str(first_exc).lower():
                        # Bank not created yet: create it once and retry instead of reporting "unavailable".
                        if not self.ensure_bank(bank_id):
                            raise
                        resp = self._run_with_timeout(client.list_memories, bank_id=bank_id, limit=limit)
                    else:
                        raise
                raw = list(getattr(resp, "items", None) or getattr(resp, "results", None) or getattr(resp, "memories", None) or [])
                source = "hindsight"
                for m in raw:
                    tags = list(getattr(m, "tags", None) or [])
                    meta = dict(getattr(m, "metadata", None) or {})
                    text = redact_memory_text(str(getattr(m, "text", None) or getattr(m, "content", None) or ""))
                    proj = meta.get("project_id") or next((t.split(":", 1)[1] for t in tags if t.startswith("project:")), "general")
                    worked = True if ("worked:true" in tags or meta.get("remediation_worked") == "true" or "SUCCEEDED" in text) else (
                        False if ("worked:false" in tags or meta.get("remediation_worked") == "false" or "FAILED" in text) else None
                    )
                    items.append(
                        {
                            "id": str(getattr(m, "id", "") or ""),
                            "project_id": proj,
                            "text": text,
                            "tags": tags,
                            "worked": worked,
                            "type": str(getattr(m, "type", "experience") or "experience"),
                        }
                    )
            except Exception as exc:
                error = self.describe_error(exc, self.base_url)
                logger.warning("Hindsight list_memories(%s) failed: %s", bank_id, error)

        # Group by project
        grouped: dict[str, list[dict[str, Any]]] = {}
        for it in items:
            grouped.setdefault(it["project_id"], []).append(it)

        with self._metrics_lock:
            recalled_map = {k: list(v) for k, v in self._last_recalled_by_project.items()}

        return {
            "bank_id": bank_id,
            "source": source,
            "error": error,
            "total": len(items),
            "grouped": grouped,
            "recalled_by_project": recalled_map,
        }


default_memory_service = HindsightMemoryService()
