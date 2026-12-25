"use client";

import Link from "next/link";
import { useState } from "react";
import { Clock, RotateCw, XCircle } from "lucide-react";
import { describeDeploymentState } from "@/lib/deployment/stateCopy";
import { formatDuration } from "@/lib/deployment/formatDuration";

const DOT_CLASS: Record<string, string> = {
  blue: "bg-blue-400 animate-pulse",
  indigo: "bg-indigo-400",
  emerald: "bg-emerald-400",
  rose: "bg-rose-400",
};

export interface PipelineStatusStripProps {
  projectId: string;
  state?: string | null;
  elapsedSeconds?: number | null;
  onRetry?: () => Promise<void> | void;
  onCancel?: () => Promise<void> | void;
}

/**
 * One line of status above the logs on Pipeline & Logs. The full status and
 * the next step (approve, add secrets, review fixes) live on Overview, so this
 * strip links there instead of repeating them.
 */
export default function PipelineStatusStrip({
  projectId,
  state,
  elapsedSeconds,
  onRetry,
  onCancel,
}: PipelineStatusStripProps) {
  const [pending, setPending] = useState<"retry" | "cancel" | null>(null);
  const desc = describeDeploymentState(state);
  const normalized = String(state || "").toUpperCase();
  const elapsedLabel = desc.isTerminal ? null : formatDuration(elapsedSeconds);
  const canCancel = Boolean(onCancel) && !desc.isTerminal && normalized !== "CANCELLING";
  const canRetry = Boolean(onRetry) && desc.primaryAction?.kind === "retry";
  const needsUser = desc.isActionRequired;

  const run = async (kind: "retry" | "cancel", fn?: () => Promise<void> | void) => {
    if (!fn) return;
    setPending(kind);
    try {
      await fn();
    } finally {
      setPending(null);
    }
  };

  return (
    <div
      data-testid="pipeline-status-strip"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-surface px-4 py-3"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1" role="status">
        <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${DOT_CLASS[desc.accent] ?? DOT_CLASS.blue}`} />
        <span className="text-sm font-semibold text-zinc-100">{desc.headline}</span>
        <span className="text-xs text-zinc-400">{desc.stepLabel}</span>
        {elapsedLabel && (
          <span className="inline-flex items-center gap-1 font-mono text-xs text-zinc-400">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{elapsedLabel}</span>
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {needsUser && (
          <Link
            href={`/projects/${projectId}`}
            className="inline-flex h-8 items-center rounded-lg bg-indigo-500 px-3 text-xs font-semibold text-white hover:bg-indigo-400"
          >
            {desc.primaryAction?.label ? `${desc.primaryAction.label} on Overview` : "See what's needed on Overview"}
          </Link>
        )}
        {canRetry && (
          <button
            type="button"
            disabled={pending !== null}
            onClick={() => void run("retry", onRetry)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{pending === "retry" ? "Restarting…" : desc.primaryAction?.label || "Retry"}</span>
          </button>
        )}
        {canCancel && (
          <button
            type="button"
            disabled={pending !== null}
            onClick={() => void run("cancel", onCancel)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-800 bg-canvas px-3 text-xs font-medium text-zinc-400 hover:border-rose-500/40 hover:text-rose-200 disabled:opacity-50 cursor-pointer"
          >
            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{pending === "cancel" ? "Cancelling…" : "Cancel deployment"}</span>
          </button>
        )}
      </div>
    </div>
  );
}
