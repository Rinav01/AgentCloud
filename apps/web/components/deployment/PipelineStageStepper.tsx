"use client";

import React from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import {
  CheckCircle2,
  XCircle,
  ShieldAlert,
  Clock,
  ArrowUpRight,
} from "lucide-react";
import { DeploymentState } from "@/lib/api/types";

interface PipelineStageStepperProps {
  currentState: DeploymentState;
  projectId?: string;
  activeTab?: "overview" | "deploy" | "fixes" | "settings" | "live";
  remediationAttempt?: number;
  maxAttempts?: number;
  onOpenGateModal?: () => void;
}

type StageStatus = "completed" | "active" | "gate" | "failed" | "pending";

interface StageDefinition {
  id: 1 | 2 | 3 | 4;
  title: string;
  tabKey: "overview" | "deploy" | "fixes" | "live";
  hrefSuffix: string;
  states: DeploymentState[];
  defaultSubtext: string;
}

const STAGES: StageDefinition[] = [
  {
    id: 1,
    title: "1. Repository Scan",
    tabKey: "overview",
    hrefSuffix: "",
    states: ["QUEUED", "CLONING", "SCANNING", "SCAN_COMPLETED"],
    defaultSubtext: "Syntax & readiness check",
  },
  {
    id: 2,
    title: "2. Sandbox & Tests",
    tabKey: "deploy",
    hrefSuffix: "/deploy",
    states: ["SANDBOX_PROVISIONING", "TESTING", "PASSED"],
    defaultSubtext: "Isolated container build",
  },
  {
    id: 3,
    title: "3. AI Remediation",
    tabKey: "fixes",
    hrefSuffix: "/fixes",
    states: ["REMEDIATION_REQUIRED", "REMEDIATING", "RE_TESTING"],
    defaultSubtext: "Autonomous code repair",
  },
  {
    id: 4,
    title: "4. Production Deploy",
    tabKey: "live",
    hrefSuffix: "/live",
    states: [
      "AWAITING_APPROVAL",
      "AWAITING_SECRETS",
      "BLOCKED",
      "BUILDING",
      "DEPLOYING",
      "RUNNING",
    ],
    defaultSubtext: "HTTPS edge & health probe",
  },
];

