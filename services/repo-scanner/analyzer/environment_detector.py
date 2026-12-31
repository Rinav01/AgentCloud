"""
environment_detector.py
-----------------------
Scans for environment variable declarations across:
  - .env, .env.example, .env.sample  (KEY=VALUE lines)
  - Inline os.getenv() / process.env calls in source files (regex scan)
  - docker-compose.yml environment sections (regex scan)

Classifies each variable by:
  - Category  : "database" | "auth" | "api_key" | "config" | "service_url"
  - Secret    : True if the key name implies a secret (password, token, key, secret)
  - Provided  : True if it appears in a non-example .env file
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional


# ---------------------------------------------------------------------------
# Patterns
# ---------------------------------------------------------------------------

_ENV_LINE_RE = re.compile(r"^([A-Z][A-Z0-9_]{0,99})[ \t]*=[ \t]*(.*)$", re.MULTILINE)

# Source-code inline references
_PYTHON_GETENV_RE = re.compile(r'os\.(?:getenv|environ\.get)\s*\(\s*["\']([A-Z][A-Z0-9_]{0,99})["\']')
_NODE_PROCESSENV_RE = re.compile(r'process\.env\.([A-Z][A-Z0-9_]{0,99})')
_NODE_PROCESSENV_BRACKET_RE = re.compile(r'process\.env\s*\[\s*["\']([A-Z][A-Z0-9_]{0,99})["\']')

# Docker-compose environment lines
_COMPOSE_ENV_RE = re.compile(r"^\s{4,}-?\s*([A-Z][A-Z0-9_]{0,99})(?:\s*=\s*(.*))?$", re.MULTILINE)

# Secret-looking patterns in key names
_SECRET_KEYWORDS = frozenset({
    "password", "passwd", "secret", "token", "key", "apikey", "api_key",
    "auth", "credential", "private", "cert", "jwt", "oauth",
    "access_key", "access_secret",
})

_AUTO_GENERATED_SECRET_RE = re.compile(
    r"^(SESSION_SECRET|NEXTAUTH_SECRET|AUTH_SECRET|JWT_SECRET|JWT_SECRET_KEY|"
    r"(?:FLASK|DJANGO)_SECRET_KEY|SECRET_KEY|APP_SECRET(?:_KEY)?|"
    r"(?:COOKIE|CSRF)_SECRET|ENCRYPTION_KEY|SECRETS_ENCRYPTION_KEY|WEBHOOK_SECRET)$",
    re.IGNORECASE,
)

# Category rules  (checked in order against the lowercase key name)
_CATEGORY_RULES: list[tuple[re.Pattern, str]] = [
    (re.compile(r"database_url|db_url|db_host|db_port|db_name|db_user|db_pass|postgres|mysql|mongo|redis"), "database"),
    (re.compile(r"jwt|oauth|auth|session|cookie|csrf|firebase|supabase"), "auth"),
    (re.compile(r"api_key|apikey|token|secret_key|secret|private_key"), "api_key"),
    (re.compile(r"_url$|_host$|_port$|_endpoint$|_addr$"), "service_url"),
]

# Files to skip during inline scanning
_SOURCE_SCAN_EXCLUDES = frozenset({
    "node_modules", ".venv", "venv", "env", ".git",
    "dist", "build", ".next", ".nuxt", "__pycache__",
    "coverage", ".pytest_cache", "target", "vendor",
    "tests", "test", "__tests__", "e2e", "scripts",
    "playwright-report", "test-results", ".playwright",
})

_TEST_FILE_RE = re.compile(
    r"(?:\.(?:test|spec)\.[a-z0-9]+$|"
    r"^(?:playwright|vitest|jest|cypress)\.config\.|"
    r"^global[-_]setup\.)",
    re.IGNORECASE,
)

# Standard runtime/platform-injected environment keys that should never be flagged as missing user secrets
_IGNORED_RUNTIME_ENV_KEYS = frozenset({
    "NODE_ENV",
    "NEXT_RUNTIME",
    "PORT",
    "HOST",
    "HOSTNAME",
    "PWD",
    "HOME",
    "PATH",
    "CI",
    "TZ",
    "TERM",
    "npm_package_version",
})

_SOURCE_EXTENSIONS = frozenset({".py", ".js", ".ts", ".jsx", ".tsx", ".mjs", ".cjs"})


# ---------------------------------------------------------------------------
# Result dataclasses
# ---------------------------------------------------------------------------

@dataclass
class EnvVariable:
    key: str
    category: str = "config"
    secret: bool = False
    auto_generatable: bool = False
    provided: bool = False          # Found in an actual .env (not just .env.example)
    default: Optional[str] = None   # Value from .env.example or inline default
    sources: list[str] = field(default_factory=list)  # where it was found


@dataclass
class EnvironmentDetectionResult:
    files: list[str] = field(default_factory=list)          # .env files found
    has_example: bool = False                               # .env.example present
    required_variables: list[EnvVariable] = field(default_factory=list)
    missing_secrets: list[str] = field(default_factory=list)  # user-required secret vars not provided
    auto_generated_secrets: list[str] = field(default_factory=list)  # internal signing/session secrets


# ---------------------------------------------------------------------------
# Detector
# ---------------------------------------------------------------------------

class EnvironmentDetector:
    """
    Scans a repository root for environment variable declarations.

    Parameters
    ----------
    repo_root : Path
        Absolute path to the repository root (inside the sandbox).
    max_inline_depth : int
        How deep to recurse for inline process.env / os.getenv scanning.
    """

    def __init__(self, repo_root: Path, max_inline_depth: int = 5) -> None:
        self.repo_root = repo_root
        self.max_inline_depth = max_inline_depth

    def detect(self) -> EnvironmentDetectionResult:
        result = EnvironmentDetectionResult()
        all_vars: dict[str, EnvVariable] = {}

        # 1. Parse .env files
        for env_file_name in (".env", ".env.example", ".env.sample",
                              ".env.local", ".env.production", ".env.staging"):
            path = self.repo_root / env_file_name
            if path.is_file():
                is_example = "example" in env_file_name or "sample" in env_file_name
                result.files.append(env_file_name)
                if is_example:
                    result.has_example = True
                self._parse_env_file(path, env_file_name, is_example, all_vars)

        # 2. Scan source files for inline references
        self._scan_source_files(all_vars)

        # 3. Scan docker-compose for environment sections
        self._scan_compose_files(all_vars)

        # 4. Finalise: separate user-owned missing secrets from auto-generatable internal secrets
        result.required_variables = sorted(all_vars.values(), key=lambda v: v.key)
        result.auto_generated_secrets = [
            v.key for v in result.required_variables
            if v.auto_generatable and not v.provided
        ]
        result.missing_secrets = [
            v.key for v in result.required_variables
            if v.secret and not v.auto_generatable and not v.provided
        ]

        return result

    # ------------------------------------------------------------------
    # .env file parsing
    # ------------------------------------------------------------------

    def _parse_env_file(
        self,
        path: Path,
        source_name: str,
        is_example: bool,
        all_vars: dict[str, EnvVariable],
    ) -> None:
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            return

        for match in _ENV_LINE_RE.finditer(text):
            key = match.group(1)
            if key in _IGNORED_RUNTIME_ENV_KEYS:
                continue
            value = (match.group(2) or "").strip().strip('"').strip("'")

            var = all_vars.setdefault(key, EnvVariable(key=key))
            if source_name not in var.sources:
                var.sources.append(source_name)

            if not is_example and value:
                var.provided = True
            elif not var.default and value:
                var.default = value

            # Classify on first encounter
            if var.category == "config":
                var.category = self._classify_category(key)
            var.secret = var.secret or self._is_secret(key)
            var.auto_generatable = var.auto_generatable or self._is_auto_generatable(key)

    # ------------------------------------------------------------------
    # Inline source scanning
    # ------------------------------------------------------------------

    def _scan_source_files(self, all_vars: dict[str, EnvVariable]) -> None:
        self._walk_source(self.repo_root, depth=0, all_vars=all_vars)

    def _walk_source(self, directory: Path, depth: int, all_vars: dict[str, EnvVariable]) -> None:
        if depth > self.max_inline_depth:
            return
        try:
            entries = list(directory.iterdir())
        except (PermissionError, OSError):
            return

        for entry in entries:
            if entry.is_dir():
                if entry.name.lower() not in _SOURCE_SCAN_EXCLUDES:
                    self._walk_source(entry, depth + 1, all_vars)
            elif entry.is_file() and entry.suffix.lower() in _SOURCE_EXTENSIONS:
                if _TEST_FILE_RE.search(entry.name):
                    continue
                self._parse_source_file(entry, all_vars)

    def _parse_source_file(self, path: Path, all_vars: dict[str, EnvVariable]) -> None:
        if _TEST_FILE_RE.search(path.name):
            return
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            return

        source_name = str(path.relative_to(self.repo_root)).replace("\\", "/")

        for pattern in (_PYTHON_GETENV_RE, _NODE_PROCESSENV_RE, _NODE_PROCESSENV_BRACKET_RE):
            for match in pattern.finditer(text):
                key = match.group(1)
                if key in _IGNORED_RUNTIME_ENV_KEYS:
                    continue
                var = all_vars.setdefault(key, EnvVariable(key=key))
                if source_name not in var.sources:
                    var.sources.append(source_name)
                if var.category == "config":
                    var.category = self._classify_category(key)
                var.secret = var.secret or self._is_secret(key)
                var.auto_generatable = var.auto_generatable or self._is_auto_generatable(key)

    # ------------------------------------------------------------------
    # Docker-compose scanning
    # ------------------------------------------------------------------

    def _scan_compose_files(self, all_vars: dict[str, EnvVariable]) -> None:
        for name in ("docker-compose.yml", "docker-compose.yaml",
                     "compose.yml", "compose.yaml"):
            path = self.repo_root / name
            if path.is_file():
                self._parse_compose_file(path, all_vars)

    def _parse_compose_file(self, path: Path, all_vars: dict[str, EnvVariable]) -> None:
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            return

        source_name = path.name
        for match in _COMPOSE_ENV_RE.finditer(text):
            key = match.group(1)
            value = (match.group(2) or "").strip()
            # Skip keys that look like YAML structure words or platform runtime vars
            if key in _IGNORED_RUNTIME_ENV_KEYS or key.lower() in ("environment", "volumes", "services", "networks", "ports"):
                continue
            var = all_vars.setdefault(key, EnvVariable(key=key))
            if source_name not in var.sources:
                var.sources.append(source_name)
            if var.category == "config":
                var.category = self._classify_category(key)
            var.secret = var.secret or self._is_secret(key)
            var.auto_generatable = var.auto_generatable or self._is_auto_generatable(key)
            if not var.default and value and "${" not in value:
                var.default = value

    # ------------------------------------------------------------------
    # Classification helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _classify_category(key: str) -> str:
        lower = key.lower()
        for pattern, category in _CATEGORY_RULES:
            if pattern.search(lower):
                return category
        return "config"

    @staticmethod
    def _is_secret(key: str) -> bool:
        lower = key.lower()
        return any(kw in lower for kw in _SECRET_KEYWORDS)

    @staticmethod
    def _is_auto_generatable(key: str) -> bool:
        return bool(_AUTO_GENERATED_SECRET_RE.match(key.strip()))
