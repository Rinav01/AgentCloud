"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  ExternalLink,
  KeyRound,
  ShieldCheck,
  Sparkles,
  RotateCw,
  Terminal,
  Clock,
  XCircle,
  CheckCircle2,
} from "lucide-react";
import { DeploymentRecord, DeploymentState } from "@/lib/api/types";
import {
  describeDeploymentState,
  PrimaryActionKind,
} from "@/lib/deployment/stateCopy";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { formatDuration } from "@/lib/deployment/formatDuration";
import { resolvePrimaryAction } from "@/lib/deployment/primaryAction";
import { useCelebrateOnce } from "@/lib/deployment/useCelebrateOnce";
import { ConfettiBurst } from "@/components/services/DeploymentOrchestrationView";

export interface DeploymentProgressHeroProps {
  projectId: string;
  deployment?: DeploymentRecord | null;
  overrideState?: DeploymentState;
  elapsedSeconds?: number;
  liveUrl?: string | null;
  /** Unused since the stage picture was removed; kept so callers needn't change. */
  missingSecretsCount?: number;
  onOpenGateModal?: () => void;
  onConfigureSecretsClick?: () => void;
  onRetry?: () => void;
  onCancel?: () => Promise<void> | void;
  hideViewLogsAction?: boolean;
  /** The sticky next-action bar is showing this state's primary action: don't repeat it. */
  primaryActionInBar?: boolean;
}

const ACCENT_STYLES = {
  blue: {
    border: "border-blue-500/30",
    pill: "border-blue-500/35 bg-blue-500/10 text-blue-300",
    dot: "bg-blue-400",
    bar: "bg-blue-500",
    cta: "bg-zinc-100 text-zinc-950 hover:bg-white",
  },
  indigo: {
    border: "border-indigo-500/35",
    pill: "border-indigo-500/40 bg-indigo-500/12 text-indigo-300",
    dot: "bg-indigo-400",
    bar: "bg-indigo-500",
    cta: "bg-indigo-500 text-white hover:bg-indigo-400",
  },
  emerald: {
    border: "border-emerald-500/35",
    pill: "border-emerald-500/40 bg-emerald-500/12 text-emerald-300",
    dot: "bg-emerald-400",
    bar: "bg-emerald-500",
    cta: "bg-emerald-400 text-zinc-950 hover:bg-emerald-300",
  },
  rose: {
    border: "border-rose-500/35",
    pill: "border-rose-500/40 bg-rose-500/12 text-rose-300",
    dot: "bg-rose-400",
    bar: "bg-rose-500",
    cta: "bg-zinc-100 text-zinc-950 hover:bg-white",
  },
} as const;

