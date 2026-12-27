"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import {
  ArrowUpRight,
  CheckCircle2,
  Clock,
  FileCode,
  Sparkles,
  XCircle,
} from "lucide-react";
import { SpringCounter } from "@/components/motion";
import {
  BLUR_SWAP_TRANSITION,
  SPRING_SNAPPY,
  useMotionEngine,
} from "@/lib/motion-engine";
import {
  REMEDIATION_PHASES,
  type LiveRemediationEventKind,
  type RemediationLiveProgress,
} from "@/lib/deployment/remediationProgress";
import type { StreamConnectionStatus } from "@/lib/stores/deploymentStreamStore";

export interface RemediationProgressTrackerProps {
  deploymentId: string;
  progress: RemediationLiveProgress;
  connectionStatus?: StreamConnectionStatus;
  startedAtMs?: number | null;
  completedDurationSec?: number | null;
  filesChangedCount?: number;
  actionsCount?: number;
}

const KIND_BADGE: Record<
  LiveRemediationEventKind,
  { label: string; cls: string }
> = {
  memory: {
    label: "MEMORY",
    cls: "border-purple-500/35 bg-purple-500/10 text-purple-300",
  },
  diag: {
    label: "DIAG",
    cls: "border-blue-500/35 bg-blue-500/10 text-blue-300",
  },
  think: {
    label: "AI",
    cls: "border-indigo-500/35 bg-indigo-500/10 text-indigo-300",
  },
  tool: {
    label: "TOOL",
    cls: "border-zinc-700 bg-zinc-900 text-zinc-300",
  },
  cmd: {
    label: "CMD",
    cls: "border-amber-500/35 bg-amber-500/10 text-amber-300",
  },
  patch: {
    label: "PATCH",
    cls: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
  },
  verify: {
    label: "VERIFY",
    cls: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
  },
  warn: {
    label: "WARN",
    cls: "border-rose-500/35 bg-rose-500/10 text-rose-300",
  },
  info: {
    label: "LOG",
    cls: "border-zinc-700 bg-zinc-900 text-zinc-400",
  },
};

