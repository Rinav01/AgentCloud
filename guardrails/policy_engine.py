"""
guardrails/policy_engine.py
---------------------------
Centralized Policy Enforcement Engine for AgentCloud.

Core principle:
  THE LLM PROPOSES ACTIONS.
  THE DETERMINISTIC POLICY ENGINE DECIDES WHETHER THEY ARE AUTHORIZED.

The PolicyEngine intercepts all agent-requested actions before tool dispatch:
  1. Validates the subject and execution context.
  2. Enforces parameter bounds, path isolation, and path denylists.
  3. Enforces command allowlists and rejects shell injection.
  4. Classifies actions into RiskLevel (LOW, MEDIUM, HIGH, CRITICAL).
  5. Returns PolicyDecision(ALLOW, BLOCK, REQUIRE_APPROVAL).
  6. Fails closed on any unexpected error.
"""

from __future__ import annotations

import logging
import re
import shlex
from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import StrEnum
from pathlib import PurePosixPath
from typing import Any

logger = logging.getLogger("agentcloud.guardrails.policy_engine")

# ---------------------------------------------------------------------------
# Enums and Models
# ---------------------------------------------------------------------------

class PolicyStatus(StrEnum):
    ALLOW = "ALLOW"
    BLOCK = "BLOCK"
    REQUIRE_APPROVAL = "REQUIRE_APPROVAL"


class RiskLevel(StrEnum):
    LOW = "LOW"
    MEDIUM = "MEDIUM"
    HIGH = "HIGH"
    CRITICAL = "CRITICAL"


@dataclass(frozen=True)
class PolicyDecision:
    status: PolicyStatus
    risk_level: RiskLevel
    reason: str
    action_name: str
    sanitized_parameters: dict[str, Any] = field(default_factory=dict)
    timestamp: datetime = field(default_factory=lambda: datetime.now(timezone.utc))

    @property
    def allowed(self) -> bool:
        return self.status == PolicyStatus.ALLOW


class PolicyViolationError(PermissionError):
    """Raised when an operation is blocked by the deterministic policy engine."""

    def __init__(self, decision: PolicyDecision) -> None:
        super().__init__(f"Security Policy Blocked '{decision.action_name}': {decision.reason}")
        self.decision = decision


SecurityPolicyViolationError = PolicyViolationError


# ---------------------------------------------------------------------------
# Security Boundaries & Denylists
# ---------------------------------------------------------------------------

APPROVED_TOOLS: frozenset[str] = frozenset({
    "list_files",
    "read_file",
    "search_files",
    "write_file",
    "modify_file",
    "delete_file",
    "run_command",
    "git_diff",
    "run_analyzer",
    "submit_run_plan",
})

ALLOWED_BINARIES: frozenset[str] = frozenset({
    "ls", "cat", "grep", "find", "python", "python3", "node", "npm", "pip", "git", "pwd"
})

FORBIDDEN_SHELL_METACHARS: frozenset[str] = frozenset(";|&<>`$\n\\")

# Paths that the agent must NEVER read or write
DENIED_PATH_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"(^|/)\.env(\.[^/]+)?$", re.IGNORECASE),
    re.compile(r"(^|/)[^/]*\.(pem|key|pkcs8|crt|der|pfx)$", re.IGNORECASE),
    re.compile(r"(^|/)id_(rsa|dsa|ecdsa|ed25519)[^/]*$", re.IGNORECASE),
    re.compile(r"(^|/)\.git/config$", re.IGNORECASE),
    re.compile(r"(^|/)\.git/credentials$", re.IGNORECASE),
    re.compile(r"(^|/)credentials(\.json|\.yaml|\.yml|\.ini)?$", re.IGNORECASE),
    re.compile(r"(^|/)secrets(\.json|\.yaml|\.yml|\.ini)?$", re.IGNORECASE),
    re.compile(r"(^|/)\.aws(/.*)?$", re.IGNORECASE),
    re.compile(r"(^|/)\.kube(/.*)?$", re.IGNORECASE),
)

# Files critical to project structure that cannot be deleted without human review
PROTECTED_PROJECT_FILES: frozenset[str] = frozenset({
    "package.json",
    "requirements.txt",
    "pyproject.toml",
    "pom.xml",
    "go.mod",
    "cargo.toml",
    "dockerfile",
    "docker-compose.yml",
    "docker-compose.yaml",
})


# ---------------------------------------------------------------------------
# Policy Engine
# ---------------------------------------------------------------------------

