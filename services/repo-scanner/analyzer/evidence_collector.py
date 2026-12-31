"""
evidence_collector.py
---------------------
Collects raw evidence from a candidate root directory using a
progressive, cheapest-first strategy.  No classification is done here —
this module only gathers data that detectors will score.

Collection levels (executed in order, each level only if the previous
did not satisfy the caller's needs):

  Level 1 — Manifest presence   (stat only)
  Level 2 — Config file presence (stat only)
  Level 3 — Dependency names    (file read: package.json / requirements.txt / pyproject.toml)
  Level 4 — Scripts              (already read in Level 3 for package.json)
  Level 5 — Directory names      (scandir, 1–2 levels deep)
  Level 6 — Source extensions    (scandir of src/ subtree)

The full collection always runs through Level 6; Level 6 only counts
file extensions, not their contents, so it is still fast.
"""

from __future__ import annotations

import json
import re
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional


# ---------------------------------------------------------------------------
# Directories to skip unconditionally
# ---------------------------------------------------------------------------
IGNORED_DIRS: frozenset[str] = frozenset({
    ".git",
    "node_modules",
    "__pycache__",
    ".venv",
    "venv",
    "env",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".cache",
    ".turbo",
    "coverage",
    ".pytest_cache",
    "target",           # Rust / Maven
    "vendor",           # Go / PHP
})

# Manifests whose presence alone is meaningful
MANIFEST_FILES: frozenset[str] = frozenset({
    "package.json",
    "requirements.txt",
    "pyproject.toml",
    "Pipfile",
    "go.mod",
    "pom.xml",
    "build.gradle",
    "Cargo.toml",
    "composer.json",
    "Gemfile",
})

# Config files that strongly indicate a specific framework / tool
CONFIG_FILES: frozenset[str] = frozenset({
    "vite.config.js",
    "vite.config.ts",
    "next.config.js",
    "next.config.ts",
    "next.config.mjs",
    "angular.json",
    "tsconfig.json",
    "webpack.config.js",
    "webpack.config.ts",
    "nuxt.config.js",
    "nuxt.config.ts",
    "svelte.config.js",
    "remix.config.js",
    "astro.config.mjs",
    "gatsby-config.js",
    "tailwind.config.js",
    "tailwind.config.ts",
    "jest.config.js",
    "jest.config.ts",
    "babel.config.js",
})


@dataclass
class EvidenceBag:
    """
    All raw data collected from a single candidate root.
    Detectors read from this — they never touch the filesystem directly.
    """

    root: Path

    # Level 1
    manifests_present: list[str] = field(default_factory=list)

    # Level 2
    config_files_present: list[str] = field(default_factory=list)

    # Level 3 — dependencies keyed by name → version string
    dependencies: dict[str, str] = field(default_factory=dict)

    # which file the dependencies came from, e.g. "package.json"
    dependency_sources: dict[str, str] = field(default_factory=dict)

    # Level 4
    scripts: dict[str, str] = field(default_factory=dict)

    # Level 5 — relative directory paths (as strings, max depth 3)
    directories: list[str] = field(default_factory=list)

    # Level 6 — file extension → count
    extension_counts: Counter = field(default_factory=Counter)

    # extra: raw text of requirements.txt / pyproject.toml for regex fallback
    _requirements_text: Optional[str] = field(default=None, repr=False)
    _pyproject_text: Optional[str] = field(default=None, repr=False)


