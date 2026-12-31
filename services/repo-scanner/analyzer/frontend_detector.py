"""
frontend_detector.py
--------------------
Score-based frontend component detector.

Takes a pre-built EvidenceBag for a single candidate root and returns a
ComponentDetectionResult if the accumulated score meets the detection
threshold, or None otherwise.

Signal weights are calibrated so that:
  - A single high-confidence dependency (react, vue, etc.)  alone
    exceeds the threshold → score 5, threshold 5.
  - A config file alone is not enough (threshold 5, max config weight 4).
  - Multiple weaker signals can combine to cross the threshold.

This ensures we don't false-positive on repos that happen to have a
frontend dependency installed in a backend project (e.g. a Jinja2 app
that also installs some chart.js via a CDN reference in package.json).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

from analyzer.evidence import DetectionEvidence
from analyzer.evidence_collector import EvidenceBag


# ---------------------------------------------------------------------------
# Signal table
# ---------------------------------------------------------------------------
# Each entry: (signal_type, value) → weight
# signal_type must match a category name used in evidence collection.

FRONTEND_SIGNALS: dict[tuple[str, str], float] = {
    # --- framework dependencies (strongest signal) ---
    ("dependency", "react"):            5.0,
    ("dependency", "react-dom"):        3.0,
    ("dependency", "next"):             5.0,
    ("dependency", "vue"):              5.0,
    ("dependency", "@angular/core"):    5.0,
    ("dependency", "svelte"):           5.0,
    ("dependency", "solid-js"):         5.0,
    ("dependency", "preact"):           4.0,
    ("dependency", "gatsby"):           5.0,
    ("dependency", "remix"):            5.0,
    ("dependency", "astro"):            4.0,
    ("dependency", "nuxt"):             5.0,
    ("dependency", "lit"):              3.0,
    ("dependency", "ember-cli"):        5.0,
    ("dependency", "@remix-run/react"): 5.0,

    # --- build / dev tools that strongly indicate a frontend project ---
    ("dependency", "vite"):             3.0,
    ("dependency", "webpack"):          2.0,
    ("dependency", "parcel"):           2.0,
    ("dependency", "rollup"):           1.5,
    ("dependency", "esbuild"):          1.0,
    ("dependency", "create-react-app"): 3.0,

    # --- config files ---
    ("config_file", "vite.config.js"):   3.0,
    ("config_file", "vite.config.ts"):   3.0,
    ("config_file", "next.config.js"):   4.0,
    ("config_file", "next.config.ts"):   4.0,
    ("config_file", "next.config.mjs"):  4.0,
    ("config_file", "angular.json"):     4.0,
    ("config_file", "webpack.config.js"):2.0,
    ("config_file", "webpack.config.ts"):2.0,
    ("config_file", "nuxt.config.js"):   4.0,
    ("config_file", "nuxt.config.ts"):   4.0,
    ("config_file", "svelte.config.js"): 4.0,
    ("config_file", "remix.config.js"):  4.0,
    ("config_file", "astro.config.mjs"): 4.0,
    ("config_file", "gatsby-config.js"): 4.0,

    # --- directory patterns ---
    ("directory", "src/components"):     1.0,
    ("directory", "components"):         0.5,
    ("directory", "src/pages"):          1.0,
    ("directory", "pages"):              0.5,
    ("directory", "public"):             0.5,
    ("directory", "static"):             0.5,
    ("directory", "assets"):             0.3,

    # --- source extensions ---
    ("extension", ".jsx"):               2.0,
    ("extension", ".tsx"):               2.0,
    ("extension", ".vue"):               2.5,
    ("extension", ".svelte"):            2.5,
}

# Framework name lookup: dependency → display name
FRAMEWORK_NAMES: dict[str, str] = {
    "react":              "React",
    "next":               "Next.js",
    "vue":                "Vue",
    "@angular/core":      "Angular",
    "svelte":             "Svelte",
    "solid-js":           "Solid",
    "preact":             "Preact",
    "gatsby":             "Gatsby",
    "remix":              "Remix",
    "@remix-run/react":   "Remix",
    "astro":              "Astro",
    "nuxt":               "Nuxt",
    "lit":                "Lit",
    "ember-cli":          "Ember",
}

FRONTEND_THRESHOLD: float = 5.0


# ---------------------------------------------------------------------------
# Result type
# ---------------------------------------------------------------------------

@dataclass
class ComponentDetectionResult:
    """Scored detection result for a single component type in a root."""

    component_type: str               # "frontend" | "backend" | ...
    root: str                         # relative path, "." for repo root
    score: float
    confidence: float                 # 0.0 – 1.0
    framework: Optional[str]
    package_manager: Optional[str]
    build_command: Optional[str]
    start_command: Optional[str]
    port: Optional[int]
    evidence: list[DetectionEvidence] = field(default_factory=list)


# ---------------------------------------------------------------------------
# Detector
# ---------------------------------------------------------------------------

class FrontendDetector:
    """
    Scores an EvidenceBag for frontend signals.

    Returns a ComponentDetectionResult if the score meets the threshold,
    or None if this root should not be classified as frontend.
    """

    def __init__(self, bag: EvidenceBag) -> None:
        self.bag = bag

    def detect(self) -> Optional[ComponentDetectionResult]:
        collected: list[DetectionEvidence] = []
        score: float = 0.0

        score, collected = self._score_dependencies(score, collected)
        score, collected = self._score_config_files(score, collected)
        score, collected = self._score_directories(score, collected)
        score, collected = self._score_extensions(score, collected)

        if score < FRONTEND_THRESHOLD:
            return None

        confidence = min(score / (FRONTEND_THRESHOLD * 2.0), 1.0)
        framework = self._detect_framework()
        package_manager = self._detect_package_manager()
        build_cmd = self.bag.scripts.get("build")
        start_cmd = (
            self.bag.scripts.get("start")
            or self.bag.scripts.get("serve")
            or self.bag.scripts.get("preview")
            or self.bag.scripts.get("dev")
        )
        if framework and framework.lower() in {"next.js", "nextjs", "next"}:
            if start_cmd and "next dev" in start_cmd.lower() and not self.bag.scripts.get("start"):
                start_cmd = "next start"

        detected_port = self._detect_port(framework, start_cmd)

        return ComponentDetectionResult(
            component_type="frontend",
            root=str(self.bag.root),
            score=round(score, 2),
            confidence=round(confidence, 3),
            framework=framework,
            package_manager=package_manager,
            build_command=build_cmd,
            start_command=start_cmd,
            port=detected_port,
            evidence=collected,
        )

    @staticmethod
    def _detect_port(framework: Optional[str], start_cmd: Optional[str]) -> int:
        if start_cmd:
            import re as _re
            match = _re.search(r"(?:--port|-p|PORT=)\s*(\d{2,5})", start_cmd)
            if match:
                port_val = int(match.group(1))
                if 1 <= port_val <= 65535:
                    return port_val
        fw = (framework or "").lower()
        if "vite" in fw:
            return 5173
        if "angular" in fw:
            return 4200
        if "astro" in fw:
            return 4321
        if "gatsby" in fw:
            return 8000
        return 3000

    # ------------------------------------------------------------------
    # Scoring helpers
    # ------------------------------------------------------------------

    def _score_dependencies(
        self,
        score: float,
        collected: list[DetectionEvidence],
    ) -> tuple[float, list[DetectionEvidence]]:
        for dep_name in self.bag.dependencies:
            key = ("dependency", dep_name)
            weight = FRONTEND_SIGNALS.get(key)
            if weight:
                source = self.bag.dependency_sources.get(dep_name, "package.json")
                collected.append(
                    DetectionEvidence(
                        signal="dependency",
                        value=dep_name,
                        weight=weight,
                        source=source,
                    )
                )
                score += weight
        return score, collected

    def _score_config_files(
        self,
        score: float,
        collected: list[DetectionEvidence],
    ) -> tuple[float, list[DetectionEvidence]]:
        for cfg in self.bag.config_files_present:
            key = ("config_file", cfg)
            weight = FRONTEND_SIGNALS.get(key)
            if weight:
                collected.append(
                    DetectionEvidence(
                        signal="config_file",
                        value=cfg,
                        weight=weight,
                        source=".",
                    )
                )
                score += weight
        return score, collected

    def _score_directories(
        self,
        score: float,
        collected: list[DetectionEvidence],
    ) -> tuple[float, list[DetectionEvidence]]:
        for directory in self.bag.directories:
            # Normalise Windows separators
            normalised = directory.replace("\\", "/")
            key = ("directory", normalised)
            weight = FRONTEND_SIGNALS.get(key)
            if weight:
                collected.append(
                    DetectionEvidence(
                        signal="directory_pattern",
                        value=normalised,
                        weight=weight,
                        source=normalised,
                    )
                )
                score += weight
        return score, collected

    def _score_extensions(
        self,
        score: float,
        collected: list[DetectionEvidence],
    ) -> tuple[float, list[DetectionEvidence]]:
        for ext, count in self.bag.extension_counts.items():
            key = ("extension", ext)
            weight = FRONTEND_SIGNALS.get(key)
            if weight and count > 0:
                collected.append(
                    DetectionEvidence(
                        signal="source_extension",
                        value=f"{ext} ({count} files)",
                        weight=weight,
                        source=".",
                    )
                )
                score += weight
        return score, collected

    # ------------------------------------------------------------------
    # Framework / package manager detection
    # ------------------------------------------------------------------

    def _detect_framework(self) -> Optional[str]:
        # Return the highest-weight framework found
        best: Optional[tuple[float, str]] = None
        for dep_name, display_name in FRAMEWORK_NAMES.items():
            if dep_name in self.bag.dependencies:
                weight = FRONTEND_SIGNALS.get(("dependency", dep_name), 0.0)
                if best is None or weight > best[0]:
                    best = (weight, display_name)
        return best[1] if best else None

    def _detect_package_manager(self) -> Optional[str]:
        if "package.json" not in self.bag.manifests_present:
            return None
        root = self.bag.root
        if (root / "pnpm-lock.yaml").is_file():
            return "pnpm"
        if (root / "yarn.lock").is_file():
            return "yarn"
        if (root / "bun.lockb").is_file():
            return "bun"
        return "npm"
