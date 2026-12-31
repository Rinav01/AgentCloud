"""
guardrails/secret_redactor.py
-----------------------------
Centralized secret-scanning and redaction engine for AgentCloud.
Scans and redacts credentials, API keys, tokens, and private keys from
logs, command outputs, git diffs, agent traces, and client responses.
"""

from __future__ import annotations

import re
from typing import Any

# Standardized regex patterns for credential detection
SECRET_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    (
        "GITHUB_TOKEN",
        re.compile(r"\b(gh[pousr]_[A-Za-z0-9_]{16,}|x-access-token:[^@\s/]+)\b"),
    ),
    (
        "GOOGLE_API_KEY",
        re.compile(r"\bAIza[0-9A-Za-z\-_]{35}\b"),
    ),
    (
        "OPENAI_API_KEY",
        re.compile(r"\bsk-(?:proj-)?[A-Za-z0-9_\-]{32,}\b"),
    ),
    (
        "ANTHROPIC_API_KEY",
        re.compile(r"\bsk-ant-[A-Za-z0-9_\-]{32,}\b"),
    ),
    (
        "AWS_KEY_ID",
        re.compile(r"\b(?:AKIA|ABIA|ACCA|ASIA)[0-9A-Z]{16}\b"),
    ),
    (
        "DATABASE_URI",
        re.compile(
            r"\b(?:postgresql(?:\+[a-z0-9_]+)?|mysql|redis|mongodb):\/\/[A-Za-z0-9_\.\-]+:([^@\s]+)@[A-Za-z0-9_\.\-]+(?::\d+)?(?:\/[^\s\"\'<>]*)?",
            re.IGNORECASE,
        ),
    ),
    (
        "PRIVATE_KEY_BLOCK",
        re.compile(
            r"-----BEGIN [A-Z0-9 ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]+PRIVATE KEY-----"
        ),
    ),
    (
        "JWT_TOKEN",
        re.compile(
            r"\beyJ[A-Za-z0-9-_=]{10,}\.[A-Za-z0-9-_=]{10,}\.[A-Za-z0-9-_.+/=]{10,}\b"
        ),
    ),
]


class SecretRedactor:
    """Thread-safe engine for scrubbing secrets from strings and data structures."""

    def __init__(self, custom_patterns: list[tuple[str, re.Pattern[str]]] | None = None) -> None:
        self.patterns = custom_patterns or SECRET_PATTERNS

    def redact(self, text: str | None) -> str:
        """Scan and replace all recognized secret patterns with [REDACTED]."""
        if not text or not isinstance(text, str):
            return text or ""

        redacted = text
        for name, pattern in self.patterns:
            if name == "DATABASE_URI":
                # Only redact the password portion of the URI
                redacted = pattern.sub(
                    lambda m: m.group(0).replace(f":{m.group(1)}@", ":[REDACTED]@"),
                    redacted,
                )
            elif name == "PRIVATE_KEY_BLOCK":
                redacted = pattern.sub("[REDACTED_PRIVATE_KEY]", redacted)
            else:
                redacted = pattern.sub(f"[REDACTED_{name}]", redacted)

        return redacted

    def redact_data(self, data: Any) -> Any:
        """Recursively redact strings in dictionaries, lists, or primitive objects."""
        if isinstance(data, str):
            return self.redact(data)
        if isinstance(data, dict):
            return {k: self.redact_data(v) for k, v in data.items()}
        if isinstance(data, list):
            return [self.redact_data(item) for item in data]
        if isinstance(data, tuple):
            return tuple(self.redact_data(item) for item in data)
        return data


# Default singleton instance
default_redactor = SecretRedactor()


def scrub_secrets(text: str | None) -> str:
    """Convenience helper mimicking scrub() but with full secret protection."""
    return default_redactor.redact(text)

