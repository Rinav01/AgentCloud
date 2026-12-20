import type { DeploymentRecord, DeploymentState } from "@/lib/api/types";

export type DeploymentCategory =
  | "active_pipeline"
  | "active_remediation"
  | "action_required"
  | "live"
  | "failed"
  | "stopped";

export type StageStatus =
  | "completed"
  | "active"
  | "gate"
  | "failed"
  | "pending";

export type FailureStageHint = "scan" | "build" | "remediation" | "deploy";

export interface StageStateSummary {
  status: StageStatus;
  subtext: string;
}

export interface ActivityPillDescriptor {
  label: string;
  tone: "indigo" | "blue" | "amber" | "emerald" | "rose" | "zinc";
  pulsing: boolean;
}

export interface DeploymentPhaseSummary {
  normalizedState: DeploymentState;
  category: DeploymentCategory;
  isLive: boolean;
  isFailed: boolean;
  isStopped: boolean;
  isActionRequired: boolean;
  isRemediationWorking: boolean;
  isPipelineWorking: boolean;
  isAgentWorking: boolean;
  showSignOffGate: boolean;
  activityPill: ActivityPillDescriptor | null;
  stages: {
    1: StageStateSummary;
    2: StageStateSummary;
    3: StageStateSummary;
    4: StageStateSummary;
  };
}

const KNOWN_STATES: ReadonlySet<string> = new Set([
  "QUEUED",
  "REPOSITORIES_UPLOADED",
  "CLONING",
  "INSTALLING",
  "SCANNING",
  "SCAN_COMPLETED",
  "CONFIGURATION_READY",
  "SANDBOX_PROVISIONING",
  "TESTING",
  "REMEDIATION_REQUIRED",
  "REMEDIATING",
  "RE_TESTING",
  "AWAITING_APPROVAL",
  "AWAITING_SECRETS",
  "BUILDING",
  "PASSED",
  "BLOCKED",
  "DEPLOYING",
  "HEALTH_CHECKING",
  "RUNNING",
  "LIVE",
  "STOPPED",
  "FAILED",
  "ERROR",
  "CANCELLING",
  "CANCELLED",
]);

const STAGE1_ACTIVE_STATES: ReadonlySet<DeploymentState> = new Set([
  "QUEUED",
  "REPOSITORIES_UPLOADED",
  "CLONING",
  "INSTALLING",
  "SCANNING",
]);

const STAGE2_ACTIVE_STATES: ReadonlySet<DeploymentState> = new Set([
  "SCAN_COMPLETED",
  "CONFIGURATION_READY",
  "SANDBOX_PROVISIONING",
  "BUILDING",
  "TESTING",
]);

const REMEDIATION_ACTIVE_STATES: ReadonlySet<DeploymentState> = new Set([
  "REMEDIATION_REQUIRED",
  "REMEDIATING",
  "RE_TESTING",
]);

const STAGE4_ACTIVE_STATES: ReadonlySet<DeploymentState> = new Set([
  "PASSED",
  "DEPLOYING",
  "HEALTH_CHECKING",
]);

const PIPELINE_WORKING_STATES: ReadonlySet<DeploymentState> = new Set([
  ...STAGE1_ACTIVE_STATES,
  ...STAGE2_ACTIVE_STATES,
  ...STAGE4_ACTIVE_STATES,
  "CANCELLING",
]);

/**
 * Normalize backend or legacy status strings into a canonical DeploymentState.
 */
export function normalizeDeploymentState(
  raw?: DeploymentState | string | null
): DeploymentState {
  if (!raw) return "QUEUED";
  const upper = String(raw).trim().toUpperCase();
  if (upper === "PROJECT_CREATED" || upper === "PENDING") return "QUEUED";
  if (upper === "DEPLOYED" || upper === "ACTIVE") return "LIVE";
  if (KNOWN_STATES.has(upper)) {
    return upper as DeploymentState;
  }
  return "QUEUED";
}

/**
 * Single cross-tab resolver for the effective deployment state.
 */
export function resolveEffectiveDeploymentState({
  queryState,
  streamState,
  streamConnected,
  fallback = "QUEUED",
}: {
  queryState?: DeploymentState | string | null;
  streamState?: DeploymentState | string | null;
  streamConnected?: boolean;
  fallback?: DeploymentState;
}): DeploymentState {
  const normStream = streamState ? normalizeDeploymentState(streamState) : null;
  const normQuery = queryState ? normalizeDeploymentState(queryState) : null;

  if (streamConnected && normStream && normStream !== "QUEUED") {
    return normStream;
  }
  if (normQuery) {
    return normQuery;
  }
  if (normStream && normStream !== "QUEUED") {
    return normStream;
  }
  return fallback;
}

