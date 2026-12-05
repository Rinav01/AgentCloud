"""Tests for Fix 6 & Fix 3: env exclusion, Next start command/port, health route detection, and blocked npm install."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import httpx
import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from agent.sandbox_tools import SandboxToolError, SandboxTools  # noqa: E402
from analyzer.repository_analyzer import RepositoryAnalyzer  # noqa: E402


def test_scanner_excludes_test_files_and_detects_health_start_and_port(tmp_path: Path):
    (tmp_path / "package.json").write_text(
        json.dumps(
            {
                "name": "sample-next-app",
                "dependencies": {"next": "16.0.0", "react": "19.0.0", "prisma": "7.0.0"},
                "scripts": {"dev": "next dev", "build": "next build", "start": "next start -p 3000"},
            }
        )
    )
    (tmp_path / ".env.example").write_text("GEMINI_API_KEY=\nDATABASE_URL=postgresql://u:p@localhost:5432/db\n")

    # Source file with real runtime var + ignorable NODE_ENV / NEXT_RUNTIME
    src_api = tmp_path / "src" / "app" / "api" / "health"
    src_api.mkdir(parents=True)
    (src_api / "route.ts").write_text(
        "export async function GET() { const rt = process.env.NEXT_RUNTIME; const env = process.env.NODE_ENV; return Response.json({ ok: true }); }\n"
    )

    # Test & e2e files whose env vars must NOT leak into required user secrets
    (tmp_path / "tests").mkdir()
    (tmp_path / "tests" / "recovery.test.ts").write_text("const x = process.env.AEGIS_POLICY_ADMIN_IDS;\n")
    (tmp_path / "e2e").mkdir()
    (tmp_path / "e2e" / "global-setup.ts").write_text("const db = process.env.E2E_DATABASE_URL;\n")
    (tmp_path / "playwright.config.ts").write_text("const u = process.env.PLAYWRIGHT_TEST_URL;\n")

    analysis = RepositoryAnalyzer(tmp_path).analyze()
    env_keys = {v.key for v in analysis.environment.required_variables}

    assert "AEGIS_POLICY_ADMIN_IDS" not in env_keys
    assert "E2E_DATABASE_URL" not in env_keys
    assert "PLAYWRIGHT_TEST_URL" not in env_keys
    assert "NODE_ENV" not in env_keys
    assert "NEXT_RUNTIME" not in env_keys
    assert "GEMINI_API_KEY" in env_keys

    assert analysis.health_endpoint == "/api/health"
    assert len(analysis.components) >= 1
    fe = analysis.components[0]
    assert "next start" in (fe.start_command or "")
    assert "next dev" not in (fe.start_command or "")
    assert fe.port == 3000


def test_offline_sandbox_blocks_npm_install_and_package_json_writes():
    def _handler(request: httpx.Request) -> httpx.Response:
        raise AssertionError("HTTP call should not be dispatched for blocked offline install or protected file!")

    transport = httpx.MockTransport(_handler)
    client = httpx.Client(transport=transport, base_url="http://docker-tester")
    tools = SandboxTools("sbx-1", client=client, offline_sandbox=True, allow_dockerfile_rewrite=False)

    with pytest.raises(SandboxToolError, match="Network is disabled. Dependencies are installed during docker build. Edit the Dockerfile instead."):
        tools.run_command("npm install express")

    with pytest.raises(SandboxToolError):
        tools.write_file("package.json", "{}")
