import type { DeploymentState } from "@/lib/api/types";
import { describeDeploymentState } from "@/lib/deployment/stateCopy";
import type { LogLine } from "@/lib/hooks/useDeploymentStream";

export type RedeployPhaseId =
  | "clone_scan"
  | "containerize"
  | "build"
  | "test"
  | "deploy";

export const REDEPLOY_PHASES: ReadonlyArray<{
  id: RedeployPhaseId;
  label: string;
}> = [
  { id: "clone_scan", label: "Clone & Scan" },
  { id: "containerize", label: "Containerize" },
  { id: "build", label: "Build Image" },
  { id: "test", label: "Sandbox Test" },
  { id: "deploy", label: "Live Deploy" },
];

export interface RedeployLiveProgress {
  isActive: boolean;
  isCompleted: boolean;
  isPaused: boolean;
  activePhaseIndex: number;
  activePhase: RedeployPhaseId;
  progressPct: number;
  stageBadgeLabel: string;
  currentActionLabel: string;
  pausedReason: "secrets" | "approval" | null;
}

export interface ParseRedeployProgressInput {
  pipelineState: DeploymentState;
  liveLogs?: LogLine[];
  optimisticQueued?: boolean;
  wasTriggeredInSession?: boolean;
  remediationActive?: boolean;
}

const ACTIVE_REDEPLOY_STATES: ReadonlySet<DeploymentState> = new Set([
  "QUEUED",
  "CLONING",
  "SCANNING",
  "SCAN_COMPLETED",
  "INSTALLING",
  "CONFIGURATION_READY",
  "SANDBOX_PROVISIONING",
  "BUILDING",
  "TESTING",
  "PASSED",
  "DEPLOYING",
  "HEALTH_CHECKING",
]);

const PHASE_INDEX_BY_STATE: Partial<Record<DeploymentState, number>> = {
  QUEUED: 0,
  CLONING: 0,
  SCANNING: 0,
  SCAN_COMPLETED: 0,
  INSTALLING: 1,
  CONFIGURATION_READY: 1,
  SANDBOX_PROVISIONING: 1,
  BUILDING: 2,
  TESTING: 3,
  PASSED: 3,
  DEPLOYING: 4,
  HEALTH_CHECKING: 4,
  RUNNING: 4,
  LIVE: 4,
};

function stripAnsiLog(text: string): string {
  return text
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/\[[0-9;]*m/g, "")
    .trim();
}

/**
 * Derive live redeployment progress, active milestone, and log ticker from
 * deployment state, SSE logs, and optimistic queued status.
 */
export function parseRedeployProgress({
  pipelineState,
  liveLogs = [],
  optimisticQueued = false,
  wasTriggeredInSession = false,
  remediationActive = false,
}: ParseRedeployProgressInput): RedeployLiveProgress {
  if (remediationActive) {
    return {
      isActive: false,
      isCompleted: false,
      isPaused: false,
      activePhaseIndex: 0,
      activePhase: "clone_scan",
      progressPct: 0,
      stageBadgeLabel: "Auto-Healing",
      currentActionLabel: "",
      pausedReason: null,
    };
  }

  const isInActiveState = ACTIVE_REDEPLOY_STATES.has(pipelineState);
  const isActive = Boolean(optimisticQueued || isInActiveState);
  const isCompleted =
    !isActive &&
    wasTriggeredInSession &&
    (pipelineState === "RUNNING" || pipelineState === "LIVE");
  const isPaused =
    !isActive &&
    wasTriggeredInSession &&
    (pipelineState === "AWAITING_SECRETS" ||
      pipelineState === "AWAITING_APPROVAL");

  const effectiveDescriptorState: DeploymentState =
    optimisticQueued && !isInActiveState ? "QUEUED" : pipelineState;
  const descriptor = describeDeploymentState(effectiveDescriptorState);

  const activePhaseIndex = isCompleted
    ? 4
    : (PHASE_INDEX_BY_STATE[effectiveDescriptorState] ?? 0);
  const activePhase = REDEPLOY_PHASES[activePhaseIndex].id;

  let progressPct = 0;
  if (isCompleted) {
    progressPct = 100;
  } else if (optimisticQueued && !isInActiveState) {
    progressPct = 8;
  } else if (isActive) {
    const microBonus = Math.min(8, Math.floor(liveLogs.length / 5));
    progressPct = Math.min(98, descriptor.progressPct + microBonus);
  } else if (isPaused) {
    progressPct = descriptor.progressPct;
  }

  let latestLogLine = "";
  for (let i = liveLogs.length - 1; i >= 0; i -= 1) {
    const cleaned = stripAnsiLog(liveLogs[i]?.message || "");
    if (cleaned) {
      latestLogLine = cleaned;
      break;
    }
  }

  const pausedReason: "secrets" | "approval" | null =
    pipelineState === "AWAITING_SECRETS"
      ? "secrets"
      : pipelineState === "AWAITING_APPROVAL"
        ? "approval"
        : null;

  let currentActionLabel = descriptor.headline;
  if (isCompleted) {
    currentActionLabel = "Redeployment live & healthy";
  } else if (isPaused) {
    currentActionLabel =
      pausedReason === "secrets"
        ? "Paused — add required application secrets to continue."
        : "Paused — review and approve changes to continue.";
  } else if (optimisticQueued && !isInActiveState) {
    currentActionLabel =
      "Full redeployment queued — re-cloning repository and regenerating container configuration.";
  } else if (latestLogLine) {
    currentActionLabel = latestLogLine;
  }

  return {
    isActive,
    isCompleted,
    isPaused,
    activePhaseIndex,
    activePhase,
    progressPct,
    stageBadgeLabel: descriptor.badgeLabel,
    currentActionLabel,
    pausedReason,
  };
}