function formatAttemptCount(attempts: number, maxAttempts: number): string {
  if (attempts <= maxAttempts) {
    return `Verified (${attempts}/${maxAttempts})`;
  }
  return `Verified (${attempts} attempts)`;
}

/**
 * Compute consistent category, activity flags, and 4-stage stepper state
 * from a canonical DeploymentState.
 */
export function getDeploymentPhaseSummary(
  state?: DeploymentState | string | null,
  opts?: {
    remediationAttempts?: number;
    maxAttempts?: number;
    liveContainerRunning?: boolean;
    failureStage?: FailureStageHint | null;
  }
): DeploymentPhaseSummary {
  const s = normalizeDeploymentState(state);
  const attempts = Math.max(0, opts?.remediationAttempts ?? 0);
  const maxAttempts = Math.max(1, opts?.maxAttempts ?? 3);

  const isLive = s === "RUNNING" || s === "LIVE";
  const isFailed = s === "FAILED" || s === "ERROR" || s === "CANCELLED";
  const isStopped = s === "STOPPED";
  const isActionRequired =
    s === "AWAITING_SECRETS" || s === "AWAITING_APPROVAL" || s === "BLOCKED";
  const isRemediationWorking = REMEDIATION_ACTIVE_STATES.has(s);
  const isPipelineWorking = PIPELINE_WORKING_STATES.has(s);
  const isAgentWorking = isRemediationWorking || isPipelineWorking;
  const showSignOffGate = s === "AWAITING_APPROVAL" || s === "BLOCKED";

  let category: DeploymentCategory = "active_pipeline";
  if (isLive) category = "live";
  else if (isFailed) category = "failed";
  else if (isStopped) category = "stopped";
  else if (isActionRequired) category = "action_required";
  else if (isRemediationWorking) category = "active_remediation";

  let activityPill: ActivityPillDescriptor | null = null;
  if (isRemediationWorking) {
    activityPill = {
      label: s === "RE_TESTING" ? "Verifying AI fix" : "AI Agent working",
      tone: "indigo",
      pulsing: true,
    };
  } else if (isPipelineWorking) {
    activityPill = {
      label: "Pipeline active",
      tone: "blue",
      pulsing: true,
    };
  } else if (isActionRequired) {
    activityPill = {
      label: "Action needed",
      tone: "amber",
      pulsing: true,
    };
  }

  // Stage 1: Repository Scan
  let stage1: StageStateSummary = {
    status: "completed",
    subtext: "Readiness verified",
  };
  if (s === "BLOCKED") {
    stage1 = { status: "gate", subtext: "Blocked by scan findings" };
  } else if (isFailed && (opts?.failureStage === "scan" || (opts?.failureStage == null && attempts === 0))) {
    stage1 = {
      status: "failed",
      subtext: `Stopped (${s.toLowerCase()})`,
    };
  } else if (STAGE1_ACTIVE_STATES.has(s)) {
    const subtextMap: Partial<Record<DeploymentState, string>> = {
      QUEUED: "Preparing workspace...",
      REPOSITORIES_UPLOADED: "Preparing workspace...",
      CLONING: "Fetching Git branch...",
      INSTALLING: "Checking manifests...",
      SCANNING: "Scanning framework & ports...",
    };
    stage1 = {
      status: "active",
      subtext: subtextMap[s] || "Scanning repository...",
    };
  }

  // Stage 2: Sandbox & Tests
  let stage2: StageStateSummary = {
    status: "pending",
    subtext: "Isolated container build",
  };
  if (isLive || isStopped || STAGE4_ACTIVE_STATES.has(s) || s === "AWAITING_APPROVAL") {
    stage2 = { status: "completed", subtext: "Sandbox build & tests passed" };
  } else if (s === "AWAITING_SECRETS") {
    stage2 = { status: "gate", subtext: "Add required app secrets" };
  } else if (s === "RE_TESTING") {
    stage2 = { status: "active", subtext: "Re-testing AI patch..." };
  } else if (s === "REMEDIATION_REQUIRED" || s === "REMEDIATING") {
    stage2 = { status: "pending", subtext: "Waiting for AI fix..." };
  } else if (STAGE2_ACTIVE_STATES.has(s)) {
    const subtextMap: Partial<Record<DeploymentState, string>> = {
      SCAN_COMPLETED: "Preparing sandbox...",
      CONFIGURATION_READY: "Starting sandbox build...",
      SANDBOX_PROVISIONING: "Starting 512 MB sandbox...",
      BUILDING: "Building container image...",
      TESTING: "Running health probes...",
    };
    stage2 = {
      status: "active",
      subtext: subtextMap[s] || "Testing in sandbox...",
    };
  } else if (isFailed) {
    if (opts?.failureStage === "build") {
      stage2 = { status: "failed", subtext: "Build / test failed" };
    } else if (opts?.failureStage === "deploy" || opts?.failureStage === "remediation" || attempts > 0) {
      stage2 = { status: "completed", subtext: "Sandbox build ran" };
    }
  }

  // Stage 3: AI Remediation
  let stage3: StageStateSummary = {
    status: "pending",
    subtext: "Runs if build/test fails",
  };
  if (s === "REMEDIATION_REQUIRED" || s === "REMEDIATING") {
    const displayAttempt = Math.max(1, attempts);
    const attemptLabel =
      displayAttempt <= maxAttempts
        ? `Attempt ${displayAttempt}/${maxAttempts}`
        : `${displayAttempt} attempts`;
    stage3 = {
      status: "active",
      subtext: `${attemptLabel}: ${s.replace(/_/g, " ")}`,
    };
  } else if (s === "RE_TESTING") {
    stage3 = { status: "active", subtext: "Verifying patch in sandbox..." };
  } else if (s === "AWAITING_APPROVAL") {
    stage3 = { status: "gate", subtext: "Awaiting your sign-off" };
  } else if (isLive || isStopped || STAGE4_ACTIVE_STATES.has(s)) {
    stage3 = {
      status: "completed",
      subtext:
        attempts > 0
          ? formatAttemptCount(attempts, maxAttempts)
          : "No fixes required",
    };
  } else if (isFailed && (opts?.failureStage === "remediation" || (opts?.failureStage == null && attempts > 0))) {
    stage3 = {
      status: "failed",
      subtext: `Stopped (${s.toLowerCase()})`,
    };
  }

  // Stage 4: Production Deploy
  let stage4: StageStateSummary = {
    status: "pending",
    subtext: "HTTPS edge & health probe",
  };
  if (isLive) {
    stage4 = { status: "completed", subtext: "Live & HTTP 2xx healthy" };
  } else if (isStopped) {
    stage4 = { status: "pending", subtext: "Container stopped" };
  } else if (STAGE4_ACTIVE_STATES.has(s)) {
    stage4 = { status: "active", subtext: "Promoting live endpoint..." };
  } else if (isFailed && opts?.failureStage === "deploy") {
    stage4 = { status: "failed", subtext: "Cutover health check failed" };
  }

  return {
    normalizedState: s,
    category,
    isLive,
    isFailed,
    isStopped,
    isActionRequired,
    isRemediationWorking,
    isPipelineWorking,
    isAgentWorking,
    showSignOffGate,
    activityPill,
    stages: {
      1: stage1,
      2: stage2,
      3: stage3,
      4: stage4,
    },
  };
}

const RUN_START_EVENT_STATES = new Set([
  "REPOSITORIES_UPLOADED",
  "QUEUED",
  "CLONING",
]);

/**
 * Determine the start timestamp (ms) of the *current* deployment/remediation run,
 * rather than using the original project creation timestamp from days earlier.
 */
export function getActiveRunStartMs(
  deployment?: DeploymentRecord | null
): number | null {
  if (!deployment) return null;
  const events = deployment.events || [];
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const evt = events[i];
    const evtState = String(evt?.state || evt?.stage || "").toUpperCase();
    if (RUN_START_EVENT_STATES.has(evtState)) {
      const rawTs = evt?.at || evt?.timestamp;
      if (rawTs) {
        const ms = Date.parse(rawTs);
        if (!Number.isNaN(ms)) return ms;
      }
    }
  }
  if (deployment.updated_at) {
    const updatedMs = Date.parse(deployment.updated_at);
    if (!Number.isNaN(updatedMs)) return updatedMs;
  }
  if (deployment.created_at) {
    const createdMs = Date.parse(deployment.created_at);
    if (!Number.isNaN(createdMs)) return createdMs;
  }
  return null;
}