class EvidenceCollector:
    """
    Collects all evidence from a candidate root directory.

    Parameters
    ----------
    root : Path
        The directory to inspect (may be the repo root or a sub-root).
    max_dir_depth : int
        How many levels deep to scan for directory-pattern evidence.
    """

    def __init__(self, root: Path, max_dir_depth: int = 3) -> None:
        self.root = root
        self.max_dir_depth = max_dir_depth

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def collect(self) -> EvidenceBag:
        bag = EvidenceBag(root=self.root)

        self._collect_manifests(bag)       # Level 1
        self._collect_config_files(bag)    # Level 2
        self._collect_dependencies(bag)    # Level 3 + 4
        self._collect_directories(bag)     # Level 5
        self._collect_extensions(bag)      # Level 6

        return bag

    # ------------------------------------------------------------------
    # Level 1 — manifests
    # ------------------------------------------------------------------

    def _collect_manifests(self, bag: EvidenceBag) -> None:
        for name in MANIFEST_FILES:
            if (self.root / name).is_file():
                bag.manifests_present.append(name)

    # ------------------------------------------------------------------
    # Level 2 — config files
    # ------------------------------------------------------------------

    def _collect_config_files(self, bag: EvidenceBag) -> None:
        for name in CONFIG_FILES:
            if (self.root / name).is_file():
                bag.config_files_present.append(name)

    # ------------------------------------------------------------------
    # Level 3 + 4 — dependencies & scripts
    # ------------------------------------------------------------------

    def _collect_dependencies(self, bag: EvidenceBag) -> None:
        self._parse_package_json(bag)
        self._parse_requirements_txt(bag)
        self._parse_pyproject_toml(bag)
        self._parse_go_mod(bag)
        self._parse_cargo_toml(bag)
        self._parse_java_manifests(bag)

    def _parse_package_json(self, bag: EvidenceBag) -> None:
        pkg_path = self.root / "package.json"
        if not pkg_path.is_file():
            return
        try:
            with pkg_path.open("r", encoding="utf-8", errors="replace") as fh:
                data = json.load(fh)
        except (json.JSONDecodeError, OSError, ValueError):
            return

        source = "package.json"
        for section in ("dependencies", "devDependencies", "peerDependencies"):
            for name, version in data.get(section, {}).items():
                bag.dependencies[name] = version
                bag.dependency_sources[name] = source

        # scripts (Level 4)
        bag.scripts.update(data.get("scripts", {}))

    # ------------------------------------------------------------------
    # Encoding helper
    # ------------------------------------------------------------------

    @staticmethod
    def _read_text_safe(path) -> str:
        """
        Read a text file, automatically handling BOM-prefixed UTF-16
        (common on Windows) and falling back to latin-1 if UTF-8 fails.
        """
        raw = path.read_bytes()
        # UTF-16 LE BOM
        if raw[:2] == b"\xff\xfe":
            return raw[2:].decode("utf-16-le", errors="replace")
        # UTF-16 BE BOM
        if raw[:2] == b"\xfe\xff":
            return raw[2:].decode("utf-16-be", errors="replace")
        # UTF-8 BOM
        if raw[:3] == b"\xef\xbb\xbf":
            return raw[3:].decode("utf-8", errors="replace")
        # Default UTF-8, fall back to latin-1
        try:
            return raw.decode("utf-8")
        except UnicodeDecodeError:
            return raw.decode("latin-1", errors="replace")

    def _parse_requirements_txt(self, bag: EvidenceBag) -> None:
        req_path = self.root / "requirements.txt"
        if not req_path.is_file():
            return
        try:
            text = self._read_text_safe(req_path)
        except OSError:
            return

        bag._requirements_text = text
        source = "requirements.txt"

        for line in text.splitlines():
            # strip comments and extras
            line = line.split("#")[0].strip()
            if not line or line.startswith("-"):
                continue
            # e.g. "fastapi==0.141.1", "fastapi>=0.100", "fastapi"
            match = re.match(r"^([A-Za-z0-9_\-\.]+)", line)
            if match:
                name = match.group(1).lower()
                bag.dependencies[name] = line
                bag.dependency_sources[name] = source

    def _parse_pyproject_toml(self, bag: EvidenceBag) -> None:
        pyproject_path = self.root / "pyproject.toml"
        if not pyproject_path.is_file():
            return
        try:
            text = self._read_text_safe(pyproject_path)
        except OSError:
            return

        bag._pyproject_text = text
        source = "pyproject.toml"

        # Simple regex extraction — avoids a toml dependency
        # Matches lines like: "fastapi>=0.100", fastapi = "^0.100"
        for match in re.finditer(
            r'["\']?([A-Za-z0-9_\-\.]+)["\']?\s*[=<>!~^]', text
        ):
            name = match.group(1).lower()
            if name and not name.startswith("["):
                bag.dependencies.setdefault(name, "")
                bag.dependency_sources.setdefault(name, source)

    def _parse_go_mod(self, bag: EvidenceBag) -> None:
        go_mod = self.root / "go.mod"
        if not go_mod.is_file():
            return
        try:
            text = self._read_text_safe(go_mod)
        except OSError:
            return
        frameworks = {
            "github.com/gin-gonic/gin": "gin",
            "github.com/gofiber/fiber": "fiber",
            "github.com/labstack/echo": "echo",
            "github.com/go-chi/chi": "chi",
        }
        for mod_prefix, dep_key in frameworks.items():
            if mod_prefix in text:
                bag.dependencies[dep_key] = mod_prefix
                bag.dependency_sources[dep_key] = "go.mod"

    def _parse_cargo_toml(self, bag: EvidenceBag) -> None:
        cargo = self.root / "Cargo.toml"
        if not cargo.is_file():
            return
        try:
            text = self._read_text_safe(cargo)
        except OSError:
            return
        for crate in ("actix-web", "axum", "rocket", "warp", "tokio"):
            if re.search(rf"(?m)^\s*{re.escape(crate)}\s*=", text):
                bag.dependencies[crate] = crate
                bag.dependency_sources[crate] = "Cargo.toml"

    def _parse_java_manifests(self, bag: EvidenceBag) -> None:
        for fname in ("pom.xml", "build.gradle"):
            fpath = self.root / fname
            if not fpath.is_file():
                continue
            try:
                text = self._read_text_safe(fpath).lower()
            except OSError:
                continue
            for dep in ("spring-boot-starter-web", "quarkus", "micronaut", "ktor"):
                if dep in text:
                    bag.dependencies[dep] = dep
                    bag.dependency_sources[dep] = fname

    # ------------------------------------------------------------------
    # Level 5 — directory structure
    # ------------------------------------------------------------------

    def _collect_directories(self, bag: EvidenceBag) -> None:
        self._walk_dirs(self.root, self.root, depth=0, bag=bag)

    def _walk_dirs(
        self,
        current: Path,
        root: Path,
        depth: int,
        bag: EvidenceBag,
    ) -> None:
        if depth > self.max_dir_depth:
            return
        try:
            entries = list(current.iterdir())
        except PermissionError:
            return

        for entry in entries:
            if not entry.is_dir():
                continue
            if entry.name in IGNORED_DIRS:
                continue

            relative = str(entry.relative_to(root))
            bag.directories.append(relative)
            self._walk_dirs(entry, root, depth + 1, bag)

    # ------------------------------------------------------------------
    # Level 6 — source file extensions
    # ------------------------------------------------------------------

    def _collect_extensions(self, bag: EvidenceBag) -> None:
        self._scan_extensions(self.root, self.root, depth=0, bag=bag)

    def _scan_extensions(
        self,
        current: Path,
        root: Path,
        depth: int,
        bag: EvidenceBag,
    ) -> None:
        if depth > self.max_dir_depth:
            return
        try:
            entries = list(current.iterdir())
        except PermissionError:
            return

        for entry in entries:
            if entry.is_dir():
                if entry.name not in IGNORED_DIRS:
                    self._scan_extensions(entry, root, depth + 1, bag)
            elif entry.is_file() and entry.suffix:
                bag.extension_counts[entry.suffix.lower()] += 1
