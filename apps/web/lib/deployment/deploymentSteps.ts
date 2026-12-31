import type { DeploymentRecord, DeploymentState } from "@/lib/api/types";

export type StepId = "code" | "scan" | "secrets" | "build" | "repair" | "approve" | "live";

export const STEP_LABELS: Record<StepId, string> = {
  code: "Get code",
  scan: "Analyse",
  secrets: "Secrets",
  build: "Build & test",
  repair: "AI fix",
  approve: "Approve",
  live: "Go live",
};

const ORDER: StepId[] = ["code", "scan", "secrets", "build", "repair", "approve", "live"];

const STATE_STEP: Partial<Record<DeploymentState, StepId>> = {
  QUEUED: "code",
  REPOSITORIES_UPLOADED: "code",
  CLONING: "code",
  INSTALLING: "code",
  SCANNING: "scan",
  SCAN_COMPLETED: "scan",
  AWAITING_SECRETS: "secrets",
  CONFIGURATION_READY: "secrets",
  SANDBOX_PROVISIONING: "build",
  BUILDING: "build",
  TESTING: "build",
  REMEDIATION_REQUIRED: "repair",
  REMEDIATING: "repair",
  RE_TESTING: "repair",
  AWAITING_APPROVAL: "approve",
  PASSED: "live",
  DEPLOYING: "live",
  HEALTH_CHECKING: "live",
  RUNNING: "live",
  LIVE: "live",
  STOPPED: "live",
};

/** A failed or cancelled run has no state of its own for where it stopped, so read it from what it left behind. */
function stoppedAt(d: DeploymentRecord): StepId {
  if (d.remediation_timeline?.length) return "repair";
  if ((d.scan_report?.blocking_count ?? 0) > 0) return "scan";
  if (d.last_test_result) return d.last_test_result.passed ? "live" : "build";
  if (d.scan_report || d.sandbox_id) return "build";
  return "code";
}

function currentStep(d: DeploymentRecord, state: DeploymentState): StepId {
  if (state === "BLOCKED") {
    if (d.block_reason === "awaiting_signoff") return "approve";
    return (d.scan_report?.blocking_count ?? 0) > 0 ? "scan" : "build";
  }
  return STATE_STEP[state] ?? stoppedAt(d);
}

export interface DeploymentSteps {
  current: StepId;
  /** The steps to name in the progress line, in order. */
  steps: StepId[];
}

/** Which step a deployment is on, and which steps its progress line shows. */
export function getDeploymentSteps(d: DeploymentRecord, state: DeploymentState): DeploymentSteps {
  const current = currentStep(d, state);
  const steps = ORDER.filter((id) => {
    if (id === current) return true;
    // The AI fix and the approval appear only when they apply.
    if (id === "repair") return Boolean(d.remediation_timeline?.length);
    if (id === "approve") return Boolean(d.requires_manual_approval || d.approved_by);
    return true;
  });
  return { current, steps };
}
