"""Tests for multi-stack backend framework detection (Go, Rust, Java)."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from analyzer.repository_analyzer import RepositoryAnalyzer


def test_detects_go_gin_repository(tmp_path: Path):
    (tmp_path / "go.mod").write_text(
        "module example.com/api\n\ngo 1.22\n\nrequire github.com/gin-gonic/gin v1.9.1\n",
        encoding="utf-8",
    )
    (tmp_path / "main.go").write_text("package main\nfunc main() {}\n", encoding="utf-8")

    analysis = RepositoryAnalyzer(tmp_path).analyze()
    assert analysis.backend is not None
    assert analysis.backend["framework"] == "Gin"
    assert analysis.backend["package_manager"] == "go"
    assert analysis.backend["start_command"] == "go run ."


def test_detects_rust_axum_repository(tmp_path: Path):
    (tmp_path / "Cargo.toml").write_text(
        '[package]\nname = "svc"\nversion = "0.1.0"\n\n[dependencies]\naxum = "0.7"\ntokio = { version = "1", features = ["full"] }\n',
        encoding="utf-8",
    )
    src = tmp_path / "src"
    src.mkdir()
    (src / "main.rs").write_text("fn main() {}\n", encoding="utf-8")

    analysis = RepositoryAnalyzer(tmp_path).analyze()
    assert analysis.backend is not None
    assert analysis.backend["framework"] == "Axum"
    assert analysis.backend["package_manager"] == "cargo"
    assert analysis.backend["start_command"] == "cargo run --release"


def test_detects_java_spring_boot_repository(tmp_path: Path):
    (tmp_path / "pom.xml").write_text(
        "<project><dependencies><dependency><groupId>org.springframework.boot</groupId>"
        "<artifactId>spring-boot-starter-web</artifactId></dependency></dependencies></project>\n",
        encoding="utf-8",
    )
    java_dir = tmp_path / "src" / "main" / "java"
    java_dir.mkdir(parents=True)
    (java_dir / "Application.java").write_text("public class Application {}\n", encoding="utf-8")

    analysis = RepositoryAnalyzer(tmp_path).analyze()
    assert analysis.backend is not None
    assert analysis.backend["framework"] == "Spring Boot"
    assert analysis.backend["package_manager"] == "maven"
    assert analysis.backend["start_command"] == "mvn spring-boot:run"
