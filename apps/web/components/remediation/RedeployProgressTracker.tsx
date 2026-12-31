"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  KeyRound,
  RefreshCw,
} from "lucide-react";
import { SpringCounter } from "@/components/motion";
import {
  BLUR_SWAP_TRANSITION,
  SPRING_SNAPPY,
  useMotionEngine,
} from "@/lib/motion-engine";
import {
  REDEPLOY_PHASES,
  type RedeployLiveProgress,
} from "@/lib/deployment/redeployProgress";
import type { StreamConnectionStatus } from "@/lib/stores/deploymentStreamStore";

export interface RedeployProgressTrackerProps {
  deploymentId: string;
  progress: RedeployLiveProgress;
  connectionStatus?: StreamConnectionStatus;
  startedAtMs?: number | null;
}

function formatDurationMMSS(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function RedeployProgressTracker({
  deploymentId,
  progress,
  connectionStatus,
  startedAtMs,
}: RedeployProgressTrackerProps) {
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

  if (!progress.isActive && !progress.isCompleted && !progress.isPaused) {
    return null;
  }

  if (progress.isCompleted) {
    return (
      <div
        data-testid="redeploy-completed-summary"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-950/15 px-4 py-2.5 text-xs"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="flex h-6 w-6 items-center justify-center rounded-full border border-emerald-500/40 bg-emerald-500/15 text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5" />
          </span>
          <span className="font-semibold text-emerald-200">
            Redeployment live &amp; healthy
          </span>
          {elapsedSec > 0 && (
            <span className="font-mono text-xs text-zinc-400 tabular-nums">
              in {formatDurationMMSS(elapsedSec)}
            </span>
          )}
          <span className="text-zinc-600">&middot;</span>
          <span className="font-mono text-xs font-semibold text-emerald-300 tabular-nums">
            100%
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Link
            href={`/projects/${deploymentId}/live`}
            className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 font-mono text-xs font-medium text-emerald-200 hover:bg-emerald-500/20 transition-colors"
          >
            <span>Open Live App</span>
            <ExternalLink className="h-3 w-3" />
          </Link>
          <Link
            href={`/projects/${deploymentId}/deploy`}
            className="inline-flex items-center gap-1 font-mono text-xs text-zinc-300 hover:text-white transition-colors"
          >
            <span>View logs</span>
            <ArrowUpRight className="h-3 w-3" />
          </Link>
        </div>
      </div>
    );
  }

  if (progress.isPaused) {
    return (
      <div
        data-testid="redeploy-paused-summary"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-950/15 px-4 py-2.5 text-xs"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <AlertCircle className="h-4 w-4 text-amber-400" />
          <span className="font-medium text-amber-100">
            {progress.currentActionLabel}
          </span>
        </div>
        {progress.pausedReason === "secrets" && (
          <Link
            href={`/projects/${deploymentId}/settings`}
            className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 font-mono text-xs text-amber-200 hover:bg-amber-500/20 transition-colors"
          >
            <KeyRound className="h-3 w-3" />
            <span>Configure Secrets</span>
          </Link>
        )}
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

  return (
    <section
      data-testid="redeploy-progress-tracker"
      aria-live="polite"
      className="rounded-xl border border-blue-500/35 bg-surface p-4 sm:p-5 space-y-4"
    >
      {/* Top Status Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="relative flex h-2.5 w-2.5">
            {!reducedMotion && (
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-blue-400 opacity-75" />
            )}
            <span aria-hidden="true" className="relative inline-flex h-2.5 w-2.5 rounded-full bg-blue-400" />
          </span>
          <span className="text-xs font-semibold text-zinc-100">
            Redeployment In Progress
          </span>
          <span className="rounded-full border border-blue-500/30 bg-blue-500/10 px-2 py-0.5 font-mono text-xs font-medium text-blue-300">
            {progress.stageBadgeLabel}
          </span>
          <span
            className={`rounded-full border px-2 py-0.5 font-mono text-xs font-medium ${streamBadge.cls}`}
          >
            {streamBadge.label}
          </span>
        </div>

        <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
          <span className="inline-flex items-center gap-1.5 text-zinc-400">
            <Clock className="h-3.5 w-3.5 text-zinc-400" />
            <span>{formatDurationMMSS(elapsedSec)}</span>
          </span>
          <SpringCounter
            value={progress.progressPct}
            suffix="%"
            className="font-semibold text-blue-300"
          />
        </div>
      </div>

      {/* Animated Progress Bar with Shimmer */}
      <div className="relative h-2 w-full overflow-hidden rounded-full bg-zinc-900">
        <motion.div
          className="relative h-full w-full overflow-hidden rounded-full bg-gradient-to-r from-blue-500 via-indigo-400 to-emerald-400"
          style={{ transformOrigin: "left" }}
          initial={false}
          animate={{ scaleX: Math.max(0.06, progress.progressPct / 100) }}
          transition={
            reducedMotion
              ? { duration: 0 }
              : { type: "spring", stiffness: 260, damping: 28 }
          }
        >
          {!reducedMotion && (
            <div className="animate-shimmer-wave absolute inset-0 bg-gradient-to-r from-transparent via-white/30 to-transparent" />
          )}
        </motion.div>
      </div>

      {/* 5-Step Pipeline Milestone Rail */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {REDEPLOY_PHASES.map((phase, idx) => {
          const isDone = idx < progress.activePhaseIndex;
          const isCurrent = idx === progress.activePhaseIndex;

          return (
            <div
              key={phase.id}
              className={`relative rounded-lg border px-2.5 py-2 transition-colors duration-150 ${
                isCurrent
                  ? "border-transparent bg-blue-500/[0.08]"
                  : isDone
                    ? "border-emerald-500/30 bg-emerald-500/[0.05]"
                    : "border-zinc-800/80 bg-canvas/60 opacity-65"
              }`}
            >
              {isCurrent && !reducedMotion && (
                <motion.span
                  layoutId="redeploy-active-phase"
                  aria-hidden="true"
                  transition={{
                    type: "spring",
                    stiffness: SPRING_SNAPPY.stiffness,
                    damping: SPRING_SNAPPY.damping,
                    mass: SPRING_SNAPPY.mass,
                  }}
                  className="pointer-events-none absolute inset-0 rounded-lg border border-blue-400/70"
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
                ) : isCurrent ? (
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-blue-400" />
                ) : (
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-zinc-700" />
                )}
                <span className="sr-only">
                  {isDone ? "completed" : isCurrent ? "in progress" : "not started"}
                </span>
              </div>
              <div
                className={`relative z-10 mt-1 truncate text-xs font-semibold ${
                  isCurrent
                    ? "text-blue-200"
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

      {/* Live Current Action Ticker */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-canvas px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <RefreshCw
            className={`h-3.5 w-3.5 shrink-0 text-blue-400 ${
              reducedMotion ? "" : "animate-spin"
            }`}
          />
          <motion.span
            key={progress.currentActionLabel}
            data-testid="redeploy-live-ticker"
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
    </section>
  );
}
