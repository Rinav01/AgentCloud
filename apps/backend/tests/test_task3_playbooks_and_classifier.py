"""Tests for Task 3: Output-only tail classification, 5-rung deterministic playbooks,
signature-based regression guard, conditional DB/SESSION_SECRET injection, and E2E fixture.
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = ROOT.parent.parent
SCANNER_ROOT = REPO_ROOT / "services" / "repo-scanner"
for p in (str(ROOT), str(SCANNER_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

from deployment import DeploymentOrchestrator, DeploymentState, DeploymentStore
from deployment_services import _build_default_dockerfile
from failure_classifier import (
    FailureClass,
    build_diagnosis_input,
    classify_failure,
    verify_llm_evidence,
)
from playbooks import (
    PlaybookContext,
    detect_database_need,
    detect_session_secret_need,
    select_playbook_step,
)


def test_1_command_database_url_does_not_misclassify_native_error():
    """Test 1: Command contains DATABASE_URL, output ends with lightningcss musl error -> NATIVE_BINARY_MISMATCH, no DB prompt."""
    reason = (
        'The command \'/bin/sh -c DATABASE_URL="postgresql://build:build@localhost:5432/build" '
        'SESSION_SECRET="build-placeholder-value" npm run build\' returned a non-zero code: 1'
    )
    logs = (
        "Step 7/9 : RUN DATABASE_URL=\"postgresql://build:build@localhost:5432/build\" npm run build\n"
        " ---> Running in abc12345\n"
        "failed to load config from /app/vite.config.ts\n"
        "error during build:\n"
        "Error: Cannot find module '../lightningcss.linux-x64-musl.node'\n"
    )
    res = classify_failure("build", reason, logs)
    assert res.failure_class == FailureClass.NATIVE_BINARY_MISMATCH
    assert "lightningcss.linux-x64-musl.node" in res.evidence_line
    assert detect_database_need({"database": {"detected": False}}, {"package.json": '{"dependencies":{"vite":"6.0.0"}}'}) == "none"


def test_2_same_family_signature_advances_from_rung_1_to_rung_2():
    """Test 2: musl -> gnu after Rung 1 produces same-family signature; Rung 1 marked failed & reverted; Rung 2 runs."""
    musl = classify_failure("build", "Build failed", "Error: Cannot find module '../lightningcss.linux-x64-musl.node'")
    gnu = classify_failure("build", "Build failed", "Error: Cannot find module '../lightningcss.linux-x64-gnu.node'")
    assert musl.failure_class == FailureClass.NATIVE_BINARY_MISMATCH
    assert gnu.failure_class == FailureClass.NATIVE_BINARY_MISMATCH
    assert musl.signature == gnu.signature

    state = {
        "df": "FROM node:22-alpine\nWORKDIR /app\nCOPY . .\nRUN npm ci\nRUN npm run build\n",
        "di": "",
        "builds": 0,
        "rungs": [],
    }

    class Services:
        async def clone(self, d):
            return {"sandbox_id": "sbx-t2", "commit_sha": "abc123"}

        async def scan(self, d):
            return {"readiness": {"issues": []}, "environment": {"required_variables": [], "missing_secrets": []}}

        async def read_dockerfile_snapshot(self, d):
            return ("Dockerfile", state["df"])

        async def restore_dockerfile_snapshot(self, d, rel_path, content):
            state["df"] = content
            return True

        async def build(self, d, low_memory_mode: bool = False):
            state["builds"] += 1
            if state["builds"] == 1:
                return {"success": False, "failure_reason": "Build failed", "logs": "Error: Cannot find module '../lightningcss.linux-x64-musl.node'"}
            if state["builds"] == 2:
                return {"success": False, "failure_reason": "Build failed", "logs": "Error: Cannot find module '../lightningcss.linux-x64-gnu.node'"}
            return {"success": True, "image": "img:ok"}

        async def heal_failure_detailed(self, d, stage, summary, *, attempted_rungs=None, logs_text="", **kwargs):
            ctx = PlaybookContext(
                failure_class=FailureClass.NATIVE_BINARY_MISMATCH,
                failure_summary=summary,
                logs_text=logs_text,
                attempted_rungs=frozenset(attempted_rungs or ()),
            )
            dec = select_playbook_step({"Dockerfile": state["df"], ".dockerignore": state["di"]}, ctx)
            assert dec.patch is not None
            state["rungs"].append(dec.patch.rung_id)
            if "Dockerfile" in dec.patch.file_updates:
                state["df"] = dec.patch.file_updates["Dockerfile"]
            if ".dockerignore" in dec.patch.file_updates:
                state["di"] = dec.patch.file_updates[".dockerignore"]
            return {"changed": True, "files_changed": list(dec.patch.file_updates), "rung_id": dec.patch.rung_id, "diagnosis": dec.patch.diagnosis}

        async def test(self, d, env):
            return {"passed": True}

        async def deploy(self, d, env):
            return {"url": "http://ok"}

        async def cleanup(self, d):
            pass

        async def stop_app(self, d):
            return {}

        async def start_app(self, d):
            return {}

        async def remove_app(self, d):
            return {}

        async def remediate(self, *a, **kw):
            return {}

    store = DeploymentStore()
    dep = store.create({"name": "app", "full_name": "u/app"})
    res = asyncio.run(DeploymentOrchestrator(store, Services()).run(dep.id, require_manual_approval=False))
    assert res.state == DeploymentState.RUNNING
    assert state["rungs"] == ["rung_1_slim_and_npm11", "rung_2_dockerignore_and_copy_order"]
    tl = res.remediation_timeline
    assert tl[0]["rung_id"] == "rung_1_slim_and_npm11"
    assert tl[0]["outcome"] == "reverted"
    assert tl[1]["rung_id"] == "rung_2_dockerignore_and_copy_order"


def test_3_edgesout_applies_deterministic_rung_1_without_llm_key(monkeypatch):
    """Test 3: edgesOut crash -> PACKAGE_MANAGER_INTERNAL_ERROR, deterministic Rung 1 applied without LLM key."""
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)

    cls = classify_failure("build", "npm install failed", "npm error Cannot read properties of null (reading 'edgesOut')")
    assert cls.failure_class == FailureClass.PACKAGE_MANAGER_INTERNAL_ERROR

    df = "FROM node:22-alpine\nWORKDIR /app\nCOPY package*.json ./\nRUN npm ci\nCOPY . .\nRUN npm run build\n"
    dec = select_playbook_step(
        {"Dockerfile": df},
        PlaybookContext(failure_class=cls.failure_class, failure_summary="edgesOut", logs_text="edgesOut"),
    )
    assert not dec.requires_llm
    assert dec.patch is not None
    assert dec.patch.rung_id == "rung_1_slim_and_npm11"
    patched_df = dec.patch.file_updates["Dockerfile"]
    assert "FROM node:22-slim" in patched_df
    assert "npm install -g npm@11.6.0" in patched_df
    assert "npm ci --include=optional" in patched_df

    dep_dict = DeploymentStore().create({"name": "a", "full_name": "u/a"}).to_dict()
    assert any(w["code"] == "LLM_DISABLED" for w in dep_dict["warnings"])


def test_4_earlier_stage_regression_reverts_and_continues_when_last_good_build_none():
    """Test 4: Patch moves failure to earlier stage with last_good_build None -> reverts THAT patch, runs next rung (no FAILED)."""
    state = {
        "df": "FROM node:22-alpine\nWORKDIR /app\nCOPY . .\nRUN npm ci\nRUN npm run build\n",
        "builds": 0,
        "rungs": [],
    }

    class Services:
        async def clone(self, d):
            return {"sandbox_id": "sbx-t4", "commit_sha": "abc"}

        async def scan(self, d):
            return {"readiness": {"issues": []}, "environment": {"required_variables": [], "missing_secrets": []}}

        async def read_dockerfile_snapshot(self, d):
            return ("Dockerfile", state["df"])

        async def restore_dockerfile_snapshot(self, d, rel_path, content):
            state["df"] = content
            return True

        async def build(self, d, low_memory_mode: bool = False):
            state["builds"] += 1
            if state["builds"] == 1:
                return {"success": False, "failure_reason": "Build failed", "logs": "Step 5/5 : RUN npm run build\nError: Cannot find module '../lightningcss.linux-x64-musl.node'"}
            if state["builds"] == 2:
                # Earlier stage failure (DOCKERFILE_ERROR on Step 1)
                return {"success": False, "failure_reason": "Syntax error", "logs": "Step 1/5 : FROM broken\nDockerfile parse error"}
            return {"success": True, "image": "img:ok"}

        async def heal_failure_detailed(self, d, stage, summary, *, attempted_rungs=None, logs_text="", **kwargs):
            ctx = PlaybookContext(
                failure_class=FailureClass.NATIVE_BINARY_MISMATCH,
                failure_summary=summary,
                logs_text=logs_text,
                attempted_rungs=frozenset(attempted_rungs or ()),
            )
            dec = select_playbook_step({"Dockerfile": state["df"], ".dockerignore": ""}, ctx)
            assert dec.patch is not None
            state["rungs"].append(dec.patch.rung_id)
            state["df"] = dec.patch.file_updates.get("Dockerfile", state["df"])
            return {"changed": True, "files_changed": ["Dockerfile"], "rung_id": dec.patch.rung_id, "diagnosis": dec.patch.diagnosis}

        async def test(self, d, env):
            return {"passed": True}

        async def deploy(self, d, env):
            return {"url": "http://ok"}

        async def cleanup(self, d):
            pass

        async def stop_app(self, d):
            return {}

        async def start_app(self, d):
            return {}

        async def remove_app(self, d):
            return {}

        async def remediate(self, *a, **kw):
            return {}

    store = DeploymentStore()
    dep = store.create({"name": "t4", "full_name": "u/t4"})
    res = asyncio.run(DeploymentOrchestrator(store, Services()).run(dep.id, require_manual_approval=False))
    assert res.state == DeploymentState.RUNNING
    assert len(state["rungs"]) == 2
    assert res.remediation_timeline[0]["outcome"] == "reverted"


def test_5_5000_line_log_preserves_tail_error_in_prompt():
    """Test 5: 5000+ line build log with error only at the end -> prompt passed to LLM contains the error block."""
    from agent.prompts import build_user_prompt

    lines = [f"INFO npm verbose line {i}" for i in range(5200)]
    lines.append("error during build:")
    lines.append("Error: Cannot find module '../lightningcss.linux-x64-musl.node'")
    big_log = "\n".join(lines)

    diag = build_diagnosis_input("build", "Build failed", big_log, max_chars=8000)
    assert "lightningcss.linux-x64-musl.node" in diag
    assert len(diag) <= 8000

    prompt = build_user_prompt(
        [{"id": "NATIVE_BINARY_MISMATCH", "message": "Fix", "resolution": {"target_path": "Dockerfile"}}],
        {"repository_name": "app", "application_type": "frontend", "components": [{"type": "frontend", "root": "."}]},
        test_failure_summary=diag,
    )
    assert "lightningcss.linux-x64-musl.node" in prompt


def test_6_llm_hallucinated_root_cause_line_rejected():
    """Test 6: LLM returns a root_cause_line not found in the log -> rejected; ANSI/BuildKit/whitespace normalized."""
    log = (
        "#12 5.432 \x1b[91mError:   Cannot find module   '../lightningcss.linux-x64-gnu.node'\x1b[0m\n"
        "#12 5.435 [91mnpm error code 1[0m\n"
    )
    assert verify_llm_evidence("Error: Cannot find module '../lightningcss.linux-x64-gnu.node'", log) is True
    assert verify_llm_evidence("  [91mError: Cannot find module '../lightningcss.linux-x64-gnu.node'  ", log) is True
    assert verify_llm_evidence("ECONNREFUSED 127.0.0.1:5432 postgres unreachable", log) is False


def test_9_replace_apk_with_apt_mappings_and_unmapped_signature():
    """Verify build-base -> build-essential, python3 preserved, unmapped flagged, and Unable to locate package signature."""
    from playbooks import _replace_apk_with_apt

    # 1. build-base + python3 + linux-headers stripped
    out1, changed1 = _replace_apk_with_apt("RUN apk add --no-cache build-base python3 linux-headers")
    assert changed1 is True
    assert "build-essential" in out1
    assert "python3" in out1
    assert "linux-headers" not in out1
    assert "# unmapped alpine package" not in out1

    # 2. Unmapped package keeps name and adds comment
    out2, changed2 = _replace_apk_with_apt("RUN apk add --no-cache postgresql-dev foopkg-dev")
    assert changed2 is True
    assert "libpq-dev" in out2
    assert "foopkg-dev" in out2
    assert "# unmapped alpine package: foopkg-dev" in out2

    # 3. Unable to locate package has a distinct classified signature
    c1 = classify_failure("build", "Build failed", "E: Unable to locate package foopkg-dev")
    c2 = classify_failure("build", "Build failed", "COPY failed: file not found")
    assert c1.failure_class == FailureClass.DOCKERFILE_ERROR
    assert "unable_to_locate_package:foopkg-dev" in c1.signature
    assert c1.signature != c2.signature


def test_7_no_db_repo_has_no_db_prompt_and_no_db_or_session_env_in_dockerfile():
    """Test 7: Repo with no DB signals -> no DB prompt and neither DATABASE_URL nor SESSION_SECRET in Dockerfile."""
    files = {"package.json": json.dumps({"name": "vite-site", "dependencies": {"react": "^19.0.0", "tailwindcss": "^4.0.0"}})}
    assert detect_database_need({"database": {"detected": False}}, files) == "none"
    assert detect_session_secret_need({}, files) is False

    df = _build_default_dockerfile(
        {"framework": "vite", "language": "typescript"},
        is_node=True,
        port=80,
        include_database_url=False,
        include_session_secret=False,
    )
    assert "DATABASE_URL" not in df
    assert "SESSION_SECRET" not in df


def test_8_e2e_tailwind_v4_vite_fixture_deploys_with_zero_user_input(monkeypatch):
    """Test 8: E2E fixture (Tailwind v4 + Vite, Windows lockfile, node:22-alpine) deploys with 0 user input & no LLM key."""
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)

    repo_files = {
        "Dockerfile": (
            "FROM node:22-alpine AS builder\n"
            "WORKDIR /app\n"
            "COPY . .\n"
            "RUN npm ci\n"
            'RUN DATABASE_URL="postgresql://build:build@localhost:5432/build" npm run build\n'
        ),
        ".dockerignore": ".git\n",
        "package.json": json.dumps({
            "name": "tailwind-v4-vite-app",
            "dependencies": {"@tailwindcss/vite": "^4.0.0", "vite": "^6.0.0"},
            "devDependencies": {"lightningcss": "1.29.2"},
        }),
        "package-lock.json": json.dumps({
            "name": "tailwind-v4-vite-app",
            "lockfileVersion": 3,
            "packages": {
                "node_modules/lightningcss": {"version": "1.29.2"},
                "node_modules/lightningcss-win32-x64-msvc": {"version": "1.29.2"},
            },
        }),
    }

    assert detect_database_need({}, repo_files) == "none"
    assert detect_session_secret_need({}, repo_files) is False

    class E2EServices:
        def __init__(self):
            self.builds = 0

        async def clone(self, d):
            return {"sandbox_id": "sbx-e2e", "commit_sha": "win123"}

        async def scan(self, d):
            return {"readiness": {"issues": []}, "environment": {"required_variables": [], "missing_secrets": []}}

        async def read_dockerfile_snapshot(self, d):
            return ("Dockerfile", repo_files["Dockerfile"])

        async def restore_dockerfile_snapshot(self, d, rel_path, content):
            repo_files[rel_path] = content
            return True

        async def build(self, d, low_memory_mode: bool = False):
            self.builds += 1
            df = repo_files["Dockerfile"]
            # Simulate realistic container failures until Rung 4 pins lightningcss-linux-x64-gnu@1.29.2
            # (or Rung 3 regenerates lockfile in-container)
            if "rm -f package-lock.json && npm install --include=optional" not in df:
                if "-alpine" in df and "lightningcss-linux-x64-musl" not in df:
                    return {
                        "success": False,
                        "failure_reason": "Build failed",
                        "logs": "Error: Cannot find module '../lightningcss.linux-x64-musl.node'",
                    }
                if "-alpine" not in df and "lightningcss-linux-x64-gnu" not in df:
                    return {
                        "success": False,
                        "failure_reason": "Build failed",
                        "logs": "Error: Cannot find module '../lightningcss.linux-x64-gnu.node'",
                    }
            return {"success": True, "image": "agentcloud/tailwind-v4-vite:e2e"}

        async def heal_failure_detailed(self, d, stage, summary, *, attempted_rungs=None, logs_text="", **kwargs):
            cls = classify_failure(stage, summary, logs_text)
            dec = select_playbook_step(
                repo_files,
                PlaybookContext(
                    failure_class=cls.failure_class,
                    failure_summary=summary,
                    logs_text=logs_text,
                    attempted_rungs=frozenset(attempted_rungs or ()),
                ),
            )
            assert dec.patch is not None
            repo_files.update(dec.patch.file_updates)
            return {
                "changed": True,
                "files_changed": list(dec.patch.file_updates),
                "rung_id": dec.patch.rung_id,
                "warning": dec.patch.warning,
                "diagnosis": dec.patch.diagnosis,
            }

        async def test(self, d, env):
            return {"passed": True}

        async def deploy(self, d, env):
            return {"url": "http://tailwind-v4-vite.localhost"}

        async def cleanup(self, d):
            pass

        async def stop_app(self, d):
            return {}

        async def start_app(self, d):
            return {}

        async def remove_app(self, d):
            return {}

        async def remediate(self, *a, **kw):
            return {}

    store = DeploymentStore()
    dep = store.create({"name": "tailwind-v4-vite", "full_name": "u/tailwind-v4-vite"})
    res = asyncio.run(DeploymentOrchestrator(store, E2EServices()).run(dep.id, require_manual_approval=False))
    assert res.state == DeploymentState.RUNNING
    assert res.url == "http://tailwind-v4-vite.localhost"
    assert "lightningcss-linux-x64-musl@1.29.2" in repo_files["Dockerfile"]
    assert res.build_result is not None


def test_10_lockfile_preflight_skips_to_rung_4_and_pins_all_native_parents():
    """Preflight skips rungs 1-2 when lockfile has native parents without linux-x64 entries; Rung 4 pins ALL of them."""
    from playbooks import preflight_native_lockfile

    lock_missing_linux = json.dumps({
        "lockfileVersion": 3,
        "packages": {
            "node_modules/lightningcss": {"version": "1.30.1"},
            "node_modules/@tailwindcss/oxide": {"version": "4.0.9"},
            "node_modules/rollup": {"version": "4.34.0"},
            "node_modules/esbuild": {"version": "0.24.2"},
            "node_modules/lightningcss-darwin-arm64": {"version": "1.30.1"},
        },
    })
    df_alpine = "FROM node:22-alpine\nWORKDIR /app\nCOPY . .\nRUN npm ci\nRUN npm run build\n"
    repo_files = {"Dockerfile": df_alpine, "package-lock.json": lock_missing_linux}

    pf = preflight_native_lockfile(repo_files)
    assert pf.skip_to_rung_4 is True
    assert set(pf.missing_linux_parents) >= {"lightningcss", "@tailwindcss/oxide", "rollup", "esbuild"}

    ctx = PlaybookContext(
        failure_class=FailureClass.NATIVE_BINARY_MISMATCH,
        failure_summary="Error: Cannot find module '../lightningcss.linux-x64-musl.node'",
        logs_text="Error: Cannot find module '../lightningcss.linux-x64-musl.node'",
    )
    dec = select_playbook_step(repo_files, ctx)
    assert dec.rung_id == "rung_4_pin_native_binary_nosave"
    assert dec.preflight_result is not None and "skipping rungs 1-2" in dec.preflight_result
    patched_df = dec.patch.file_updates["Dockerfile"]
    assert "lightningcss-linux-x64-musl@1.30.1" in patched_df
    assert "@tailwindcss/oxide-linux-x64-musl@4.0.9" in patched_df
    assert "@rollup/rollup-linux-x64-musl@4.34.0" in patched_df
    assert "@esbuild/linux-x64@0.24.2" in patched_df

    # On Debian -slim, Rung 4 chooses -gnu instead of -musl
    df_slim = df_alpine.replace("node:22-alpine", "node:22-slim")
    dec_gnu = select_playbook_step({"Dockerfile": df_slim, "package-lock.json": lock_missing_linux}, ctx)
    assert dec_gnu.rung_id == "rung_4_pin_native_binary_nosave"
    patched_gnu = dec_gnu.patch.file_updates["Dockerfile"]
    assert "lightningcss-linux-x64-gnu@1.30.1" in patched_gnu
    assert "@tailwindcss/oxide-linux-x64-gnu@4.0.9" in patched_gnu

    # When lockfile HAS linux-x64 entries, preflight keeps full ladder (1 -> 2 -> 3 -> 4)
    lock_with_linux = json.dumps({
        "lockfileVersion": 3,
        "packages": {
            "node_modules/lightningcss": {"version": "1.30.1"},
            "node_modules/lightningcss-linux-x64-gnu": {"version": "1.30.1"},
        },
    })
    pf_ok = preflight_native_lockfile({"Dockerfile": df_alpine, "package-lock.json": lock_with_linux})
    assert pf_ok.skip_to_rung_4 is False
    dec_full = select_playbook_step({"Dockerfile": df_alpine, "package-lock.json": lock_with_linux}, ctx)
    assert dec_full.rung_id == "rung_1_slim_and_npm11"


def test_11_truncated_lockfile_monorepo_and_multistage_builder_libc():
    """Verify truncated lockfile fallback, monorepo subpath, and multi-stage builder -gnu/-musl detection."""
    from playbooks import preflight_native_lockfile

    # 1. Truncated lockfile (>4000 lines cut mid-JSON) in monorepo subdir still detects missing linux-x64
    truncated_lock = '{\n  "lockfileVersion": 3,\n  "packages": {\n    "node_modules/lightningcss": {"version": "1.30.1"},\n'
    repo_files = {
        "frontend/Dockerfile": (
            "FROM node:22-slim AS builder\n"
            "WORKDIR /app\n"
            "COPY . .\n"
            "RUN npm ci\n"
            "RUN npm run build\n\n"
            "FROM nginx:alpine\n"
            "COPY --from=builder /app/dist /usr/share/nginx/html\n"
        ),
        "frontend/package-lock.json": truncated_lock,
    }
    pf = preflight_native_lockfile(repo_files, lock_path="frontend/package-lock.json")
    assert pf.skip_to_rung_4 is True
    assert "JSON parse fallback on 'frontend/package-lock.json'" in pf.message

    # 2. Multi-stage Dockerfile (node:22-slim builder + nginx:alpine runtime) MUST pick -gnu, NOT -musl
    ctx = PlaybookContext(
        failure_class=FailureClass.NATIVE_BINARY_MISMATCH,
        failure_summary="Error: Cannot find module '../lightningcss.linux-x64-gnu.node'",
        logs_text="Error: Cannot find module '../lightningcss.linux-x64-gnu.node'",
        dockerfile_path="frontend/Dockerfile",
        dockerignore_path="frontend/.dockerignore",
    )
    dec = select_playbook_step(repo_files, ctx)
    assert dec.rung_id == "rung_4_pin_native_binary_nosave"
    patched_df = dec.patch.file_updates["frontend/Dockerfile"]
    assert "lightningcss-linux-x64-gnu" in patched_df
    assert "lightningcss-linux-x64-musl" not in patched_df
    assert "FROM nginx:alpine" in patched_df


def test_12_rejected_patch_advances_to_next_rung_without_error():
    """A rejected patch on rung 1 marks rung 1 failed and advances to rung 2 without moving to ERROR."""
    calls = {"rungs": [], "builds": 0}

    class RejectFirstServices:
        async def clone(self, d):
            return {"sandbox_id": "sbx-rej", "commit_sha": "abc"}

        async def scan(self, d):
            return {"readiness": {"issues": []}, "environment": {"required_variables": [], "missing_secrets": []}}

        async def read_dockerfile_snapshot(self, d):
            return ("Dockerfile", "FROM node:22-alpine\nRUN npm ci\nRUN npm run build\n")

        async def restore_dockerfile_snapshot(self, d, rel_path, content):
            return True

        async def build(self, d, low_memory_mode: bool = False):
            calls["builds"] += 1
            if calls["builds"] <= 2:
                return {"success": False, "failure_reason": "Build failed", "logs": "Error: Cannot find module '../lightningcss.linux-x64-musl.node'"}
            return {"success": True, "image": "ok:latest"}

        async def heal_failure_detailed(self, d, stage, summary, *, attempted_rungs=None, logs_text="", **kwargs):
            if ("NATIVE_BINARY_MISMATCH", "rung_1_slim_and_npm11") not in (attempted_rungs or set()):
                calls["rungs"].append("rung_1_rejected")
                return {
                    "changed": False,
                    "files_changed": [],
                    "rung_id": "rung_1_slim_and_npm11",
                    "error": "Simulated patch rejection",
                    "diagnosis": "Patch rejected: simulated",
                }
            calls["rungs"].append("rung_2_applied")
            return {
                "changed": True,
                "files_changed": [".dockerignore"],
                "rung_id": "rung_2_dockerignore_and_copy_order",
                "diagnosis": "Applied rung 2",
            }

        async def test(self, d, env):
            return {"passed": True}

        async def deploy(self, d, env):
            return {"url": "http://ok.localhost"}

        async def cleanup(self, d):
            pass

        async def stop_app(self, d):
            return {}

        async def start_app(self, d):
            return {}

        async def remove_app(self, d):
            return {}

        async def remediate(self, *a, **kw):
            return {}

    store = DeploymentStore()
    dep = store.create({"name": "rej-test", "full_name": "u/rej-test"})
    res = asyncio.run(DeploymentOrchestrator(store, RejectFirstServices()).run(dep.id, require_manual_approval=False))
    assert res.state == DeploymentState.RUNNING
    assert calls["rungs"] == ["rung_1_rejected", "rung_2_applied"]


def test_13_rung3_compound_chain_sh_n_and_rung4_optional_deps_trap():
    """(a, b) Rung 3 replaces full compound (npm ci) || ... chain cleanly (sh -n passes); Rung 4 ignores optionalDependencies-only entries."""
    from playbooks import _rung_3_in_container_lockfile_regen, _rung_4_pin_native_binary_nosave, _validate_shell_syntax

    compound_df = (
        "FROM node:22-slim AS builder\n"
        "WORKDIR /app\n"
        "COPY package.json package-lock.json* yarn.lock* pnpm-lock.yaml* ./\n"
        "RUN ([ -f package-lock.json ] && npm ci --include=optional --no-audit --no-fund) || npm install --no-audit --no-fund || npm install --legacy-peer-deps --no-audit --no-fund\n"
        "COPY . .\n"
        "RUN npm run build\n\n"
        "FROM nginx:alpine\n"
        "COPY --from=builder /app/dist /usr/share/nginx/html\n"
    )
    # Lockfile mentions lightningcss-linux-x64-gnu ONLY in optionalDependencies, NOT as an installed node_modules entry
    lock_trap = json.dumps({
        "lockfileVersion": 3,
        "packages": {
            "node_modules/lightningcss": {
                "version": "1.30.1",
                "optionalDependencies": {"lightningcss-linux-x64-gnu": "1.30.1"},
            }
        },
    })
    ctx = PlaybookContext(
        failure_class=FailureClass.NATIVE_BINARY_MISMATCH,
        failure_summary="Error: Cannot find module '../lightningcss.linux-x64-gnu.node'",
        logs_text="Error: Cannot find module '../lightningcss.linux-x64-gnu.node'",
    )
    repo_files = {"Dockerfile": compound_df, "package-lock.json": lock_trap}

    # Rung 3 replaces the ENTIRE compound RUN line without losing closing parens, and passes sh -n
    p3 = _rung_3_in_container_lockfile_regen(repo_files, ctx)
    assert p3 is not None
    df3 = p3.file_updates["Dockerfile"]
    assert "RUN rm -f package-lock.json && npm install --include=optional --no-audit --no-fund\n" in df3
    assert "([ -f package-lock.json ]" not in df3
    ok, err = _validate_shell_syntax(df3)
    assert ok, err

    # Rung 4 does NOT get fooled by optionalDependencies and pins lightningcss-linux-x64-gnu@1.30.1
    p4 = _rung_4_pin_native_binary_nosave(repo_files, ctx)
    assert p4 is not None
    df4 = p4.file_updates["Dockerfile"]
    assert "RUN npm install --no-save --include=optional lightningcss-linux-x64-gnu@1.30.1" in df4


def test_14_last_error_block_ignores_ebadengine_warnings_and_masked_eusage():
    """(d) EBADENGINE warn and earlier npm ci EUSAGE fallback do not override final lightningcss error; standalone EUSAGE -> LOCKFILE_ERROR."""
    # Case 1: Earlier EUSAGE + npm warn EBADENGINE, final failure is lightningcss
    log_masked = (
        "npm error code EUSAGE\n"
        "npm error Missing: foo@1.0.0 from lock file\n"
        "npm warn EBADENGINE Unsupported engine { package: 'foo', required: { node: '>=20' } }\n"
        "added 120 packages in 4s\n"
        "Step 6/8 : RUN npm run build\n"
        "Error: Cannot find module '../lightningcss.linux-x64-gnu.node'\n"
    )
    cls1 = classify_failure("build", "Build failed", log_masked)
    assert cls1.failure_class == FailureClass.NATIVE_BINARY_MISMATCH

    # Case 2: Actual final failure is npm ci out-of-sync EUSAGE -> LOCKFILE_ERROR -> routes to Rung 3
    log_eusage = (
        "Step 4/8 : RUN npm ci --include=optional\n"
        "npm error code EUSAGE\n"
        "npm error Missing: tailwindcss@4.0.0 from lock file\n"
    )
    cls2 = classify_failure("build", "Build failed", log_eusage)
    assert cls2.failure_class == FailureClass.LOCKFILE_ERROR
    assert cls2.requires_llm is False


def test_15_lockfile_health_check_and_prevention_dockerfile():
    """(h, i, k) Out-of-sync lockfile without linux-x64 entries generates clean npm install Dockerfile with 0 fallback chains."""
    from playbooks import check_lockfile_health

    pkg_json = json.dumps({
        "name": "youth-watchtower-pact",
        "dependencies": {"vite": "^6.0.0", "tailwindcss": "^4.0.0", "missing-dep": "^1.0.0"},
    })
    out_of_sync_lock = json.dumps({
        "lockfileVersion": 3,
        "packages": {
            "": {"dependencies": {"vite": "^6.0.0", "tailwindcss": "^4.0.0"}},
            "node_modules/vite": {"version": "6.0.0"},
            "node_modules/lightningcss": {"version": "1.30.1"},
        },
    })
    lh = check_lockfile_health({"package.json": pkg_json, "package-lock.json": out_of_sync_lock})
    assert lh.healthy is False
    assert lh.in_sync is False
    assert "missing-dep" in lh.missing_from_lock
    assert lh.has_linux_native_entries is False
    assert "lightningcss" in lh.missing_linux_parents

    df_unhealthy = _build_default_dockerfile(
        {"framework": "vite", "language": "typescript"},
        is_node=True,
        port=80,
        include_database_url=False,
        include_session_secret=False,
        lockfile_healthy=lh.healthy,
    )
    assert "RUN rm -f package-lock.json && npm install --include=optional --no-audit --no-fund" in df_unhealthy
    assert "|| npm install" not in df_unhealthy

    df_healthy = _build_default_dockerfile(
        {"framework": "vite", "language": "typescript"},
        is_node=True,
        port=80,
        include_database_url=False,
        include_session_secret=False,
        lockfile_healthy=True,
    )
    assert "RUN npm ci --include=optional --no-audit --no-fund" in df_healthy
    assert "|| npm install" not in df_healthy


def test_16_reverted_patch_continues_original_category_ladder_without_llm(monkeypatch):
    """(c) If a reverted patch caused DOCKERFILE_ERROR, orchestrator continues original NATIVE_BINARY_MISMATCH ladder without calling LLM."""
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)

    calls = {"rungs": [], "builds": 0, "llm": 0}
    df_state = {"Dockerfile": "FROM node:22-alpine\nRUN npm ci\nRUN npm run build\n"}

    class RevertToOrigCategoryServices:
        async def clone(self, d):
            return {"sandbox_id": "sbx-rev-cat", "commit_sha": "abc"}

        async def scan(self, d):
            return {"readiness": {"issues": []}, "environment": {"required_variables": [], "missing_secrets": []}}

        async def read_dockerfile_snapshot(self, d):
            return ("Dockerfile", df_state["Dockerfile"])

        async def restore_dockerfile_snapshot(self, d, rel_path, content):
            df_state[rel_path] = content
            return True

        async def build(self, d, low_memory_mode: bool = False):
            calls["builds"] += 1
            if calls["builds"] == 1:
                return {"success": False, "failure_reason": "Build failed", "logs": "Error: Cannot find module '../lightningcss.linux-x64-musl.node'"}
            if calls["builds"] == 2:
                # Simulate rung 1 causing a DOCKERFILE_ERROR regression
                return {"success": False, "failure_reason": "Syntax error: end of file unexpected", "logs": "DOCKERFILE syntax error"}
            return {"success": True, "image": "ok:latest"}

        async def heal_failure_detailed(self, d, stage, summary, *, attempted_rungs=None, logs_text="", failure_class=None, **kwargs):
            fc = FailureClass(failure_class) if failure_class else classify_failure(stage, summary, logs_text).failure_class
            # Must NEVER switch to DOCKERFILE_ERROR / LLM while NATIVE_BINARY_MISMATCH rungs remain
            assert fc == FailureClass.NATIVE_BINARY_MISMATCH
            if ("NATIVE_BINARY_MISMATCH", "rung_1_slim_and_npm11") not in (attempted_rungs or set()):
                calls["rungs"].append("rung_1")
                df_state["Dockerfile"] = "BROKEN"
                return {"changed": True, "files_changed": ["Dockerfile"], "rung_id": "rung_1_slim_and_npm11", "diagnosis": "rung 1"}
            calls["rungs"].append("rung_2")
            return {"changed": True, "files_changed": [".dockerignore"], "rung_id": "rung_2_dockerignore_and_copy_order", "diagnosis": "rung 2"}

        async def test(self, d, env):
            return {"passed": True}

        async def deploy(self, d, env):
            return {"url": "http://ok.localhost"}

        async def cleanup(self, d):
            pass

        async def stop_app(self, d):
            return {}

        async def start_app(self, d):
            return {}

        async def remove_app(self, d):
            return {}

        async def remediate(self, *a, **kw):
            calls["llm"] += 1
            return {}

    store = DeploymentStore()
    dep = store.create({"name": "rev-cat", "full_name": "u/rev-cat"})
    res = asyncio.run(DeploymentOrchestrator(store, RevertToOrigCategoryServices()).run(dep.id, require_manual_approval=False))
    assert res.state == DeploymentState.RUNNING
    assert calls["rungs"] == ["rung_1", "rung_2"]
    assert calls["llm"] == 0


def test_17_build_output_dir_missing_step_isolation_and_progress_no_revert():
    """(b, c, d, e, f, g) Step-isolated COPY failure, progress-aware no-revert, bun+TanStack Start detection, and Rung 4 pre-install."""
    from playbooks import detect_node_runtime_and_output, select_package_manager

    # 1. Step 13 COPY failed after Step 8 npm warn deprecated must classify BUILD_OUTPUT_DIR_MISSING, not PACKAGE_MANAGER_INTERNAL_ERROR
    log_step13 = (
        "Step 8/14 : RUN npm install\n"
        "npm warn deprecated domexception@4.0.0: Use your platform's native DOMException instead\n"
        "Step 13/14 : COPY --from=builder /app/dist /usr/share/nginx/html\n"
        "COPY failed: stat app/dist: file does not exist\n"
    )
    cls = classify_failure("build", "Build failed", log_step13)
    assert cls.failure_class == FailureClass.BUILD_OUTPUT_DIR_MISSING

    # 2. TanStack Start / Nitro SSR detection vs Plain Vite SPA
    pkg_tanstack = json.dumps({"dependencies": {"@tanstack/react-start": "^1.0.0", "nitropack": "^2.0.0", "vite": "^6.0.0"}})
    rt_ssr = detect_node_runtime_and_output({"framework": "vite"}, pkg_tanstack)
    assert rt_ssr.runtime == "node_ssr"
    assert rt_ssr.output_dir == ".output"
    assert rt_ssr.start_command == "node .output/server/index.mjs"
    assert rt_ssr.is_static_spa is False

    pkg_vite = json.dumps({"dependencies": {"react": "^19.0.0"}, "devDependencies": {"vite": "^6.0.0"}})
    rt_spa = detect_node_runtime_and_output({"framework": "vite"}, pkg_vite)
    assert rt_spa.runtime == "static_spa"
    assert rt_spa.output_dir == "dist"
    assert rt_spa.is_static_spa is True

    # 3. Stale package-lock.json + bun.lock -> chooses bun
    stale_lock = json.dumps({"lockfileVersion": 3, "packages": {"": {"dependencies": {}}}})
    pm = select_package_manager({"package.json": pkg_tanstack, "package-lock.json": stale_lock, "bun.lock": "{}"})
    assert pm.package_manager == "bun"
    assert pm.lockfile == "bun.lock"

    # 4. Generated Dockerfile for TanStack Start + bun uses oven/bun:1-slim builder + node:22-slim .output runtime
    df_ssr = _build_default_dockerfile(
        {"framework": "vite"},
        is_node=True,
        package_manager="bun",
        pkg_text=pkg_tanstack,
        include_database_url=False,
        include_session_secret=False,
    )
    assert "FROM oven/bun:1-slim AS builder" in df_ssr
    assert "bun install --frozen-lockfile" in df_ssr
    assert "COPY --from=builder /app/.output ./.output" in df_ssr
    assert 'CMD ["node", ".output/server/index.mjs"]' in df_ssr

    # 5. Generated Dockerfile for unhealthy npm lockfile pins npm@11.6.0
    df_npm_unhealthy = _build_default_dockerfile(
        {"framework": "vite"},
        is_node=True,
        package_manager="npm",
        lockfile_healthy=False,
        pkg_text=pkg_vite,
        include_database_url=False,
        include_session_secret=False,
    )
    assert "RUN npm install -g npm@11.6.0" in df_npm_unhealthy

    # 6. Progress from Step 8 -> Step 13 does NOT revert Rung 1 and switches to BUILD_OUTPUT_DIR_MISSING -> _rung_fix_build_output_dir
    df_state = {
        "Dockerfile": (
            "FROM node:22-slim AS builder\n"
            "WORKDIR /app\n"
            "COPY . .\n"
            "RUN rm -f package-lock.json && npm install --include=optional\n"
            "RUN npm run build\n\n"
            "FROM nginx:alpine\n"
            "COPY --from=builder /app/dist /usr/share/nginx/html\n"
        ),
        "package.json": pkg_tanstack,
    }
    build_calls = {"n": 0}
    healed_rungs = []

    class ProgressOrchServices:
        async def clone(self, d):
            return {"sandbox_id": "sbx-prog", "commit_sha": "abc"}
        async def scan(self, d):
            return {"readiness": {"issues": []}, "environment": {"required_variables": [], "missing_secrets": []}}
        async def read_dockerfile_snapshot(self, d):
            return ("Dockerfile", df_state["Dockerfile"])
        async def restore_dockerfile_snapshot(self, d, rel_path, content):
            raise AssertionError("Progress patch must NOT be reverted!")
        async def build(self, d, low_memory_mode: bool = False):
            build_calls["n"] += 1
            if build_calls["n"] == 1:
                return {"success": False, "failure_reason": "edgesOut", "logs": "Step 4/7 : RUN npm install\nnpm error Cannot read properties of null (reading 'edgesOut')"}
            if build_calls["n"] == 2:
                return {"success": False, "failure_reason": "COPY failed", "logs": "Step 7/8 : COPY --from=builder /app/dist /usr/share/nginx/html\nCOPY failed: stat app/dist: file does not exist"}
            return {"success": True, "image": "tanstack:ok"}
        async def heal_failure_detailed(self, d, stage, summary, *, attempted_rungs=None, logs_text="", failure_class=None, **kwargs):
            fc = FailureClass(failure_class) if failure_class else classify_failure(stage, summary, logs_text).failure_class
            dec = select_playbook_step(df_state, PlaybookContext(failure_class=fc, failure_summary=summary, logs_text=logs_text, attempted_rungs=frozenset(attempted_rungs or ())))
            healed_rungs.append(dec.rung_id)
            df_state.update(dec.patch.file_updates)
            return {"changed": True, "files_changed": list(dec.patch.file_updates), "rung_id": dec.rung_id, "diagnosis": dec.patch.diagnosis}
        async def test(self, d, env):
            return {"passed": True}
        async def deploy(self, d, env):
            return {"url": "http://tanstack.localhost"}
        async def cleanup(self, d):
            pass
        async def stop_app(self, d):
            return {}
        async def start_app(self, d):
            return {}
        async def remove_app(self, d):
            return {}
        async def remediate(self, *a, **kw):
            return {}

    store = DeploymentStore()
    dep = store.create({"name": "ts-prog", "full_name": "u/ts-prog"})
    res = asyncio.run(DeploymentOrchestrator(store, ProgressOrchServices()).run(dep.id, require_manual_approval=False))
    assert res.state == DeploymentState.RUNNING
    assert healed_rungs == ["rung_1_slim_and_npm11", "rung_fix_build_output_dir"]
    assert 'CMD ["node", ".output/server/index.mjs"]' in df_state["Dockerfile"]