export default function PipelineStageStepper({
  currentState,
  projectId,
  activeTab,
  remediationAttempt = 1,
  maxAttempts = 3,
  onOpenGateModal,
}: PipelineStageStepperProps) {
  const prefersReduced = useReducedMotion();

  const isTerminalFailure =
    currentState === "FAILED" ||
    currentState === "ERROR" ||
    currentState === "CANCELLED";

  const getStageInfo = (
    stage: StageDefinition
  ): { status: StageStatus; subtext: string } => {
    const s = String(currentState);
    if (s === "RUNNING" || s === "LIVE") {
      if (stage.id === 4) {
        return { status: "completed", subtext: "Live & HTTP 2xx healthy" };
      }
      if (stage.id === 3) {
        return {
          status: "completed",
          subtext:
            remediationAttempt > 0
              ? `Verified (${remediationAttempt}/${maxAttempts})`
              : "No fixes required",
        };
      }
      if (stage.id === 2) {
        return { status: "completed", subtext: "Sandbox tests passed" };
      }
      return { status: "completed", subtext: "Readiness verified" };
    }

    if (s === "BLOCKED") {
      if (stage.id === 1) {
        return { status: "gate", subtext: "Blocked by scan findings" };
      }
      return { status: "pending", subtext: stage.defaultSubtext };
    }

    if (isTerminalFailure) {
      if (stage.id === 3 && remediationAttempt > 0) {
        return {
          status: "failed",
          subtext: `Stopped (${s.replace(/_/g, " ").toLowerCase()})`,
        };
      }
      if (stage.id === 1 && remediationAttempt === 0) {
        return {
          status: "failed",
          subtext: `Stopped (${s.replace(/_/g, " ").toLowerCase()})`,
        };
      }
      if (stage.id === 1) {
        return { status: "completed", subtext: stage.defaultSubtext };
      }
      return { status: "pending", subtext: stage.defaultSubtext };
    }

    // Stage 1: Repository Scan
    if (stage.id === 1) {
      if (
        [
          "QUEUED",
          "PROJECT_CREATED",
          "REPOSITORIES_UPLOADED",
          "CLONING",
          "INSTALLING",
          "SCANNING",
        ].includes(s)
      ) {
        const friendly: Record<string, string> = {
          QUEUED: "Preparing workspace...",
          CLONING: "Fetching Git branch...",
          INSTALLING: "Checking manifests...",
          SCANNING: "Scanning framework & ports...",
        };
        return {
          status: "active",
          subtext: friendly[s] || "Scanning repository...",
        };
      }
      return { status: "completed", subtext: stage.defaultSubtext };
    }

    // Stage 2: Sandbox & Tests
    if (stage.id === 2) {
      if (
        ["SANDBOX_PROVISIONING", "BUILDING", "TESTING", "RE_TESTING"].includes(
          s
        )
      ) {
        const friendly: Record<string, string> = {
          SANDBOX_PROVISIONING: "Starting 512 MB sandbox...",
          BUILDING: "Building container image...",
          TESTING: "Running health probes...",
          RE_TESTING: "Re-testing AI patch...",
        };
        return {
          status: "active",
          subtext: friendly[s] || "Testing in sandbox...",
        };
      }
      if (
        ["PASSED", "DEPLOYING", "HEALTH_CHECKING", "RUNNING", "LIVE"].includes(
          s
        )
      ) {
        return { status: "completed", subtext: "Sandbox build & tests passed" };
      }
      return { status: "pending", subtext: stage.defaultSubtext };
    }

    // Stage 3: AI Remediation & Gate
    if (stage.id === 3) {
      if (["REMEDIATION_REQUIRED", "REMEDIATING"].includes(s)) {
        return {
          status: "active",
          subtext: `Attempt ${remediationAttempt}/${maxAttempts}: ${s.replace(
            /_/g,
            " "
          )}`,
        };
      }
      if (s === "AWAITING_APPROVAL") {
        return { status: "gate", subtext: "Awaiting your sign-off" };
      }
      if (
        [
          "BUILDING",
          "TESTING",
          "RE_TESTING",
          "PASSED",
          "DEPLOYING",
          "HEALTH_CHECKING",
          "RUNNING",
          "LIVE",
        ].includes(s)
      ) {
        return { status: "completed", subtext: "Verified & ready" };
      }
      return { status: "pending", subtext: stage.defaultSubtext };
    }

    // Stage 4: Production Deploy
    if (s === "AWAITING_SECRETS") {
      return { status: "gate", subtext: "Add required app secrets" };
    }
    if (["PASSED", "DEPLOYING", "HEALTH_CHECKING"].includes(s)) {
      return { status: "active", subtext: "Promoting live endpoint..." };
    }

    return { status: "pending", subtext: stage.defaultSubtext };
  };

  const stageStatuses = STAGES.map((st) => ({
    stage: st,
    info: getStageInfo(st),
  }));

  const getStageHref = (stage: StageDefinition, status: StageStatus) => {
    if (!projectId) return null;
    if (status === "gate" && currentState === "AWAITING_SECRETS") {
      return `/projects/${projectId}`;
    }
    return `/projects/${projectId}${stage.hrefSuffix}`;
  };

  return (
    <div className="space-y-2">
      {/* Desktop Animated SVG Energy Connector Rail */}
      <div className="hidden px-8 lg:block" aria-hidden="true">
        <svg
          viewBox="0 0 900 18"
          className="h-4 w-full overflow-visible"
          fill="none"
        >
          {[0, 1, 2].map((idx) => {
            const x1 = 110 + idx * 226;
            const x2 = 110 + (idx + 1) * 226;
            const leftStatus = stageStatuses[idx].info.status;
            const rightStatus = stageStatuses[idx + 1].info.status;
            const isCompletedBridge =
              leftStatus === "completed" &&
              (rightStatus === "completed" ||
                rightStatus === "active" ||
                rightStatus === "gate");
            const isActiveFlow =
              leftStatus === "active" ||
              rightStatus === "active" ||
              rightStatus === "gate";

            return (
              <g key={idx}>
                <line
                  x1={x1}
                  y1="9"
                  x2={x2}
                  y2="9"
                  stroke={isCompletedBridge ? "#10b981" : "#27272a"}
                  strokeOpacity={isCompletedBridge ? "0.6" : "1"}
                  strokeWidth="2"
                />
                {isActiveFlow && !prefersReduced && (
                  <motion.line
                    x1={x1}
                    y1="9"
                    x2={x2}
                    y2="9"
                    stroke={rightStatus === "gate" ? "#818cf8" : "#60a5fa"}
                    strokeWidth="2.4"
                    strokeDasharray="8 8"
                    animate={{ strokeDashoffset: [32, 0] }}
                    transition={{
                      duration: 1.1,
                      repeat: Infinity,
                      ease: "linear",
                    }}
                  />
                )}
              </g>
            );
          })}
          {stageStatuses.map(({ stage, info }, idx) => {
            const cx = 110 + idx * 226;
            const color =
              info.status === "completed"
                ? "#34d399"
                : info.status === "active"
                  ? "#60a5fa"
                  : info.status === "gate"
                    ? "#818cf8"
                    : info.status === "failed"
                      ? "#fb7185"
                      : "#3f3f46";
            return (
              <g key={stage.id} transform={`translate(${cx}, 9)`}>
                <circle
                  r="5.5"
                  fill="#09090b"
                  stroke={color}
                  strokeWidth="2"
                />
                {info.status === "active" && !prefersReduced && (
                  <motion.circle
                    r="9"
                    stroke="#60a5fa"
                    strokeWidth="1.2"
                    animate={{ scale: [0.8, 1.35], opacity: [0.8, 0] }}
                    transition={{ duration: 1.6, repeat: Infinity }}
                  />
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Interactive 4-Stage Cards Grid */}
      <div
        data-testid="pipeline-stage-stepper"
        className="grid grid-cols-1 gap-2 rounded-xl border border-zinc-800 bg-[#121215] p-2.5 sm:grid-cols-2 lg:grid-cols-4"
      >
        {stageStatuses.map(({ stage, info }) => {
          const { status, subtext } = info;
          const isFocusedTab = activeTab === stage.tabKey;

          let cardBorder = "border-zinc-800/80 bg-zinc-950/40";
          let titleColor = "text-zinc-400";
          let subtextColor = "text-zinc-500";

          if (status === "completed") {
            cardBorder = "border-zinc-800 bg-zinc-900/50";
            titleColor = "text-zinc-100";
            subtextColor = "text-emerald-400/90";
          } else if (status === "active") {
            cardBorder = "border-blue-500/45 bg-blue-500/[0.07]";
            titleColor = "text-zinc-50";
            subtextColor = "text-blue-300";
          } else if (status === "gate") {
            cardBorder = "border-indigo-500/45 bg-indigo-500/[0.08]";
            titleColor = "text-indigo-100";
            subtextColor = "text-indigo-300";
          } else if (status === "failed") {
            cardBorder = "border-rose-500/45 bg-rose-500/[0.07]";
            titleColor = "text-rose-100";
            subtextColor = "text-rose-300";
          }

          const targetHref = getStageHref(stage, status);
          const interactiveClass = targetHref
            ? `hover:border-zinc-600 ${
                isFocusedTab ? "ring-1 ring-zinc-600/80" : ""
              }`
            : "";

          return (
            <div
              key={stage.id}
              className={`group flex flex-col justify-between rounded-lg border px-3 py-2.5 transition-[border-color,background-color] duration-150 ${cardBorder} ${interactiveClass}`}
            >
              <div className="flex items-center justify-between gap-2">
                {targetHref ? (
                  <Link
                    href={targetHref}
                    className={`text-xs font-semibold hover:underline ${titleColor}`}
                  >
                    {stage.title}
                  </Link>
                ) : (
                  <span className={`text-xs font-semibold ${titleColor}`}>
                    {stage.title}
                  </span>
                )}

                <span className="flex items-center gap-1.5">
                  {status === "completed" && (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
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
                    <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                  )}
                  {status === "pending" && (
                    <Clock className="h-3.5 w-3.5 shrink-0 text-zinc-600" />
                  )}
                  {projectId && (
                    <ArrowUpRight className="h-3 w-3 text-zinc-600 opacity-0 transition-opacity group-hover:opacity-100" />
                  )}
                </span>
              </div>

              <div className="mt-1.5 flex items-center justify-between gap-2">
                <span
                  className={`truncate font-mono text-[11px] ${subtextColor}`}
                >
                  {subtext}
                </span>

                {status === "gate" &&
                  currentState !== "AWAITING_SECRETS" &&
                  onOpenGateModal && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenGateModal();
                      }}
                      className="shrink-0 rounded bg-indigo-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-indigo-500 cursor-pointer"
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
