"""orchestrator.py
------------------
Core workflow orchestrator for Member 4:
- Validates repository commit SHA
- Classifies failures (remediable vs. security blockers vs. infra errors)
- Manages AI remediation loop with max retry limits
- Computes cryptographic workspace hash for approved artifacts
- Enforces strict pre-deployment gates
- Dispatches deployment to Member 6 with health verification
- Guarantees idempotent cleanup on success, failure, and cancellation
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone, timedelta
import hashlib
import logging
from dataclasses import dataclass
from typing import Optional

from adapters.contracts import (
    AnalyzerAdapter,
    SandboxAdapter,
    TesterAdapter,
    AgentAdapter,
    DeployerAdapter,
    ValidatedScanReport,
    SandboxHandle,
    TestResult,
    RemediationResult,
    DeploymentHandle,
    IssueSeverity,
    NormalizedIssue,
    RevisionNotFoundError,
    ReportSchemaMismatchError,
    TransientInfrastructureError,
    HealthCheckTimeoutError,
)
from approval_policy import (
    GATE_AWAITING_SIGNOFF,
    GATE_MISSING_DIGEST,
    GATE_TESTS_FAILED,
    SECURITY_BLOCKER_PREFIX,
)
from deployment_state import (
    DeploymentRecord,
    DeploymentState,
    DurableDeploymentStore,
    RemediationAttemptRecord,
    GateValidationError,
)

logger = logging.getLogger("agentcloud.backend.orchestrator")


@dataclass
class OrchestratorConfig:
    max_remediation_attempts: int = 3
    max_infra_retries: int = 2
    infra_retry_backoff_sec: float = 0.5
    require_manual_approval: bool = False


class PipelineOrchestrator:
    def __init__(
        self,
        store: DurableDeploymentStore,
        analyzer: AnalyzerAdapter,
        sandbox: SandboxAdapter,
        tester: TesterAdapter,
        agent: AgentAdapter,
        deployer: DeployerAdapter,
        config: Optional[OrchestratorConfig] = None,
    ) -> None:
        self.store = store
        self.analyzer = analyzer
        self.sandbox = sandbox
        self.tester = tester
        self.agent = agent
        self.deployer = deployer
        self.config = config or OrchestratorConfig()

    async def execute(self, deployment_id: str) -> DeploymentRecord:
        """Run the end-to-end deployment orchestration pipeline."""
        record = self.store.get(deployment_id)
        if not record:
            raise KeyError(f"Deployment {deployment_id} not found")

        active_sandbox: Optional[SandboxHandle] = None

        try:
            # -------------------------------------------------------------
            # Stage 1: Analyzer & Revision Verification
            # -------------------------------------------------------------
            record = self.store.transition(
                deployment_id,
                DeploymentState.SCANNING,
                expected_version=record.version,
            )

            scan_report = await self.analyzer.scan_repository(
                record.repository,
                target_revision=record.initial_commit_sha,
            )

            # Guardrail: Check commit SHA integrity
            if record.initial_commit_sha and scan_report.commit_sha != record.initial_commit_sha:
                raise RevisionNotFoundError(
                    f"Analyzed SHA {scan_report.commit_sha} does not match requested SHA {record.initial_commit_sha}"
                )

            record = self.store.transition(
                deployment_id,
                DeploymentState.SCAN_COMPLETED,
                expected_version=record.version,
                scan_report=scan_report,
            )

            # Check if there are non-remediable security blockers from scanner
            security_blockers = [
                i for i in scan_report.issues
                if i.severity == IssueSeverity.BLOCKER and not i.remediable_by_agent
            ]
            if security_blockers:
                reason = f"{SECURITY_BLOCKER_PREFIX}: {security_blockers[0].message}"
                return self.store.transition(
                    deployment_id,
                    DeploymentState.BLOCKED,
                    expected_version=record.version,
                    error=reason,
                )

            # -------------------------------------------------------------
            # Stage 2: Ephemeral Sandbox Creation (with Infra Retry)
            # -------------------------------------------------------------
            record = self.store.transition(
                deployment_id,
                DeploymentState.SANDBOX_PROVISIONING,
                expected_version=record.version,
            )

            active_sandbox = await self._provision_sandbox_with_retry(record)
            record = self.store.transition(
                deployment_id,
                DeploymentState.TESTING,
                expected_version=record.version,
                sandbox_id=active_sandbox.sandbox_id,
            )

            # -------------------------------------------------------------
            # Stage 3: Testing & Remediation Loop
            # -------------------------------------------------------------
            test_passed = False
            remediation_attempt = 0

            while not test_passed:
                test_result = await self.tester.run_tests(active_sandbox, scan_report)
                record.last_test_result = test_result
                if hasattr(self.store, "update_fields"):
                    self.store.update_fields(deployment_id, last_test_result=test_result)

                # Check if test passed and no active blockers
                if test_result.passed:
                    test_passed = True
                    break

                # If test failed, check remediation budget
                remediation_attempt += 1
                if remediation_attempt > self.config.max_remediation_attempts:
                    reason = f"Exhausted max remediation attempts ({self.config.max_remediation_attempts}). Last error: {test_result.error_summary}"
                    return self.store.transition(
                        deployment_id,
                        DeploymentState.FAILED,
                        expected_version=record.version,
                        error=reason,
                    )

                # Transition to REMEDIATION_REQUIRED then REMEDIATING
                record = self.store.transition(
                    deployment_id,
                    DeploymentState.REMEDIATION_REQUIRED,
                    expected_version=record.version,
                    error=test_result.error_summary,
                )

                record = self.store.transition(
                    deployment_id,
                    DeploymentState.REMEDIATING,
                    expected_version=record.version,
                )

                # Filter remediable issues
                remediable_issues = [i for i in scan_report.issues if i.remediable_by_agent]
                remediation_outcome = await self.agent.remediate_issues(
                    sandbox=active_sandbox,
                    issues=remediable_issues,
                    analysis=scan_report,
                    test_failure_summary=test_result.error_summary,
                    attempt=remediation_attempt,
                )

                # Record the remediation diff into immutable audit history
                attempt_record = RemediationAttemptRecord(
                    attempt_number=remediation_attempt,
                    git_diff=remediation_outcome.git_diff,
                    files_modified=remediation_outcome.files_modified,
                )
                if hasattr(self.store, "record_remediation_attempt"):
                    self.store.record_remediation_attempt(deployment_id, attempt_record)
                if attempt_record not in record.remediation_history:
                    record.remediation_history.append(attempt_record)

                if remediation_outcome.status == "FAILED":
                    reason = f"AI agent failed to resolve defects on attempt {remediation_attempt}: {remediation_outcome.error}"
                    return self.store.transition(
                        deployment_id,
                        DeploymentState.FAILED,
                        expected_version=record.version,
                        error=reason,
                    )

                # Transition to RE_TESTING
                record = self.store.transition(
                    deployment_id,
                    DeploymentState.RE_TESTING,
                    expected_version=record.version,
                )

            # -------------------------------------------------------------
            # Stage 4: Freeze Workspace & Compute Immutable Artifact Hash
            # -------------------------------------------------------------
            from deployment_state import compute_workspace_artifact_hash

            combined_diff = "\n".join(
                getattr(attempt, "git_diff", "") or ""
                for attempt in (record.remediation_history or [])
            )
            approved_artifact_hash = compute_workspace_artifact_hash(
                active_sandbox.sandbox_id,
                scan_report.commit_sha,
                remediation_attempt,
                combined_diff,
            )

            record = self.store.transition(
                deployment_id,
                DeploymentState.PASSED,
                expected_version=record.version,
                approved_artifact_hash=approved_artifact_hash,
                last_test_result=record.last_test_result,
            )

            # -------------------------------------------------------------
            # Stage 5: Enforce Pre-Deployment Gates
            # -------------------------------------------------------------
            gate_error = self._evaluate_deployment_gates(record)
            if gate_error:
                approval_expires_at = datetime.now(timezone.utc) + timedelta(minutes=15)
                return self.store.transition(
                    deployment_id,
                    DeploymentState.BLOCKED,
                    expected_version=record.version,
                    error=gate_error,
                    approval_expires_at=approval_expires_at,
                )

            # -------------------------------------------------------------
            # Stage 6: Approved Deployment Execution, Integrity Check & Rollback
            # -------------------------------------------------------------
            import hmac as _hmac

            recomputed_diff = "\n".join(
                getattr(attempt, "git_diff", "") or ""
                for attempt in (record.remediation_history or [])
            )
            recomputed_hash = compute_workspace_artifact_hash(
                active_sandbox.sandbox_id,
                scan_report.commit_sha,
                remediation_attempt,
                recomputed_diff,
            )
            if not record.approved_artifact_hash or not _hmac.compare_digest(
                recomputed_hash, record.approved_artifact_hash
            ):
                raise GateValidationError(
                    "Artifact hash mismatch detected prior to deployment; re-review required"
                )

            record = self.store.transition(
                deployment_id,
                DeploymentState.DEPLOYING,
                expected_version=record.version,
            )

            deployment_handle = await self.deployer.deploy_artifact(
                sandbox=active_sandbox,
                artifact_hash=approved_artifact_hash,
                analysis=scan_report,
            )

            # Verify live health status; automatically roll back if probe fails
            healthy = await self.deployer.verify_health(deployment_handle)
            if not healthy:
                rollback_fn = getattr(self.deployer, "rollback", None)
                if callable(rollback_fn):
                    try:
                        await rollback_fn(
                            deployment_handle,
                            previous_image=record.previous_stable_image,
                        )
                        return self.store.transition(
                            deployment_id,
                            DeploymentState.FAILED_ROLLED_BACK,
                            expected_version=record.version,
                            deployment_handle=deployment_handle,
                            error=(
                                "Live verification probe failed; automatically rolled back to previous stable image"
                                + (f" ({record.previous_stable_image})" if record.previous_stable_image else "")
                            ),
                        )
                    except Exception as rb_exc:
                        logger.error("Automated rollback failed for %s: %s", deployment_id, rb_exc)
                raise HealthCheckTimeoutError("Deployment health checks failed or timed out")

            return self.store.transition(
                deployment_id,
                DeploymentState.RUNNING,
                expected_version=record.version,
                deployment_handle=deployment_handle,
            )

        except Exception as exc:
            logger.error(f"Pipeline error for deployment {deployment_id}: {exc}", exc_info=True)
            current = self.store.get(deployment_id)
            if current and current.state not in {
                DeploymentState.FAILED,
                DeploymentState.BLOCKED,
                DeploymentState.RUNNING,
                DeploymentState.CANCELLED,
                DeploymentState.ERROR,
            }:
                return self.store.transition(
                    deployment_id,
                    DeploymentState.ERROR,
                    expected_version=current.version,
                    error=str(exc),
                )
            raise
        finally:
            # Stage 7: Guaranteed Idempotent Cleanup
            if active_sandbox:
                try:
                    await self.sandbox.destroy_sandbox(active_sandbox.sandbox_id)
                except Exception as cleanup_err:
                    logger.warning(f"Failed to destroy sandbox {active_sandbox.sandbox_id}: {cleanup_err}")

    async def cancel(self, deployment_id: str) -> DeploymentRecord:
        """Gracefully cancel an active deployment job."""
        record = self.store.get(deployment_id)
        if not record:
            raise KeyError(f"Deployment {deployment_id} not found")

        if record.state in {DeploymentState.RUNNING, DeploymentState.FAILED, DeploymentState.CANCELLED, DeploymentState.ERROR}:
            return record

        record = self.store.transition(
            deployment_id,
            DeploymentState.CANCELLING,
            expected_version=record.version,
        )

        # Cleanup sandbox if active
        if record.sandbox_id:
            try:
                await self.sandbox.destroy_sandbox(record.sandbox_id)
            except Exception:
                pass

        return self.store.transition(
            deployment_id,
            DeploymentState.CANCELLED,
            expected_version=record.version,
        )

    async def _provision_sandbox_with_retry(self, record: DeploymentRecord) -> SandboxHandle:
        """Retry transient infrastructure errors with backoff."""
        attempts = 0
        while True:
            try:
                attempts += 1
                return await self.sandbox.create_sandbox(
                    workspace_path=f"/tmp/workspaces/{record.id}"
                )
            except TransientInfrastructureError as err:
                if attempts > self.config.max_infra_retries:
                    raise
                await asyncio.sleep(self.config.infra_retry_backoff_sec * attempts)

    def _evaluate_deployment_gates(self, record: DeploymentRecord) -> Optional[str]:
        """Pre-deployment verification gatekeeper."""
        if not record.approved_artifact_hash:
            return GATE_MISSING_DIGEST
        if not (record.last_test_result and record.last_test_result.passed):
            return GATE_TESTS_FAILED
        if record.requires_manual_approval and not record.approved_by:
            return GATE_AWAITING_SIGNOFF
        return None