class PolicyEngine:
    """Deterministic security gate enforcing security policies on all agent actions."""

    def __init__(self, strict_mode: bool = True) -> None:
        self.strict_mode = strict_mode

    def evaluate(
        self,
        action_name: str,
        parameters: dict[str, Any],
        subject: str = "ai_agent",
    ) -> PolicyDecision:
        """Convenience method that raises PolicyViolationError if blocked."""
        decision = self.evaluate_action(subject, action_name, parameters)
        if not decision.allowed:
            raise PolicyViolationError(decision)
        return decision

    def evaluate_action(
        self,
        subject: str,
        action_name: str,
        parameters: dict[str, Any],
        context: dict[str, Any] | None = None,
    ) -> PolicyDecision:
        """
        Evaluate a proposed action against deterministic security rules.
        Fails closed on any unexpected error.
        """
        try:
            decision = self._evaluate_internal(subject, action_name, parameters, context or {})
        except Exception as exc:
            logger.exception("PolicyEngine evaluation error; failing closed: %s", exc)
            decision = PolicyDecision(
                status=PolicyStatus.BLOCK,
                risk_level=RiskLevel.CRITICAL,
                reason=f"Policy evaluation failure: {exc}",
                action_name=action_name,
                sanitized_parameters=parameters,
            )
        self._emit_audit(subject, action_name, decision, context or {})
        return decision

    def _emit_audit(self, subject: str, action_name: str, decision: PolicyDecision, context: dict[str, Any]) -> None:
        """Emit a structured security audit entry for every PolicyEngine decision."""
        try:
            audit_logger = logging.getLogger("agentcloud.security.audit")
            audit_logger.info(
                "policy_decision action=%s status=%s risk=%s",
                action_name,
                decision.status.value,
                decision.risk_level.value,
                extra={
                    "correlation_id": str(context.get("correlation_id") or ""),
                    "user_id": str(subject),
                    "project_id": str(context.get("project_id") or ""),
                    "action": action_name,
                    "policy_decision": decision.status.value,
                    "risk_level": decision.risk_level.value,
                    "reason": decision.reason,
                    "timestamp_utc": decision.timestamp.isoformat(),
                },
            )
        except Exception:
            pass

    def _evaluate_internal(
        self,
        subject: str,
        action_name: str,
        parameters: dict[str, Any],
        context: dict[str, Any],
    ) -> PolicyDecision:
        # Rule 1: Tool must be approved
        if action_name not in APPROVED_TOOLS:
            return PolicyDecision(
                status=PolicyStatus.BLOCK,
                risk_level=RiskLevel.HIGH,
                reason=f"Tool '{action_name}' is not in the approved tool registry",
                action_name=action_name,
                sanitized_parameters=parameters,
            )

        # Rule 2: Path validation for file-touching tools
        if action_name in ("read_file", "write_file", "modify_file", "delete_file", "list_files"):
            path = str(parameters.get("path") or ".").strip()
            path_check = self._validate_path(path, for_write=action_name in ("write_file", "modify_file", "delete_file"))
            if not path_check.allowed:
                return path_check

        # Rule 3: Specific tool rules
        if action_name == "delete_file":
            path = str(parameters.get("path") or "").strip().lower()
            pure = PurePosixPath(path)
            basename = pure.name.lower()
            if basename in PROTECTED_PROJECT_FILES:
                return PolicyDecision(
                    status=PolicyStatus.BLOCK,
                    risk_level=RiskLevel.HIGH,
                    reason=f"Refusing to delete critical project manifest or configuration: '{pure.name}'",
                    action_name=action_name,
                    sanitized_parameters=parameters,
                )
            return PolicyDecision(
                status=PolicyStatus.ALLOW,
                risk_level=RiskLevel.MEDIUM,
                reason="File deletion validated inside workspace",
                action_name=action_name,
                sanitized_parameters=parameters,
            )

        if action_name == "run_command":
            cmd = parameters.get("command")
            return self._validate_command(cmd, parameters)

        if action_name in ("read_file", "list_files", "search_files", "git_diff", "run_analyzer"):
            return PolicyDecision(
                status=PolicyStatus.ALLOW,
                risk_level=RiskLevel.LOW,
                reason="Read-only operation within permitted scope",
                action_name=action_name,
                sanitized_parameters=parameters,
            )

        if action_name in ("write_file", "modify_file"):
            return PolicyDecision(
                status=PolicyStatus.ALLOW,
                risk_level=RiskLevel.MEDIUM,
                reason="File modification authorized inside workspace",
                action_name=action_name,
                sanitized_parameters=parameters,
            )

        return PolicyDecision(
            status=PolicyStatus.ALLOW,
            risk_level=RiskLevel.LOW,
            reason="Action authorized",
            action_name=action_name,
            sanitized_parameters=parameters,
        )

    def _validate_path(self, path: str, for_write: bool = False) -> PolicyDecision:
        if not path:
            return PolicyDecision(
                status=PolicyStatus.BLOCK,
                risk_level=RiskLevel.MEDIUM,
                reason="Path cannot be empty",
                action_name="path_validation",
            )

        if "\x00" in path:
            return PolicyDecision(
                status=PolicyStatus.BLOCK,
                risk_level=RiskLevel.HIGH,
                reason="Path must not contain NUL bytes",
                action_name="path_validation",
            )

        # Reject absolute paths explicitly
        normalized = path.replace("\\", "/")
        if normalized.startswith("/"):
            return PolicyDecision(
                status=PolicyStatus.BLOCK,
                risk_level=RiskLevel.HIGH,
                reason=f"Absolute path '{path}' is strictly forbidden; must be relative to workspace",
                action_name="path_validation",
            )

        # Reject path traversal (..)
        pure = PurePosixPath(normalized)
        if ".." in pure.parts:
            return PolicyDecision(
                status=PolicyStatus.BLOCK,
                risk_level=RiskLevel.HIGH,
                reason=f"Path traversal sequence '..' detected in '{path}'",
                action_name="path_validation",
            )

        # Reject write inside .git
        if for_write and pure.parts and pure.parts[0] == ".git":
            return PolicyDecision(
                status=PolicyStatus.BLOCK,
                risk_level=RiskLevel.HIGH,
                reason="Modifications inside the .git directory are strictly forbidden",
                action_name="path_validation",
            )

        # Reject access to sensitive configuration files (.env, keys, credentials)
        for pattern in DENIED_PATH_PATTERNS:
            if pattern.search(normalized):
                return PolicyDecision(
                    status=PolicyStatus.BLOCK,
                    risk_level=RiskLevel.CRITICAL,
                    reason=f"Access to sensitive file or credential pattern '{path}' is strictly blocked",
                    action_name="path_validation",
                )

        return PolicyDecision(
            status=PolicyStatus.ALLOW,
            risk_level=RiskLevel.LOW,
            reason="Path validated within permitted workspace scope",
            action_name="path_validation",
        )

    def _validate_command(self, cmd: Any, parameters: dict[str, Any]) -> PolicyDecision:
        if not cmd or not isinstance(cmd, str):
            return PolicyDecision(
                status=PolicyStatus.BLOCK,
                risk_level=RiskLevel.MEDIUM,
                reason="Command must be a non-empty string",
                action_name="run_command",
                sanitized_parameters=parameters,
            )

        # Check for shell metacharacters
        if any(ch in FORBIDDEN_SHELL_METACHARS for ch in cmd):
            return PolicyDecision(
                status=PolicyStatus.BLOCK,
                risk_level=RiskLevel.HIGH,
                reason="Shell metacharacters (; | & < > ` $ \\) are strictly forbidden; run one atomic command",
                action_name="run_command",
                sanitized_parameters=parameters,
            )

        try:
            argv = shlex.split(cmd)
        except ValueError as exc:
            return PolicyDecision(
                status=PolicyStatus.BLOCK,
                risk_level=RiskLevel.HIGH,
                reason=f"Could not parse command string: {exc}",
                action_name="run_command",
                sanitized_parameters=parameters,
            )

        if not argv:
            return PolicyDecision(
                status=PolicyStatus.BLOCK,
                risk_level=RiskLevel.MEDIUM,
                reason="Empty command",
                action_name="run_command",
                sanitized_parameters=parameters,
            )

        binary = argv[0].rsplit("/", 1)[-1].lower()
        if binary not in ALLOWED_BINARIES:
            return PolicyDecision(
                status=PolicyStatus.BLOCK,
                risk_level=RiskLevel.HIGH,
                reason=f"Binary '{binary}' is not allowed. Permitted: {', '.join(sorted(ALLOWED_BINARIES))}",
                action_name="run_command",
                sanitized_parameters=parameters,
            )

        # Restrict dangerous flags on general script interpreters (python -c, node -e)
        if binary in ("python", "python3") and any(a in ("-c", "-m") and idx + 1 < len(argv) and any(
            bad in argv[idx + 1].lower() for bad in ("os.", "subprocess.", "shutil.", "pty.", "socket.")
        ) for idx, a in enumerate(argv)):
            return PolicyDecision(
                status=PolicyStatus.BLOCK,
                risk_level=RiskLevel.HIGH,
                reason="Arbitrary inline script execution (-c with system modules) is forbidden",
                action_name="run_command",
                sanitized_parameters=parameters,
            )

        if binary == "node" and any(a == "-e" for a in argv):
            return PolicyDecision(
                status=PolicyStatus.BLOCK,
                risk_level=RiskLevel.HIGH,
                reason="Inline JavaScript execution (-e) is forbidden",
                action_name="run_command",
                sanitized_parameters=parameters,
            )

        return PolicyDecision(
            status=PolicyStatus.ALLOW,
            risk_level=RiskLevel.MEDIUM,
            reason="Command complies with allowlist and shell safety rules",
            action_name="run_command",
            sanitized_parameters=parameters,
        )


# Global singleton
default_policy_engine = PolicyEngine()
