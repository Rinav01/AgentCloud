"""
backend_detector.py
-------------------
Score-based backend component detector.

Mirrors the structure of frontend_detector.py but tuned for server-side
frameworks across Python, Node.js, Go, Java, and Rust.

A backend component is detected when its accumulated signal score meets
BACKEND_THRESHOLD.  Both this detector and FrontendDetector are run
independently against every candidate root — the caller never uses
if/elif between them, so full-stack roots correctly produce both.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

from analyzer.evidence import DetectionEvidence
from analyzer.evidence_collector import EvidenceBag


# ---------------------------------------------------------------------------
# Signal table
# ---------------------------------------------------------------------------

BACKEND_SIGNALS: dict[tuple[str, str], float] = {
    # --- Python frameworks ---
    ("dependency", "fastapi"):          5.0,
    ("dependency", "flask"):            5.0,
    ("dependency", "django"):           5.0,
    ("dependency", "tornado"):          4.0,
    ("dependency", "aiohttp"):          4.0,
    ("dependency", "starlette"):        3.0,
    ("dependency", "sanic"):            4.0,
    ("dependency", "litestar"):         4.0,
    ("dependency", "falcon"):           4.0,
    ("dependency", "bottle"):           4.0,

    # Python server runners (secondary signals)
    ("dependency", "uvicorn"):          2.0,
    ("dependency", "gunicorn"):         2.0,
    ("dependency", "hypercorn"):        2.0,
    ("dependency", "waitress"):         1.5,

    # --- Node.js frameworks ---
    ("dependency", "express"):          5.0,
    ("dependency", "fastify"):          5.0,
    ("dependency", "@nestjs/core"):     5.0,
    ("dependency", "koa"):              4.0,
    ("dependency", "@hapi/hapi"):       4.0,
    ("dependency", "hapi"):             4.0,
    ("dependency", "restify"):          4.0,
    ("dependency", "polka"):            3.0,
    ("dependency", "h3"):               3.0,
    ("dependency", "feathers"):         4.0,
    ("dependency", "loopback"):         4.0,
    ("dependency", "@loopback/core"):   4.0,
    ("dependency", "adonis"):           5.0,
    ("dependency", "@adonisjs/core"):   5.0,

    # --- Go manifests & frameworks ---
    ("manifest", "go.mod"):             3.0,
    ("dependency", "gin"):              5.0,
    ("dependency", "fiber"):            5.0,
    ("dependency", "echo"):             5.0,
    ("dependency", "chi"):              5.0,

    # --- Java manifests & frameworks ---
    ("manifest", "pom.xml"):            3.0,
    ("manifest", "build.gradle"):       3.0,
    ("dependency", "spring-boot-starter-web"): 5.0,
    ("dependency", "quarkus"):          5.0,
    ("dependency", "micronaut"):        5.0,

    # --- Rust manifests & frameworks ---
    ("manifest", "Cargo.toml"):         2.0,
    ("dependency", "actix-web"):        5.0,
    ("dependency", "axum"):             5.0,
    ("dependency", "rocket"):           5.0,
    ("dependency", "warp"):             4.0,

    # --- directory patterns ---
    ("directory", "routes"):            2.0,
    ("directory", "controllers"):       2.0,
    ("directory", "middleware"):        1.5,
    ("directory", "api"):               1.0,
    ("directory", "server"):            1.5,
    ("directory", "handlers"):          1.5,
    ("directory", "views"):             0.5,
    ("directory", "models"):            1.0,
    ("directory", "services"):          0.5,
    ("directory", "migrations"):        1.5,
    ("directory", "src/routes"):        2.0,
    ("directory", "src/controllers"):   2.0,
    ("directory", "app/controllers"):   2.0,
    ("directory", "app/models"):        1.0,
}

# Framework display names keyed by dependency name
FRAMEWORK_NAMES: dict[str, str] = {
    "fastapi":          "FastAPI",
    "flask":            "Flask",
    "django":           "Django",
    "tornado":          "Tornado",
    "aiohttp":          "aiohttp",
    "starlette":        "Starlette",
    "sanic":            "Sanic",
    "litestar":         "Litestar",
    "falcon":           "Falcon",
    "bottle":           "Bottle",
    "express":          "Express",
    "fastify":          "Fastify",
    "@nestjs/core":     "NestJS",
    "koa":              "Koa",
    "@hapi/hapi":       "Hapi",
    "hapi":             "Hapi",
    "restify":          "Restify",
    "polka":            "Polka",
    "h3":               "H3",
    "feathers":         "Feathers",
    "@loopback/core":   "LoopBack",
    "@adonisjs/core":   "AdonisJS",
    "gin":              "Gin",
    "fiber":            "Fiber",
    "echo":             "Echo",
    "chi":              "Chi",
    "actix-web":        "Actix Web",
    "axum":             "Axum",
    "rocket":           "Rocket",
    "warp":             "Warp",
    "spring-boot-starter-web": "Spring Boot",
    "quarkus":          "Quarkus",
    "micronaut":        "Micronaut",
}

# Dependency → package manager inference
PYTHON_DEPS: frozenset[str] = frozenset({
    "fastapi", "flask", "django", "tornado", "aiohttp", "starlette",
    "sanic", "litestar", "falcon", "bottle", "uvicorn", "gunicorn",
    "hypercorn", "waitress",
})

NODE_DEPS: frozenset[str] = frozenset({
    "express", "fastify", "@nestjs/core", "koa", "@hapi/hapi", "hapi",
    "restify", "polka", "h3", "feathers", "@loopback/core", "@adonisjs/core",
})

BACKEND_THRESHOLD: float = 5.0


@dataclass
class ComponentDetectionResult:
    """Scored detection result for a single component type in a root."""

    component_type: str
    root: str
    score: float
    confidence: float
    framework: Optional[str]
    package_manager: Optional[str]
    build_command: Optional[str]
    start_command: Optional[str]
    port: Optional[int]
    evidence: list[DetectionEvidence] = field(default_factory=list)


class BackendDetector:
    """
    Scores an EvidenceBag for backend signals.

    Returns a ComponentDetectionResult if the score meets the threshold,
    or None if this root should not be classified as backend.
    """

    def __init__(self, bag: EvidenceBag) -> None:
        self.bag = bag

    def detect(self) -> Optional[ComponentDetectionResult]:
        collected: list[DetectionEvidence] = []
        score: float = 0.0

        score, collected = self._score_dependencies(score, collected)
        score, collected = self._score_manifests(score, collected)
        score, collected = self._score_directories(score, collected)

        if score < BACKEND_THRESHOLD:
            return None

        confidence = min(score / (BACKEND_THRESHOLD * 2.0), 1.0)
        framework = self._detect_framework()
        package_manager = self._detect_package_manager(framework)
        start_cmd = self._detect_start_command(package_manager)
        detected_port = self._detect_port(framework, start_cmd)

        return ComponentDetectionResult(
            component_type="backend",
            root=str(self.bag.root),
            score=round(score, 2),
            confidence=round(confidence, 3),
            framework=framework,
            package_manager=package_manager,
            build_command=self.bag.scripts.get("build"),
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
        if fw in {"fastapi", "django", "starlette", "uvicorn"}:
            return 8000
        if fw == "flask":
            return 5000
        if fw in {"go", "gin", "fiber", "echo"}:
            return 8080
        if fw in {"express", "nestjs", "fastify", "hono", "koa"}:
            return 3000
        return 8000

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
            weight = BACKEND_SIGNALS.get(key)
            if weight:
                source = self.bag.dependency_sources.get(dep_name, "unknown")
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

    def _score_manifests(
        self,
        score: float,
        collected: list[DetectionEvidence],
    ) -> tuple[float, list[DetectionEvidence]]:
        """
        Some manifests (go.mod, pom.xml, Cargo.toml) are themselves backend
        signals even without inspecting their contents.
        """
        for manifest in self.bag.manifests_present:
            key = ("manifest", manifest)
            weight = BACKEND_SIGNALS.get(key)
            if weight:
                collected.append(
                    DetectionEvidence(
                        signal="manifest",
                        value=manifest,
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
            normalised = directory.replace("\\", "/")
            key = ("directory", normalised)
            weight = BACKEND_SIGNALS.get(key)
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

    # ------------------------------------------------------------------
    # Framework / package manager / start command detection
    # ------------------------------------------------------------------

    def _detect_framework(self) -> Optional[str]:
        best: Optional[tuple[float, str]] = None
        for dep_name, display_name in FRAMEWORK_NAMES.items():
            if dep_name in self.bag.dependencies:
                weight = BACKEND_SIGNALS.get(("dependency", dep_name), 0.0)
                if best is None or weight > best[0]:
                    best = (weight, display_name)
        return best[1] if best else None

    def _detect_package_manager(self, framework: Optional[str]) -> Optional[str]:
        # Python manifests present → pip
        if any(
            m in self.bag.manifests_present
            for m in ("requirements.txt", "pyproject.toml", "Pipfile")
        ):
            # But also check if a framework dep is definitely python
            py_found = any(d in PYTHON_DEPS for d in self.bag.dependencies)
            if py_found or not any(d in NODE_DEPS for d in self.bag.dependencies):
                return "pip"

        if "go.mod" in self.bag.manifests_present:
            return "go"

        if "pom.xml" in self.bag.manifests_present:
            return "maven"

        if "build.gradle" in self.bag.manifests_present:
            return "gradle"

        if "Cargo.toml" in self.bag.manifests_present:
            return "cargo"

        if "package.json" in self.bag.manifests_present:
            root = self.bag.root
            if (root / "pnpm-lock.yaml").is_file():
                return "pnpm"
            if (root / "yarn.lock").is_file():
                return "yarn"
            if (root / "bun.lockb").is_file():
                return "bun"
            return "npm"

        return None

    def _detect_start_command(self, package_manager: Optional[str]) -> Optional[str]:
        # Prefer explicit script entries
        for key in ("start", "serve", "dev"):
            cmd = self.bag.scripts.get(key)
            if cmd:
                return cmd
        if package_manager == "go":
            return "go run ."
        if package_manager == "cargo":
            return "cargo run --release"
        if package_manager == "maven":
            return "mvn spring-boot:run"
        if package_manager == "gradle":
            return "./gradlew bootRun"
        return None
