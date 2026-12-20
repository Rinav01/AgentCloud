import type {
  DeploymentState,
  RemediationAttemptSummary,
  RemediationJobResult,
  RemediationJobStatus,
} from "@/lib/api/types";
import type { LogLine } from "@/lib/hooks/useDeploymentStream";

export type RemediationPhaseId =
  | "context"
  | "inspect"
  | "patch"
  | "verify"
  | "complete";

export interface RemediationPhaseStep {
  id: RemediationPhaseId;
  label: string;
  shortLabel: string;
  description: string;
}

export const REMEDIATION_PHASES: readonly RemediationPhaseStep[] = [
  {
    id: "context",
    label: "Collect & Recall",
    shortLabel: "Context",
    description: "Gathering failure logs, diagnostics & Hindsight memory",
  },
  {
    id: "inspect",
    label: "Inspect & Diagnose",
    shortLabel: "Diagnose",
    description: "Reading workspace files & planning minimal fix",
  },
  {
    id: "patch",
    label: "Synthesize Patch",
    shortLabel: "Patch",
    description: "Writing targeted code or Dockerfile diff",
  },
  {
    id: "verify",
    label: "Verify in Sandbox",
    shortLabel: "Verify",
    description: "Running checks & re-testing in isolated sandbox",
  },
  {
    id: "complete",
    label: "Ready",
    shortLabel: "Ready",
    description: "Verified for sign-off or live promotion",
  },
] as const;

export type LiveRemediationEventKind =
  | "memory"
  | "diag"
  | "think"
  | "tool"
  | "cmd"
  | "patch"
  | "verify"
  | "warn"
  | "info";

export interface LiveRemediationEvent {
  id: string;
  timestamp: string;
  kind: LiveRemediationEventKind;
  tool?: string;
  message: string;
  level: "INFO" | "WARN" | "ERROR";
}

export interface RemediationLiveProgress {
  isActive: boolean;
  isCompleted: boolean;
  isFailed: boolean;
  hasActivity: boolean;
  activePhaseIndex: number;
  failedPhaseIndex: number | null;
  activePhase: RemediationPhaseId;
  progressPct: number;
  currentActionLabel: string;
  attempt: number;
  maxAttempts: number;
  liveToolEvents: LiveRemediationEvent[];
  toolCallCount: number;
  filesTouched: string[];
}

export interface ParseRemediationProgressInput {
  pipelineState: DeploymentState;
  remediationStatus?: RemediationJobStatus | null;
  remediationResult?: RemediationJobResult | null;
  attempts?: RemediationAttemptSummary[];
  liveLogs?: LogLine[];
  optimisticRunning?: boolean;
}

const ACTIVE_PIPELINE_STATES = new Set<DeploymentState>([
  "REMEDIATION_REQUIRED",
  "REMEDIATING",
  "RE_TESTING",
]);

const COMPLETED_PIPELINE_STATES = new Set<DeploymentState>([
  "AWAITING_APPROVAL",
  "PASSED",
  "LIVE",
  "RUNNING",
]);

const PHASE_BASE_PCT = [12, 34, 58, 80, 96] as const;

function stripPrefix(raw: string): string {
  return raw
    .replace(/^\[REMEDIATE(?::[A-Z_]+)*\]\s*/i, "")
    .replace(/^\[MEMORY(?::[A-Z_]+)*\]\s*/i, "")
    .trim();
}

function classifyTool(toolName: string): {
  kind: LiveRemediationEventKind;
  minPhase: number;
  isPatchTool: boolean;
} {
  if (
    toolName === "write_file" ||
    toolName === "modify_file" ||
    toolName === "delete_file"
  ) {
    return { kind: "patch", minPhase: 2, isPatchTool: true };
  }
  if (
    toolName === "run_command" ||
    toolName === "run_analyzer" ||
    toolName === "git_diff"
  ) {
    return { kind: "verify", minPhase: 3, isPatchTool: false };
  }
  return { kind: "tool", minPhase: 1, isPatchTool: false };
}

function extractFilePath(text: string): string | null {
  const wroteMatch = text.match(/(?:Wrote|Modified|Deleted)\s+([^\s)]+)/i);
  if (wroteMatch?.[1]) return wroteMatch[1];
  const parenMatch = text.match(/\(([^)\s]+\.[a-zA-Z0-9]+|Dockerfile[^)\s]*)\)/);
  if (parenMatch?.[1]) return parenMatch[1];
  return null;
}

