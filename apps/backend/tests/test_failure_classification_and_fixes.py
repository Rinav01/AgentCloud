"""Tests covering Fix 1-7: failure classification, OOM retry, regression revert, duplicate stop, secret reconciliation, and DB mode."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from deployment import DeploymentOrchestrator, DeploymentState, DeploymentStore
from deployment_services import reconcile_analysis_with_secrets
from failure_classifier import FailureClass, classify_failure


def test_classifier_distinguishes_all_classes():
    db_c = classify_failure("test", "Cannot reach Postgres at host.docker.internal:5432", "[DB_PROBE] Connection refused")
    assert db_c.failure_class == FailureClass.INFRA_DB_UNREACHABLE
    assert not db_c.is_code_fixable

    sec_c = classify_failure("test", "Environment variable PAYPAL_CLIENT_SECRET is required", "")
    assert sec_c.failure_class == FailureClass.MISSING_SECRET
    assert not sec_c.is_code_fixable

    oom_c = classify_failure("build", "Command terminated with SIGKILL", "Killed", exit_code=137, oom_killed=True)
    assert oom_c.failure_class == FailureClass.BUILD_OOM
    assert not oom_c.is_code_fixable

    df_c = classify_failure("build", "failed to solve: COPY failed: file not found", "Step 4/8 : COPY . .")
    assert df_c.failure_class == FailureClass.DOCKERFILE_ERROR
    assert df_c.is_code_fixable

    nat_c1 = classify_failure("build", "Build failed", "Error: Cannot find module '../lightningcss.linux-x64-musl.node'")
    assert nat_c1.failure_class == FailureClass.NATIVE_BINARY_MISMATCH
    assert nat_c1.is_code_fixable

    nat_c2 = classify_failure("build", "npm run build failed", "Error: Cannot find module @rollup/rollup-linux-x64-musl. npm has a bug related to optional dependencies")
    assert nat_c2.failure_class == FailureClass.NATIVE_BINARY_MISMATCH
    assert nat_c2.is_code_fixable

    nat_c3 = classify_failure("build", "Build failed", "Error: Could not load the 'sharp' module using the linuxmusl-x64 runtime")
    assert nat_c3.failure_class == FailureClass.NATIVE_BINARY_MISMATCH
    assert nat_c3.is_code_fixable

    nat_c4 = classify_failure("build", "Prisma error", "PrismaClientInitializationError: Query engine binary for current platform 'linux-musl' could not be found")
    assert nat_c4.failure_class == FailureClass.NATIVE_BINARY_MISMATCH
    assert nat_c4.is_code_fixable

    nat_c5 = classify_failure("build", "Rolldown error", "Error: Cannot load @rolldown/binding-linux-x64-gnu (@emnapi/core)")
    assert nat_c5.failure_class == FailureClass.NATIVE_BINARY_MISMATCH
    assert nat_c5.is_code_fixable

    pm_c = classify_failure("build", "npm install failed", "npm error Cannot read properties of null (reading 'edgesOut')")
    assert pm_c.failure_class == FailureClass.PACKAGE_MANAGER_INTERNAL_ERROR
    assert not pm_c.is_code_fixable

    dep_c = classify_failure("build", "npm install failed", "npm ERR! ERESOLVE unable to resolve dependency tree")
    assert dep_c.failure_class == FailureClass.DEPENDENCY_CONFLICT
    assert not dep_c.is_code_fixable

    lock_c = classify_failure("build", "npm ci failed", "npm error `npm ci` can only install packages when your package.json and package-lock.json are in sync")
    assert lock_c.failure_class == FailureClass.LOCKFILE_ERROR
    assert not lock_c.is_code_fixable

    app_c = classify_failure("test", "Container exited with code 1 during startup", "TypeError: Cannot read properties of undefined")
    assert app_c.failure_class == FailureClass.APP_RUNTIME_ERROR
    assert app_c.is_code_fixable

    hp_c = classify_failure("health_check", "Live health probe failed for http://app.localhost:8080", "503")
    assert hp_c.failure_class == FailureClass.HEALTH_PROBE_FAILED


@pytest.mark.asyncio
async def test_oom_retries_once_without_llm_and_stops_on_second_oom():
    calls = {"builds": [], "heals": 0}

    class Services:
        async def clone(self, d):
            return {"sandbox_id": "sbx-1", "commit_sha": "abc123"}

        async def scan(self, d):
            return {"readiness": {"issues": []}, "environment": {"required_variables": [], "missing_secrets": []}}

        async def build(self, d, low_memory_mode: bool = False):
            calls["builds"].append(low_memory_mode)
            return {
                "success": False,
                "failure_reason": "The command 'npm run build' returned a non-zero code: 137",
                "logs": "Killed (SIGKILL)",
                "exit_code": 137,
                "oom_killed": True,
                "build_step": "Step 5/8",
            }

        async def heal_failure_detailed(self, *args, **kwargs):
            calls["heals"] += 1
            return {"changed": True, "files_changed": ["Dockerfile"]}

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
    dep = store.create({"name": "paypal", "full_name": "a34656/paypal"})
    orch = DeploymentOrchestrator(store, Services())
    res = await orch.run(dep.id, require_manual_approval=False)

    assert res.state == DeploymentState.FAILED
    assert calls["builds"] == [False, True]
    assert calls["heals"] == 0
    assert "Increase Docker memory to 6 GB" in (res.error or "")


@pytest.mark.asyncio
async def test_regression_reverts_dockerfile_and_marks_outcome_reverted():
    state_holder = {"df": "FROM node:22-alpine\nCOPY . .\nRUN npm run build\n", "builds": 0}

    class Services:
        async def clone(self, d):
            return {"sandbox_id": "sbx-reg", "commit_sha": "deadbeef"}

        async def scan(self, d):
            return {"readiness": {"issues": []}, "environment": {"required_variables": [], "missing_secrets": []}}

        async def read_dockerfile_snapshot(self, d):
            return ("Dockerfile", state_holder["df"])

        async def restore_dockerfile_snapshot(self, d, rel_path, content):
            state_holder["df"] = content
            return True

        async def build(self, d, low_memory_mode: bool = False):
            state_holder["builds"] += 1
            if state_holder["builds"] == 1:
                return {
                    "success": False,
                    "failure_reason": "COPY failed: prisma not found",
                    "logs": "Step 4/8 : RUN npm ci",
                    "build_step": "Step 4/8",
                }
            # Regression on an earlier step after patch!
            return {
                "success": False,
                "failure_reason": "COPY failed: syntax error on step 2",
                "logs": "Step 2/8 : FROM broken",
                "build_step": "Step 2/8",
            }

        async def heal_failure_detailed(self, d, stage, summary, **kwargs):
            state_holder["df"] = "FROM broken\n"
            return {"changed": True, "files_changed": ["Dockerfile"], "git_diff": "-FROM\n+FROM broken", "diagnosis": "Edited Dockerfile"}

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
    dep = store.create({"name": "regapp", "full_name": "u/regapp"})
    orch = DeploymentOrchestrator(store, Services())
    res = await orch.run(dep.id, require_manual_approval=False)

    assert res.state == DeploymentState.FAILED
    assert state_holder["df"].startswith("FROM node:22-alpine")
    timeline = res.remediation_timeline or (res.build_result or {}).get("_timeline") or []
    assert timeline and timeline[0]["outcome"] == "reverted"


@pytest.mark.asyncio
async def test_infra_db_unreachable_skips_llm_and_preserves_image_for_retry():
    calls = {"builds": 0, "tests": 0, "heals": 0}

    class Services:
        async def clone(self, d):
            return {"sandbox_id": "sbx-db", "commit_sha": "abc"}

        async def scan(self, d):
            return {"readiness": {"issues": []}, "environment": {"required_variables": [], "missing_secrets": []}}

        async def build(self, d, low_memory_mode: bool = False):
            calls["builds"] += 1
            return {"success": True, "image": "agentcloud/app-test:abc", "logs": "built"}

        async def compute_context_hash(self, d):
            return "ctx-hash-1"

        async def test(self, d, env):
            calls["tests"] += 1
            if calls["tests"] == 1:
                return {"passed": False, "failure_reason": "Cannot reach Postgres at host.docker.internal:5432", "logs": "[DB_PROBE] refused"}
            return {"passed": True, "port": 3000}

        async def heal_failure_detailed(self, *args, **kwargs):
            calls["heals"] += 1
            return {"changed": True}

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
    dep = store.create({"name": "dbapp", "full_name": "u/dbapp"})
    orch = DeploymentOrchestrator(store, Services())
    failed = await orch.run(dep.id, require_manual_approval=False)

    assert failed.state == DeploymentState.FAILED
    assert calls["builds"] == 1
    assert calls["heals"] == 0
    assert (failed.build_result or {}).get("success") is True

    # Retry from last good image -> must NOT rebuild image!
    ok = await orch.retry_from_last_good_image(dep.id)
    assert ok.state == DeploymentState.RUNNING
    assert calls["builds"] == 1
    assert calls["tests"] == 2


@pytest.mark.asyncio
async def test_duplicate_signature_stops_remediation_without_progress():
    calls = {"heals": 0}

    class Services:
        async def clone(self, d):
            return {"sandbox_id": "sbx-dup", "commit_sha": "abc"}

        async def scan(self, d):
            return {"readiness": {"issues": []}, "environment": {"required_variables": [], "missing_secrets": []}}

        async def build(self, d, low_memory_mode: bool = False):
            return {
                "success": False,
                "failure_reason": "COPY failed: missing src/index.ts",
                "logs": "Step 4/8 : COPY failed",
                "build_step": "Step 4/8",
            }

        async def heal_failure_detailed(self, *args, **kwargs):
            calls["heals"] += 1
            return {"changed": True, "files_changed": ["Dockerfile"], "diagnosis": "Touched Dockerfile"}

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
    dep = store.create({"name": "dupapp", "full_name": "u/dupapp"})
    orch = DeploymentOrchestrator(store, Services())
    res = await orch.run(dep.id, require_manual_approval=False)

    assert res.state == DeploymentState.FAILED
    # Same failure signature occurs twice -> stopped before wasting attempts 2 and 3
    assert calls["heals"] == 1
    assert "identical failure recurred" in (res.error or "").lower()


def test_reconcile_analysis_with_secrets_clears_provided_issues():
    raw_analysis = {
        "application_type": "frontend",
        "environment": {
            "required_variables": [
                {"key": "PAYPAL_CLIENT_SECRET", "category": "api_key", "secret": True, "provided": False},
                {"key": "DATABASE_URL", "category": "database", "secret": False, "provided": False},
            ],
            "missing_secrets": ["PAYPAL_CLIENT_SECRET"],
            "auto_generated_secrets": [],
        },
        "readiness": {
            "blocking_count": 2,
            "deployment_ready": False,
            "status": "blocked",
            "issues": [
                {"id": "SECRET_MISSING_PAYPAL_CLIENT_SECRET", "severity": "error", "deployment_blocking": True, "component": "environment", "message": "Missing"},
                {"id": "DATABASE_URL_MISSING", "severity": "error", "deployment_blocking": True, "component": "database", "message": "Missing DB"},
            ],
        },
    }
    reconciled = reconcile_analysis_with_secrets(raw_analysis, ["PAYPAL_CLIENT_SECRET"], db_mode="provisioned")
    assert reconciled["readiness"]["blocking_count"] == 0
    assert reconciled["readiness"]["deployment_ready"] is True
    assert reconciled["environment"]["missing_secrets"] == []


def test_deterministic_native_binary_fix():
    from deployment_services import _try_deterministic_native_binary_fix

    # 1. Alpine -> slim + apk libc6-compat removal
    df_alpine = (
        "FROM node:22-alpine AS builder\n"
        "RUN apk add --no-cache libc6-compat\n"
        "WORKDIR /app\n"
        "RUN npm ci\n"
        "RUN npm run build\n"
    )
    patched, diag = _try_deterministic_native_binary_fix(
        df_alpine, "Error: Cannot find module '../lightningcss.linux-x64-musl.node'"
    )
    assert patched is not None
    assert "FROM node:22-slim AS builder" in patched
    assert "apk add" not in patched
    assert "switched -alpine base image to -slim" in diag

    # 2. Already on slim -> does NOT blindly delete package-lock.json or rewrite npm ci
    df_slim = "FROM node:20-slim\nWORKDIR /app\nRUN npm ci --legacy-peer-deps\nRUN npm run build\n"
    patched2, diag2 = _try_deterministic_native_binary_fix(
        df_slim, "Error: Cannot find module '../lightningcss.linux-x64-gnu.node'"
    )
    assert patched2 is None
    assert diag2 == ""