function formatDurationMMSS(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function RemediationProgressTracker({
  deploymentId,
  progress,
  connectionStatus,
  startedAtMs,
  completedDurationSec,
  filesChangedCount,
  actionsCount,
}: RemediationProgressTrackerProps) {
  const { reducedMotion } = useMotionEngine();
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!progress.isActive) return;
    const baseMs = startedAtMs ?? Date.now();
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - baseMs) / 1000)));
    };
    const initTimer = setTimeout(update, 0);
    const interval = setInterval(update, 1000);
    return () => {
      clearTimeout(initTimer);
      clearInterval(interval);
    };
  }, [progress.isActive, startedAtMs]);

  if (!progress.isActive && !progress.isCompleted && !progress.isFailed) {
    return null;
  }

  const effectiveFilesCount =
    filesChangedCount ?? progress.filesTouched.length;
  const effectiveActionsCount =
    actionsCount ??
    Math.max(progress.toolCallCount, progress.liveToolEvents.length);

  if (!progress.isActive && progress.isCompleted) {
    return (
      <div
        data-testid="remediation-completed-summary"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-950/15 px-4 py-2.5 text-xs"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="flex h-6 w-6 items-center justify-center rounded-full border border-emerald-500/40 bg-emerald-500/15 text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5" />
          </span>
          <span className="font-semibold text-emerald-200">
            Remediation complete
          </span>
          {typeof completedDurationSec === "number" &&
            completedDurationSec > 0 && (
              <span className="font-mono text-xs text-zinc-400 tabular-nums">
                in {completedDurationSec}s
              </span>
            )}
          <span className="text-zinc-600">&middot;</span>
          <SpringCounter
            value={effectiveActionsCount}
            suffix={effectiveActionsCount === 1 ? " action" : " actions"}
            className="font-mono text-xs text-zinc-300"
          />
          <span className="text-zinc-600">&middot;</span>
          <SpringCounter
            value={effectiveFilesCount}
            suffix={
              effectiveFilesCount === 1 ? " file patched" : " files patched"
            }
            className="font-mono text-xs text-emerald-300"
          />
        </div>

        <Link
          href={`/projects/${deploymentId}/deploy`}
          className="inline-flex items-center gap-1 font-mono text-xs text-zinc-300 hover:text-white transition-colors"
        >
          <span>View full logs</span>
          <ArrowUpRight className="h-3 w-3" />
        </Link>
      </div>
    );
  }

  const streamBadge =
    connectionStatus === "connected"
      ? {
          label: "LIVE STREAM",
          cls: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
        }
      : connectionStatus === "connecting"
        ? {
            label: "CONNECTING",
            cls: "border-blue-500/35 bg-blue-500/10 text-blue-300",
          }
        : {
            label: "POLLING",
            cls: "border-zinc-700 bg-zinc-900 text-zinc-400",
          };

  const isHalted = !progress.isActive && progress.isFailed;
  const currentIdx = isHalted
    ? (progress.failedPhaseIndex ?? progress.activePhaseIndex)
    : progress.activePhaseIndex;
  const recentEvents = progress.liveToolEvents.slice(-6).reverse();

  return (
    <section
      data-testid={
        isHalted
          ? "remediation-failed-tracker"
          : "remediation-progress-tracker"
      }
      aria-live="polite"
      className={`rounded-xl border bg-surface p-4 sm:p-5 space-y-4 ${
        isHalted ? "border-rose-500/35" : "border-indigo-500/35"
      }`}
    >
      {/* Top Status Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {isHalted ? (
            <XCircle className="h-4 w-4 text-rose-400" />
          ) : (
            <span className="relative flex h-2.5 w-2.5">
              {!reducedMotion && (
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-indigo-400 opacity-75" />
              )}
              <span aria-hidden="true" className="relative inline-flex h-2.5 w-2.5 rounded-full bg-indigo-400" />
            </span>
          )}
          <span className="text-xs font-semibold text-zinc-100">
            {isHalted ? "Remediation Halted" : "Remediation Loop Active"}
          </span>
          <span
            className={`rounded-full border px-2 py-0.5 font-mono text-xs font-medium tabular-nums ${
              isHalted
                ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
                : "border-indigo-500/30 bg-indigo-500/10 text-indigo-300"
            }`}
          >
            Attempt {progress.attempt} of {progress.maxAttempts}
          </span>
          {!isHalted && (
            <span
              className={`rounded-full border px-2 py-0.5 font-mono text-xs font-medium ${streamBadge.cls}`}
            >
              {streamBadge.label}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
          {!isHalted && (
            <span className="inline-flex items-center gap-1.5 text-zinc-400">
              <Clock className="h-3.5 w-3.5 text-zinc-400" />
              <span>{formatDurationMMSS(elapsedSec)}</span>
            </span>
          )}
          <SpringCounter
            value={progress.progressPct}
            suffix="%"
            className={`font-semibold ${
              isHalted ? "text-rose-300" : "text-indigo-300"
            }`}
          />
        </div>
      </div>

      {/* Animated Progress Bar with Shimmer */}
      <div className="relative h-2 w-full overflow-hidden rounded-full bg-zinc-900">
        <motion.div
          className={`relative h-full w-full overflow-hidden rounded-full ${
            isHalted
              ? "bg-gradient-to-r from-rose-500 via-amber-500 to-rose-400"
              : "bg-gradient-to-r from-indigo-500 via-blue-400 to-emerald-400"
          }`}
          style={{ transformOrigin: "left" }}
          initial={false}
          animate={{ scaleX: Math.max(0.06, progress.progressPct / 100) }}
          transition={
            reducedMotion
              ? { duration: 0 }
              : { type: "spring", stiffness: 260, damping: 28 }
          }
        >
          {!reducedMotion && !isHalted && (
            <div className="animate-shimmer-wave absolute inset-0 bg-gradient-to-r from-transparent via-white/30 to-transparent" />
          )}
        </motion.div>
      </div>

      {/* 5-Step Progressive Milestone Rail */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {REMEDIATION_PHASES.map((phase, idx) => {
          const isDone = idx < currentIdx;
          const isCurrent = idx === currentIdx;
          const isFailedStep = isHalted && isCurrent;

          return (
            <div
              key={phase.id}
              className={`relative rounded-lg border px-2.5 py-2 transition-colors duration-150 ${
                isFailedStep
                  ? "border-rose-500/60 bg-rose-500/[0.08]"
                  : isCurrent
                    ? "border-transparent bg-indigo-500/[0.08]"
                    : isDone
                      ? "border-emerald-500/30 bg-emerald-500/[0.05]"
                      : "border-zinc-800/80 bg-canvas/60 opacity-65"
              }`}
            >
              {isCurrent && !isHalted && !reducedMotion && (
                <motion.span
                  layoutId="remediation-active-phase"
                  aria-hidden="true"
                  transition={{
                    type: "spring",
                    stiffness: SPRING_SNAPPY.stiffness,
                    damping: SPRING_SNAPPY.damping,
                    mass: SPRING_SNAPPY.mass,
                  }}
                  className="pointer-events-none absolute inset-0 rounded-lg border border-indigo-400/70"
                />
              )}
              <div className="relative z-10 flex items-center justify-between gap-1.5">
                <span className="font-mono text-xs text-zinc-400 tabular-nums">
                  0{idx + 1}
                </span>
                {isDone ? (
                  <svg
                    viewBox="0 0 16 16"
                    className="h-3.5 w-3.5 text-emerald-400"
                    fill="none"
                    aria-hidden="true"
                  >
                    <motion.path
                      d="M 3.5 8.2 L 6.5 11.2 L 12.5 5"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      initial={reducedMotion ? false : { pathLength: 0 }}
                      animate={{ pathLength: 1 }}
                      transition={{ duration: 0.24, ease: [0.23, 1, 0.32, 1] }}
                    />
                  </svg>
                ) : isFailedStep ? (
                  <XCircle className="h-3.5 w-3.5 text-rose-400" />
                ) : isCurrent ? (
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-indigo-400" />
                ) : (
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-zinc-700" />
                )}
                <span className="sr-only">
                  {isFailedStep ? "failed" : isDone ? "completed" : isCurrent ? "in progress" : "not started"}
                </span>
              </div>
              <div
                className={`relative z-10 mt-1 truncate text-xs font-semibold ${
                  isFailedStep
                    ? "text-rose-200"
                    : isCurrent
                      ? "text-indigo-200"
                      : isDone
                        ? "text-emerald-200"
                        : "text-zinc-400"
                }`}
              >
                {phase.label}
              </div>
            </div>
          );
        })}
      </div>

      {/* Live Current Action Ticker + Files Touched */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-canvas px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {isHalted ? (
            <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
          ) : (
            <Sparkles
              className={`h-3.5 w-3.5 shrink-0 text-indigo-400 ${
                reducedMotion ? "" : "animate-pulse"
              }`}
            />
          )}
          <motion.span
            key={progress.currentActionLabel}
            data-testid="remediation-live-ticker"
            initial={
              reducedMotion
                ? false
                : { opacity: 0, y: 2, filter: "blur(2px)" }
            }
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            transition={BLUR_SWAP_TRANSITION}
            className="truncate font-mono text-xs text-zinc-200"
          >
            {progress.currentActionLabel}
          </motion.span>
        </div>

        <Link
          href={`/projects/${deploymentId}/deploy`}
          className="inline-flex shrink-0 items-center gap-1 font-mono text-xs text-zinc-400 hover:text-zinc-200 transition-colors"
        >
          <span>Full stream</span>
          <ArrowUpRight className="h-3 w-3" />
        </Link>
      </div>

      {/* Files Touched Pills */}
      {progress.filesTouched.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-xs text-zinc-400">
            Touched:
          </span>
          {progress.filesTouched.map((fp) => (
            <span
              key={fp}
              className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-xs text-emerald-300"
            >
              <FileCode className="h-3 w-3" />
              <span>{fp}</span>
            </span>
          ))}
        </div>
      )}

      {/* Rolling Live Event Feed */}
      {recentEvents.length > 0 && (
        <div className="max-h-36 space-y-1 overflow-y-auto rounded-lg border border-zinc-800/80 bg-canvas/80 p-2 font-mono text-xs">
          {recentEvents.map((evt) => {
            const badge = KIND_BADGE[evt.kind];
            return (
              <div
                key={evt.id}
                className="flex items-start gap-2 rounded px-1.5 py-0.5 text-zinc-300"
              >
                <span className="shrink-0 text-xs text-zinc-400 tabular-nums">
                  {evt.timestamp || "--:--:--"}
                </span>
                <span
                  className={`shrink-0 rounded border px-1.5 py-0 text-xs font-semibold ${badge.cls}`}
                >
                  {badge.label}
                </span>
                <span className="min-w-0 flex-1 break-words text-zinc-300">
                  {evt.message}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
