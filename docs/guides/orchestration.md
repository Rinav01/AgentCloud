# Deployment Orchestration & AI Remediation Guide

This guide explains AgentCloud's durable deployment state machine, optimistic concurrency control (OCC), AI remediation loop, cryptographic approval gates, and automated rollback on live health-probe failure.

## Table of Contents

- [Deployment State Machine](#deployment-state-machine)
- [Pipeline Stages](#pipeline-stages)
- [Cryptographic Approval Gates & Integrity](#cryptographic-approval-gates--integrity)
- [AI Remediation Loop](#ai-remediation-loop)
- [Automated Rollback](#automated-rollback)
- [Related Documentation](#related-documentation)

---

## Deployment State Machine

```mermaid
stateDiagram-v2
    [*] --> QUEUED
    QUEUED --> SCANNING
    SCANNING --> SCAN_COMPLETED
    SCAN_COMPLETED --> SANDBOX_PROVISIONING
    SANDBOX_PROVISIONING --> TESTING
    TESTING --> PASSED
    TESTING --> REMEDIATION_REQUIRED : Test / Build Failure
    REMEDIATION_REQUIRED --> REMEDIATING
    REMEDIATING --> RE_TESTING
    RE_TESTING --> PASSED
    RE_TESTING --> REMEDIATION_REQUIRED : Retry (max 3)
    RE_TESTING --> FAILED : Budget Exhausted
    PASSED --> BLOCKED : Manual Approval Gate
    BLOCKED --> DEPLOYING : Valid Hash & Non-Expired Approval
    PASSED --> DEPLOYING : Auto-Approved
    DEPLOYING --> RUNNING : Live HTTP 2xx Verified
    DEPLOYING --> FAILED_ROLLED_BACK : Probe Failed (Rolled Back)
    DEPLOYING --> ERROR : Fatal / Rollback Unavailable
```

---

## Pipeline Stages

| Stage | Component | Behavior |
| :--- | :--- | :--- |
| **1. Ownership & Intake** | `deployment_routes.py` | Verifies session ownership and linked GitHub `installation_id` (`get_linked_installation_ids`) plus repository membership before minting tokens. |
| **2. Readiness Scan** | `services/repo-scanner/analyzer/` | Checks 7 deployment readiness items (stack, build/start commands, port, health endpoint, lockfile, user secrets vs auto-generated platform secrets). |
| **3. Build & Smoke Test** | `services/docker-tester/src/builder.py`, `app_runtime.py` | Builds image with memory/CPU/shm limits; runs smoke probe on an isolated network without `host-gateway`. |
| **4. AI Remediation** | `services/repo-scanner/agent/remediation_agent.py` | Triggered automatically (up to 3 attempts) with per-deployment locking; every tool call is authorized by the fail-closed `PolicyEngine` and scrubbed by `SecretRedactor`. |
| **5. Approval & Sealing** | `orchestrator.py`, `deployment_state.py` | Computes SHA-256 `approved_artifact_hash` over sandbox ID, commit SHA, attempt number, and exact `git_diff`. |
| **6. Blue/Green Deploy & Probe** | `app_runtime.py`, `deployment_services.py` | Starts `app-<slug>-next`, verifies startup health, swaps traffic, and runs non-redirecting HTTP 2xx live probes. |

---

## Cryptographic Approval Gates & Integrity

When `require_manual_approval=true`, the orchestrator transitions the deployment to `BLOCKED` with:
- `approved_artifact_hash = compute_workspace_artifact_hash(sandbox_id, commit_sha, attempt, git_diff)`
- `approval_expires_at = now + 15 minutes`

On `POST /deployments/{id}/approve`:
1. Caller authentication and deployment ownership are verified.
2. Expired approvals return **HTTP 410 Gone**.
3. Artifact hash mismatches (constant-time `hmac.compare_digest`) return **HTTP 409 Conflict**.
4. Stage 6 re-computes the workspace hash immediately prior to `deploy_artifact()` to block TOCTOU tampering, and records an immutable `deployment.approve` entry in `security_audit_events`.

---

## AI Remediation Loop

| Guardrail | Limit / Enforcement |
| :--- | :--- |
| **Max Remediation Attempts** | 3 attempts per pipeline run |
| **Max Tool Calls / Attempt** | 40 tool calls (`MAX_TOOL_CALLS_PER_ATTEMPT`) |
| **Command Timeout** | 20s per command, 180s total wall-clock budget |
| **Policy Enforcement** | Every tool call passes through `guardrails.policy_engine.PolicyEngine` (fail-closed) |
| **Secret Redaction** | Tool arguments, stdout/stderr, diffs, and SSE events scrubbed via `guardrails.secret_redactor` |

---

## Automated Rollback

1. During blue/green deploy (`AppDeployer.deploy`), `docker-tester` records the currently running container's `previous_image`.
2. If the replacement container fails startup checks, `-next` is removed immediately and the existing container remains live.
3. If post-deploy live verification (`verify_health`) fails, `PipelineOrchestrator` invokes `deployer.rollback(handle, previous_image=record.previous_stable_image)` and transitions the deployment to `FAILED_ROLLED_BACK` with diagnostic details.

---

## Related Documentation

- [System Architecture Overview](../architecture/overview.md)
- [Docker Sandbox Guide](sandbox.md)
- [Production Security Hardening](../security/hardening.md)
- [API Reference Guide](../api/README.md)
- [Back to Top](#deployment-orchestration--ai-remediation-guide)