export function parseRemediationProgress({
  pipelineState,
  remediationStatus,
  remediationResult,
  attempts = [],
  liveLogs = [],
  optimisticRunning = false,
}: ParseRemediationProgressInput): RemediationLiveProgress {
  const isActive =
    Boolean(optimisticRunning) ||
    ACTIVE_PIPELINE_STATES.has(pipelineState) ||
    remediationStatus?.status === "running" ||
    remediationStatus?.status === "pending";

  let maxPhaseIndex = isActive ? 0 : -1;
  let attempt = remediationStatus?.attempt || remediationResult?.attempt || 1;
  let maxAttempts = 3;
  let toolCallCount = 0;
  const filesSet = new Set<string>(remediationResult?.files_changed ?? []);
  const liveToolEvents: LiveRemediationEvent[] = [];

  for (const line of liveLogs) {
    const msg = line.message || "";
    const isRemediateLine = msg.includes("[REMEDIATE");
    const isMemoryLine = msg.includes("[MEMORY");
    if (!isRemediateLine && !isMemoryLine) continue;

    const attemptMatch = msg.match(/Attempt\s+(\d+)\/(\d+)/i);
    if (attemptMatch) {
      attempt = Number(attemptMatch[1]) || attempt;
      maxAttempts = Number(attemptMatch[2]) || maxAttempts;
    }

    let kind: LiveRemediationEventKind = "info";
    let tool: string | undefined;
    const clean = stripPrefix(msg);

    if (isMemoryLine) {
      kind = "memory";
      maxPhaseIndex = Math.max(maxPhaseIndex, 0);
    } else if (
      msg.includes("[REMEDIATE:DIAG]") ||
      msg.includes("[REMEDIATE:PREFLIGHT]")
    ) {
      kind = "diag";
      maxPhaseIndex = Math.max(maxPhaseIndex, 0);
    } else if (
      msg.includes("[REMEDIATE:THINK]") ||
      msg.includes("[REMEDIATE:RUNG]")
    ) {
      kind = "think";
      maxPhaseIndex = Math.max(maxPhaseIndex, 1);
    } else if (msg.includes("[REMEDIATE:TOOL:START]")) {
      const m = clean.match(/^([a-zA-Z0-9_]+)/);
      tool = m?.[1];
      if (tool) {
        const meta = classifyTool(tool);
        kind = meta.kind;
        maxPhaseIndex = Math.max(maxPhaseIndex, meta.minPhase);
        if (meta.isPatchTool) {
          const fp = extractFilePath(clean);
          if (fp) filesSet.add(fp);
        }
      } else {
        kind = "tool";
        maxPhaseIndex = Math.max(maxPhaseIndex, 1);
      }
      toolCallCount += 1;
    } else if (msg.includes("[REMEDIATE:TOOL]")) {
      const m = clean.match(/^([a-zA-Z0-9_]+)\s*->\s*(.*)$/);
      tool = m?.[1];
      if (tool) {
        const meta = classifyTool(tool);
        kind = meta.kind;
        maxPhaseIndex = Math.max(maxPhaseIndex, meta.minPhase);
        if (meta.isPatchTool) {
          const fp = extractFilePath(m?.[2] || clean);
          if (fp) filesSet.add(fp);
        }
      } else {
        kind = "tool";
        maxPhaseIndex = Math.max(maxPhaseIndex, 1);
      }
    } else if (msg.includes("[REMEDIATE:CMD]")) {
      kind = "cmd";
      tool = "run_command";
      maxPhaseIndex = Math.max(maxPhaseIndex, 3);
    } else if (msg.includes("[REMEDIATE:VERIFY]")) {
      kind = "verify";
      maxPhaseIndex = Math.max(maxPhaseIndex, 3);
    } else if (msg.includes("Applied deterministic playbook")) {
      kind = "patch";
      maxPhaseIndex = Math.max(maxPhaseIndex, 2);
    } else if (msg.includes("[REMEDIATE] Finished")) {
      kind = "verify";
      maxPhaseIndex = Math.max(maxPhaseIndex, 4);
    } else if (
      msg.includes("[REMEDIATE:WARN]") ||
      msg.includes("[REMEDIATE:ERROR]") ||
      line.level === "ERROR"
    ) {
      kind = "warn";
      maxPhaseIndex = Math.max(maxPhaseIndex, 0);
    }

    liveToolEvents.push({
      id: line.id,
      timestamp: line.timestamp,
      kind,
      tool,
      message: clean || msg,
      level: line.level,
    });
  }

  if (pipelineState === "RE_TESTING") {
    maxPhaseIndex = Math.max(maxPhaseIndex, 3);
  }

  const hasResultEvidence =
    (remediationResult?.tool_calls?.length ?? 0) > 0 ||
    (remediationResult?.files_changed?.length ?? 0) > 0 ||
    remediationStatus?.status === "completed" ||
    remediationStatus?.status === "SUCCESS" ||
    liveToolEvents.length > 0;

  const isCompleted =
    !isActive &&
    COMPLETED_PIPELINE_STATES.has(pipelineState) &&
    hasResultEvidence;

  const isFailed =
    !isActive &&
    (pipelineState === "FAILED" || pipelineState === "ERROR") &&
    (liveToolEvents.length > 0 ||
      attempts.length > 0 ||
      remediationStatus?.status === "failed");

  let failedPhaseIndex: number | null = null;
  if (isFailed) {
    if (liveToolEvents.length > 0) {
      failedPhaseIndex = Math.min(3, Math.max(0, maxPhaseIndex));
    } else {
      const latestAttempt = attempts[attempts.length - 1];
      const hasFileChanges = attempts.some(
        (a) => (a.files_changed?.length ?? 0) > 0
      );
      const latestStage = latestAttempt?.failed_stage?.toLowerCase() ?? "";
      if (
        hasFileChanges ||
        latestStage === "build" ||
        latestStage === "test" ||
        latestStage === "deploy"
      ) {
        failedPhaseIndex = 3;
      } else if (latestAttempt?.failure_class === "DOCKERFILE_ERROR") {
        failedPhaseIndex = 2;
      } else {
        failedPhaseIndex = 1;
      }
    }
    maxPhaseIndex = failedPhaseIndex;
  }

  if (isCompleted) {
    maxPhaseIndex = 4;
  }

  const activePhaseIndex = Math.max(0, Math.min(4, maxPhaseIndex));
  const activePhase = REMEDIATION_PHASES[activePhaseIndex].id;

  const effectiveToolCalls = Math.max(
    toolCallCount,
    remediationResult?.tool_calls?.length ?? 0,
    remediationStatus?.tool_calls_count ?? 0
  );

  let progressPct = 0;
  if (isCompleted) {
    progressPct = 100;
  } else if (isFailed && failedPhaseIndex !== null) {
    progressPct = PHASE_BASE_PCT[failedPhaseIndex];
  } else if (isActive) {
    const base = PHASE_BASE_PCT[activePhaseIndex];
    const microBonus = Math.min(16, liveToolEvents.length * 3);
    progressPct = Math.min(96, base + microBonus);
  }

  const latestEvent = liveToolEvents[liveToolEvents.length - 1];
  const fallbackLabels: Record<RemediationPhaseId, string> = {
    context: "Collecting failure logs & recalling Hindsight memory...",
    inspect: "Inspecting repository & diagnosing root cause...",
    patch: "Synthesizing minimal patch in isolated sandbox...",
    verify: "Verifying patch & running sandbox health probes...",
    complete: "Remediation verified and ready.",
  };

  const latestFailedAttempt = attempts[attempts.length - 1];
  const currentActionLabel = isCompleted
    ? "Remediation verified — ready for review."
    : isFailed
      ? latestFailedAttempt?.short_root_cause ||
        latestFailedAttempt?.action ||
        `Remediation halted during ${REMEDIATION_PHASES[activePhaseIndex].label.toLowerCase()}.`
      : latestEvent?.message || fallbackLabels[activePhase];

  return {
    isActive,
    isCompleted,
    isFailed,
    hasActivity: isActive || isCompleted || isFailed || liveToolEvents.length > 0,
    activePhaseIndex,
    failedPhaseIndex,
    activePhase,
    progressPct,
    currentActionLabel,
    attempt,
    maxAttempts,
    liveToolEvents,
    toolCallCount: effectiveToolCalls,
    filesTouched: Array.from(filesSet),
  };
}
