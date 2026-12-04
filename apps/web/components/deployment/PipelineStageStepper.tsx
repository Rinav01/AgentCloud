"use client";

import { CheckCircle2, XCircle, ShieldAlert, Clock } from "lucide-react";
import { DeploymentState } from "@/lib/api/types";

interface PipelineStageStepperProps {
  currentState: DeploymentState;
  remediationAttempt?: number;
  maxAttempts?: number;
  onOpenGateModal?: () => void;
}

type StageStatus = "completed" | "active" | "gate" | "failed" | "pending";

interface StageDefinition {
  id: number;
  title: string;
  states: DeploymentState[];
  defaultSubtext: string;
}

const STAGES: StageDefinition[] = [
  {
    id: 1,
    title: "1. Repository Scan",
    states: ["QUEUED", "CLONING", "SCANNING", "SCAN_COMPLETED"],
    defaultSubtext: "AST & dependency inspection",
  },
  {
    id: 2,
    title: "2. Sandbox & Tests",
    states: ["SANDBOX_PROVISIONING", "TESTING", "PASSED"],
    defaultSubtext: "Isolated container test suite",
  },
  {
    id: 3,
    title: "3. AI Remediation",
    states: ["REMEDIATION_REQUIRED", "REMEDIATING", "RE_TESTING"],
    defaultSubtext: "Automated defect patching",
  },
  {
    id: 4,
    title: "4. Production Deploy",
    states: [
      "AWAITING_APPROVAL",
      "AWAITING_SECRETS",
      "BLOCKED",
      "BUILDING",
      "DEPLOYING",
      "RUNNING",
    ],
    defaultSubtext: "Traefik ingress & health probe",
  },
];

function computeStageRank(state: DeploymentState): number {
  switch (state) {
    case "QUEUED":
    case "CLONING":
    case "SCANNING":
    case "BLOCKED":
      return 1;
    case "SCAN_COMPLETED":
    case "SANDBOX_PROVISIONING":
    case "TESTING":
      return 2;
    case "REMEDIATION_REQUIRED":
    case "REMEDIATING":
    case "RE_TESTING":
      return 3;
    case "PASSED":
    case "AWAITING_APPROVAL":
    case "AWAITING_SECRETS":
    case "BUILDING":
    case "DEPLOYING":
    case "RUNNING":
      return 4;
    case "FAILED":
    case "ERROR":
    case "CANCELLING":
    case "CANCELLED":
      return 1;
    default:
      return 1;
  }
}

