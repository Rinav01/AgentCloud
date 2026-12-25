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
  GitBranch,
  Cpu,
} from "lucide-react";
import { DeploymentRecord, DeploymentState } from "@/lib/api/types";
import {
  describeDeploymentState,
  PrimaryActionKind,
} from "@/lib/deployment/stateCopy";
import DeploymentStageCanvas from "@/components/deployment/DeploymentStageCanvas";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { deployedBranchLabel } from "@/lib/deployment/revision";
import { formatDuration } from "@/lib/deployment/formatDuration";

export interface DeploymentProgressHeroProps {
  projectId: string;
  deployment?: DeploymentRecord | null;
  overrideState?: DeploymentState;
  elapsedSeconds?: number;
  liveUrl?: string | null;
  missingSecretsCount?: number;
  onOpenGateModal?: () => void;
  onConfigureSecretsClick?: () => void;
  onRetry?: () => void;
  onCancel?: () => Promise<void> | void;
  hideViewLogsAction?: boolean;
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
  missingSecretsCount = 0,
  onOpenGateModal,
  onConfigureSecretsClick,
  onRetry,
  onCancel,
  hideViewLogsAction = false,
}: DeploymentProgressHeroProps) {
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const activeState: DeploymentState =
    overrideState || deployment?.state || "QUEUED";
  const descriptor = describeDeploymentState(activeState);
  const palette = ACCENT_STYLES[descriptor.accent];

  const primaryComponent =
    deployment?.scan_report?.raw_analysis?.components?.[0];
  const detectedFramework =
    primaryComponent?.framework || primaryComponent?.language || null;
  const detectedPort =
    deployment?.last_test_result?.port ||
    deployment?.deployment_handle?.port ||
    primaryComponent?.port ||
    null;
  const branch = deployedBranchLabel(deployment);
  const resolvedUrl = liveUrl || deployment?.url || null;
  const isLive = activeState === "LIVE" || activeState === "RUNNING";
  const canCancel =
    Boolean(onCancel) &&
    !descriptor.isTerminal &&
    activeState !== "CANCELLING";

  const attemptCount =
    deployment?.remediation_timeline?.length ||
    deployment?.remediation_history?.length ||
    1;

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
    const action = descriptor.primaryAction;
    if (!action) return null;
    if (action.kind === "view-logs" && hideViewLogsAction) return null;

    const btnClass = `inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-[color,background-color,transform] duration-150 active:scale-[0.97] cursor-pointer ${palette.cta}`;

    if (action.kind === "open-live" && resolvedUrl) {
      return (
        <a
          href={resolvedUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={btnClass}
        >
          <span>{action.label}</span>
          {renderActionIcon(action.kind)}
        </a>
      );
    }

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
        {/* Announces state changes only. The whole card isn't live: its timer ticks every second. */}
        <p role="status" className="sr-only" data-testid="hero-status-announcer">
          {descriptor.headline}
        </p>
        <div className="grid grid-cols-1 items-center gap-5 lg:grid-cols-12 lg:gap-6">
          {/* Left Narrative, Progress Bar & Next-Step Actions */}
          <div className="space-y-4 lg:col-span-7">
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

            {/* Smooth Progress Meter */}
            <div className="space-y-1.5 pt-0.5">
              <div className="flex items-center justify-between font-mono text-xs text-zinc-400">
                <span>{descriptor.stepLabel}</span>
                <span className="text-zinc-200">{descriptor.progressPct}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full border border-zinc-800 bg-canvas">
                <div
                  className={`h-full rounded-full transition-[width] duration-700 ease-out ${palette.bar}`}
                  style={{ width: `${descriptor.progressPct}%` }}
                />
              </div>
            </div>

            {/* Primary CTA & Contextual Quick Navigation */}
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              {renderPrimaryCta()}

              {isLive && resolvedUrl && (
                <Link
                  href={`/projects/${projectId}/live`}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-zinc-800 bg-canvas px-3.5 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
                >
                  <span>Live Endpoint Details</span>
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

          {/* Right Bespoke State-Reactive SVG Stage Canvas */}
          <div className="space-y-2 lg:col-span-5">
            <DeploymentStageCanvas
              scene={descriptor.scene}
              state={activeState}
              framework={detectedFramework}
              port={detectedPort}
              attempt={attemptCount}
              maxAttempts={3}
              probeLatencyMs={deployment?.last_test_result?.probe_latency_ms}
              missingSecretsCount={missingSecretsCount}
            />

            {/* Compact Context Metadata Bar below SVG */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-canvas/80 px-3 py-1.5 font-mono text-xs text-zinc-400">
              <span className="inline-flex items-center gap-1.5 truncate">
                <Cpu className="h-3 w-3 text-zinc-400 shrink-0" />
                <span className="truncate">
                  {detectedFramework || "Auto-Detect Stack"}
                  {detectedPort ? ` · :${detectedPort}` : ""}
                </span>
              </span>
              <span className="inline-flex items-center gap-1 text-zinc-400">
                <GitBranch className="h-3 w-3" />
                <span>{branch}</span>
              </span>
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