export default function DeploymentProgressHero({
  projectId,
  deployment,
  overrideState,
  elapsedSeconds,
  liveUrl,
  onOpenGateModal,
  onConfigureSecretsClick,
  onRetry,
  onCancel,
  hideViewLogsAction = false,
  primaryActionInBar = false,
}: DeploymentProgressHeroProps) {
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const activeState: DeploymentState =
    overrideState || deployment?.state || "QUEUED";
  const descriptor = describeDeploymentState(activeState);
  const palette = ACCENT_STYLES[descriptor.accent];

  const resolvedUrl = liveUrl || deployment?.url || null;
  const isLive = activeState === "LIVE" || activeState === "RUNNING";
  // First time this browser sees the deployment live (shared with the Live tab).
  const celebrate = useCelebrateOnce(deployment?.id || projectId, isLive);
  const canCancel =
    Boolean(onCancel) &&
    !descriptor.isTerminal &&
    activeState !== "CANCELLING";

  const elapsedLabel = formatDuration(elapsedSeconds);

  const renderActionIcon = (kind: PrimaryActionKind) => {
    switch (kind) {
      case "open-live":
        return <ExternalLink className="h-3.5 w-3.5" />;
      case "configure-secrets":
        return <KeyRound className="h-3.5 w-3.5" />;
      case "review-gate":
        return <ShieldCheck className="h-3.5 w-3.5" />;
      case "view-fixes":
        return <Sparkles className="h-3.5 w-3.5" />;
      case "retry":
        return <RotateCw className="h-3.5 w-3.5" />;
      default:
        return <Terminal className="h-3.5 w-3.5" />;
    }
  };

  const renderPrimaryCta = () => {
    if (primaryActionInBar) return null;
    const action = resolvePrimaryAction(activeState, deployment?.block_reason);
    if (!action) return null;
    if (action.kind === "view-logs" && hideViewLogsAction) return null;

    const btnClass = `inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-[color,background-color,transform] duration-150 active:scale-[0.97] cursor-pointer ${palette.cta}`;

    // The header owns "Open Live App"; the hero shows the address instead (see below).
    if (action.kind === "open-live") return null;

    if (action.kind === "review-gate" && onOpenGateModal) {
      return (
        <button type="button" onClick={onOpenGateModal} className={btnClass}>
          {renderActionIcon(action.kind)}
          <span>{action.label}</span>
        </button>
      );
    }

    if (action.kind === "configure-secrets") {
      if (onConfigureSecretsClick) {
        return (
          <button
            type="button"
            onClick={onConfigureSecretsClick}
            className={btnClass}
          >
            {renderActionIcon(action.kind)}
            <span>{action.label}</span>
          </button>
        );
      }
      return (
        <Link href={`/projects/${projectId}/settings`} className={btnClass}>
          {renderActionIcon(action.kind)}
          <span>{action.label}</span>
        </Link>
      );
    }

    if (action.kind === "retry" && onRetry) {
      return (
        <button type="button" onClick={onRetry} className={btnClass}>
          {renderActionIcon(action.kind)}
          <span>{action.label}</span>
        </button>
      );
    }

    if (action.hrefSuffix) {
      return (
        <Link
          href={`/projects/${projectId}${action.hrefSuffix}`}
          className={btnClass}
        >
          {renderActionIcon(action.kind)}
          <span>{action.label}</span>
        </Link>
      );
    }

    return null;
  };

  const handleConfirmCancel = async () => {
    if (!onCancel) return;
    setCancelling(true);
    try {
      await onCancel();
    } finally {
      setCancelling(false);
      setConfirmCancelOpen(false);
    }
  };

  return (
    <>
      <section
        data-testid="deployment-progress-hero"
        className={`relative overflow-hidden rounded-2xl border bg-surface p-4 sm:p-6 shadow-xl ${palette.border}`}
      >
        <ConfettiBurst active={celebrate} />
        {/* Announces state changes only. The whole card isn't live: its timer ticks every second. */}
        <p role="status" className="sr-only" data-testid="hero-status-announcer">
          {descriptor.headline}
        </p>
        <div>
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-xs font-semibold ${palette.pill}`}
              >
                <span aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${palette.dot} ${
                    descriptor.isTerminal ? "" : "animate-pulse"
                  }`}
                />
                <span>{descriptor.stepLabel.toUpperCase()}</span>
              </span>

              {elapsedLabel && !isLive && (
                <span className="inline-flex items-center gap-1 rounded-full border border-zinc-800 bg-canvas px-2.5 py-1 font-mono text-xs text-zinc-400">
                  <Clock className="h-3 w-3 text-zinc-400" />
                  <span>{elapsedLabel}</span>
                </span>
              )}

              {isLive && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-xs text-emerald-300">
                  <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                  <span>{deployment?.last_test_result?.probe_status ? "Health check passed" : "Live"}</span>
                </span>
              )}
            </div>

            <div className="space-y-1.5">
              <h2 className="font-heading text-lg font-bold tracking-tight text-zinc-50 sm:text-2xl">
                {descriptor.headline}
              </h2>
              <p className="max-w-2xl text-xs leading-relaxed text-zinc-400 sm:text-sm">
                {descriptor.explanation}
              </p>

              {deployment?.error &&
                (activeState === "FAILED" || activeState === "ERROR") && (
                  <div className="mt-2 rounded-lg border border-rose-500/30 bg-rose-950/25 px-3 py-2 font-mono text-xs text-rose-200">
                    <span className="font-semibold text-rose-300">
                      Diagnosis:{" "}
                    </span>
                    <span className="break-words">{deployment.error}</span>
                  </div>
                )}
            </div>

            {isLive && resolvedUrl && (
              <p data-testid="hero-live-url" className="text-sm text-zinc-300">
                Live at{" "}
                <a
                  href={resolvedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-emerald-300 underline-offset-2 hover:underline"
                >
                  {resolvedUrl.replace(/^https?:\/\//, "")}
                </a>
              </p>
            )}

            {/* Primary CTA & Contextual Quick Navigation */}
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              {renderPrimaryCta()}

              {isLive && resolvedUrl && (
                <Link
                  href={`/projects/${projectId}/live`}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-zinc-800 bg-canvas px-3.5 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
                >
                  <span>Live app details</span>
                </Link>
              )}

              {(deployment?.remediation_timeline?.length || 0) > 0 && (
                <Link
                  href={`/projects/${projectId}/fixes`}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-2 text-xs font-medium text-indigo-300 transition-colors hover:bg-indigo-500/20"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>
                    View AI Fixes ({deployment?.remediation_timeline?.length})
                  </span>
                </Link>
              )}

              {canCancel && (
                <button
                  type="button"
                  onClick={() => setConfirmCancelOpen(true)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-zinc-800 bg-canvas px-3 py-2 text-xs font-medium text-zinc-400 transition-colors hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 cursor-pointer"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  <span>Cancel Run</span>
                </button>
              )}
            </div>
          </div>

        </div>
      </section>

      <ConfirmDialog
        isOpen={confirmCancelOpen}
        title="Cancel active deployment run?"
        description="This will stop the running sandbox build or test container and release resources. You can start a new deployment run at any time."
        confirmLabel={cancelling ? "Cancelling..." : "Cancel Deployment"}
        tone="danger"
        busy={cancelling}
        onConfirm={handleConfirmCancel}
        onClose={() => setConfirmCancelOpen(false)}
      />
    </>
  );
}