export default function PipelineStageStepper({
  currentState,
  remediationAttempt = 1,
  maxAttempts = 3,
  onOpenGateModal,
}: PipelineStageStepperProps) {
  const activeRank = computeStageRank(currentState);
  const isTerminalFailure =
    currentState === "FAILED" ||
    currentState === "ERROR" ||
    currentState === "CANCELLED";
  const isGateBlocked =
    currentState === "AWAITING_APPROVAL" ||
    currentState === "AWAITING_SECRETS" ||
    currentState === "BLOCKED";

  const getStageInfo = (
    stage: StageDefinition
  ): { status: StageStatus; subtext: string } => {
    const s = String(currentState);
    if (s === "RUNNING" || s === "LIVE") {
      if (stage.id === 4) {
        return { status: "completed", subtext: "Live container healthy" };
      }
      if (stage.id === 3) {
        return {
          status: "completed",
          subtext:
            remediationAttempt > 0
              ? `Resolved (${remediationAttempt}/${maxAttempts})`
              : "No fixes required",
        };
      }
      return { status: "completed", subtext: stage.defaultSubtext };
    }

    if (s === "BLOCKED") {
      if (stage.id === 1) {
        return { status: "gate", subtext: "Blocked by scan findings" };
      }
      return { status: "pending", subtext: stage.defaultSubtext };
    }

    if (isTerminalFailure) {
      if (stage.id === 1) {
        return { status: "failed", subtext: `Stopped at ${s.replace(/_/g, " ")}` };
      }
      return { status: "pending", subtext: stage.defaultSubtext };
    }

    // Stage 1: Repository Scan
    if (stage.id === 1) {
      if (["QUEUED", "PROJECT_CREATED", "REPOSITORIES_UPLOADED", "CLONING", "SCANNING"].includes(s)) {
        return { status: "active", subtext: `Active: ${s.replace(/_/g, " ")}` };
      }
      return { status: "completed", subtext: stage.defaultSubtext };
    }

    // Stage 2: Sandbox & Tests (only active during build/test, completed only after PASSED)
    if (stage.id === 2) {
      if (["SANDBOX_PROVISIONING", "BUILDING", "TESTING", "RE_TESTING"].includes(s)) {
        return { status: "active", subtext: `Active: ${s.replace(/_/g, " ")}` };
      }
      if (["PASSED", "DEPLOYING", "RUNNING", "LIVE"].includes(s)) {
        return { status: "completed", subtext: "Sandbox build & tests passed" };
      }
      return { status: "pending", subtext: stage.defaultSubtext };
    }

    // Stage 3: AI Remediation & Gate
    if (stage.id === 3) {
      if (["REMEDIATION_REQUIRED", "REMEDIATING"].includes(s)) {
        return {
          status: "active",
          subtext: `Attempt ${remediationAttempt}/${maxAttempts}: ${s.replace(/_/g, " ")}`,
        };
      }
      if (s === "AWAITING_APPROVAL") {
        return { status: "gate", subtext: "Awaiting sign-off gate" };
      }
      if (["BUILDING", "TESTING", "RE_TESTING", "PASSED", "DEPLOYING", "RUNNING", "LIVE"].includes(s)) {
        return { status: "completed", subtext: "Verified & ready" };
      }
      return { status: "pending", subtext: stage.defaultSubtext };
    }

    // Stage 4: Production Deploy
    if (s === "AWAITING_SECRETS") {
      return { status: "gate", subtext: "Missing runtime secrets" };
    }
    if (["PASSED", "DEPLOYING"].includes(s)) {
      return { status: "active", subtext: `Active: ${s.replace(/_/g, " ")}` };
    }

    return { status: "pending", subtext: stage.defaultSubtext };
  };

  const GUIDED_FLOW_STEPS = [
    "Connect GitHub",
    "Select Repo",
    "Readiness Check",
    "Configure Secrets",
    "Deploy",
    "Live",
    "Monitor",
  ] as const;

  const activeGuidedIndex = (() => {
    const s = currentState;
    if (["QUEUED", "CLONING", "INSTALLING", "SCANNING", "SCAN_COMPLETED"].includes(s)) return 2;
    if (s === "AWAITING_SECRETS") return 3;
    if (["CONFIGURATION_READY", "SANDBOX_PROVISIONING", "BUILDING", "TESTING", "REMEDIATING", "REMEDIATION_REQUIRED", "RE_TESTING", "AWAITING_APPROVAL", "PASSED", "DEPLOYING", "HEALTH_CHECKING", "FAILED", "ERROR"].includes(s)) return 4;
    if (["LIVE", "RUNNING"].includes(s)) return 6;
    return 2;
  })();

  return (
    <div className="space-y-2.5">
      {/* 7-Step Linear Guided Flow Bar */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-zinc-800/80 bg-[#09090b] px-3 py-2 text-[11px] font-mono">
        {GUIDED_FLOW_STEPS.map((label, idx) => {
          const done = idx < activeGuidedIndex;
          const active = idx === activeGuidedIndex;
          return (
            <div key={label} className="flex items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 ${
                  active
                    ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 font-semibold"
                    : done
                    ? "text-emerald-400"
                    : "text-zinc-500"
                }`}
              >
                <span>{done ? "✓" : `${idx + 1}.`}</span>
                <span>{label}</span>
              </span>
              {idx < GUIDED_FLOW_STEPS.length - 1 && (
                <span className="text-zinc-700">→</span>
              )}
            </div>
          );
        })}
      </div>

      <div
        data-testid="pipeline-stage-stepper"
        className="grid grid-cols-1 gap-2 rounded-lg border border-zinc-800 bg-[#121215] p-3 sm:grid-cols-2 lg:grid-cols-4"
      >
      {STAGES.map((stage) => {
        const { status, subtext } = getStageInfo(stage);

        let cardBorder = "border-zinc-800/80 bg-zinc-950/40";
        let titleColor = "text-zinc-400";
        let subtextColor = "text-zinc-500";

        if (status === "completed") {
          cardBorder = "border-zinc-800 bg-zinc-900/40";
          titleColor = "text-zinc-100";
          subtextColor = "text-zinc-400";
        } else if (status === "active") {
          cardBorder = "border-blue-500/40 bg-blue-500/[0.06]";
          titleColor = "text-zinc-100";
          subtextColor = "text-blue-400";
        } else if (status === "gate") {
          cardBorder = "border-indigo-500/40 bg-indigo-500/[0.06]";
          titleColor = "text-indigo-200";
          subtextColor = "text-indigo-400";
        } else if (status === "failed") {
          cardBorder = "border-red-500/40 bg-red-500/[0.06]";
          titleColor = "text-red-200";
          subtextColor = "text-red-400";
        }

        return (
          <div
            key={stage.id}
            className={`flex flex-col justify-between rounded-md border px-3 py-2.5 transition-colors ${cardBorder}`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className={`text-xs font-semibold ${titleColor}`}>
                {stage.title}
              </span>

              {status === "completed" && (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
              )}
              {status === "active" && (
                <span className="flex items-center gap-1.5 font-mono text-[10px] text-blue-400">
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-blue-400 opacity-75" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-blue-500" />
                  </span>
                </span>
              )}
              {status === "gate" && (
                <ShieldAlert className="h-4 w-4 shrink-0 text-indigo-400" />
              )}
              {status === "failed" && (
                <XCircle className="h-4 w-4 shrink-0 text-red-500" />
              )}
              {status === "pending" && (
                <Clock className="h-3.5 w-3.5 shrink-0 text-zinc-600" />
              )}
            </div>

            <div className="mt-1.5 flex items-center justify-between gap-2">
              <span className={`truncate font-mono text-[11px] ${subtextColor}`}>
                {subtext}
              </span>

              {status === "gate" && onOpenGateModal && (
                <button
                  type="button"
                  onClick={onOpenGateModal}
                  className="shrink-0 rounded bg-indigo-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-indigo-500"
                >
                  Review Gate
                </button>
              )}
            </div>
          </div>
        );
      })}
      </div>
    </div>
  );
}

