"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  ShieldCheck,
  Sparkles,
  RotateCw,
  Terminal,
} from "lucide-react";
import { DeploymentRecord, DeploymentState } from "@/lib/api/types";
import {
  describeDeploymentState,
  PrimaryActionKind,
} from "@/lib/deployment/stateCopy";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { formatDuration } from "@/lib/deployment/formatDuration";
import { needsUserAction, resolvePrimaryAction } from "@/lib/deployment/primaryAction";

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
  /** Hide "Step n of 4" where a progress line above already names the steps. */
  hideStepLabel?: boolean;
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
  hideStepLabel = false,
}: DeploymentProgressHeroProps) {
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [copied, setCopied] = useState(false);

  const activeState: DeploymentState =
    overrideState || deployment?.state || "QUEUED";
  const descriptor = describeDeploymentState(activeState);
  const palette = ACCENT_STYLES[descriptor.accent];

  const resolvedUrl = liveUrl || deployment?.url || null;
  const isLive = activeState === "LIVE" || activeState === "RUNNING";
  const needsUser = needsUserAction(activeState);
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

  const runRetry = async () => {
    setRetrying(true);
    try {
      await onRetry?.();
    } finally {
      setRetrying(false);
    }
  };

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(resolvedUrl ?? "");
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked: the address stays selectable.
    }
  };

  // Marks the one button a person has to press.
  const ctaTestId = needsUser ? "next-action-button" : undefined;

  const renderPrimaryCta = () => {
    const action = resolvePrimaryAction(activeState, deployment?.block_reason);
    if (!action) return null;
    if (action.kind === "view-logs" && hideViewLogsAction) return null;

    const btnClass = `inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-[color,background-color,transform] duration-150 active:scale-[0.97] cursor-pointer ${palette.cta}`;

    // The header owns "Open Live App"; the hero shows the address instead (see below).
    if (action.kind === "open-live") return null;

    if (action.kind === "review-gate" && onOpenGateModal) {
      return (
        <button type="button" data-testid={ctaTestId} onClick={onOpenGateModal} className={btnClass}>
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
            data-testid={ctaTestId}
            onClick={onConfigureSecretsClick}
            className={btnClass}
          >
            {renderActionIcon(action.kind)}
            <span>{action.label}</span>
          </button>
        );
      }
      return (
        <Link data-testid={ctaTestId} href={`/projects/${projectId}/settings`} className={btnClass}>
          {renderActionIcon(action.kind)}
          <span>{action.label}</span>
        </Link>
      );
    }

    if (action.kind === "retry" && onRetry) {
      return (
        <button type="button" data-testid={ctaTestId} disabled={retrying} onClick={() => void runRetry()} className={btnClass}>
          {renderActionIcon(action.kind)}
          <span>{retrying ? "Starting…" : action.label}</span>
        </button>
      );
    }

    if (action.hrefSuffix) {
      return (
        <Link
          data-testid={ctaTestId}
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
        className={`space-y-4 rounded-2xl border bg-surface p-5 sm:p-8 ${palette.border}`}
      >
        {/* Announces state changes only. The whole card isn't live: its timer ticks every second. */}
        <p role="status" className="sr-only" data-testid="hero-status-announcer">
          {descriptor.headline}
        </p>

        <div className="space-y-1.5">
          <h2 className="font-heading text-lg font-bold tracking-tight text-zinc-50 sm:text-2xl">
            {descriptor.headline}
          </h2>
          <p className="max-w-2xl text-xs leading-relaxed text-zinc-400 sm:text-sm">
            {descriptor.explanation}
          </p>
        </div>

        {!descriptor.isTerminal && !needsUser && (
          <div className="max-w-xl space-y-1.5">
            <div
              role="progressbar"
              aria-label="Deployment progress"
              aria-valuenow={descriptor.progressPct}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800"
            >
              <div
                className={`h-full rounded-full transition-[width] duration-500 ${palette.bar}`}
                style={{ width: `${descriptor.progressPct}%` }}
              />
            </div>
            <p className="flex justify-between text-xs text-zinc-400">
              <span>{hideStepLabel ? "Running for" : descriptor.stepLabel}</span>
              {elapsedLabel && <span className="font-mono">{elapsedLabel}</span>}
            </p>
          </div>
        )}

        {deployment?.error && (activeState === "FAILED" || activeState === "ERROR") && (
          <details className="text-xs">
            <summary className="cursor-pointer text-zinc-400 hover:text-zinc-200">Show the error</summary>
            <p className="mt-2 break-words rounded-lg border border-rose-500/30 bg-rose-950/25 px-3 py-2 font-mono text-rose-200">
              {deployment.error}
            </p>
          </details>
        )}

        {isLive && resolvedUrl && (
          <div className="flex flex-wrap items-center gap-2">
            <p data-testid="hero-live-url" className="min-w-0 text-sm text-zinc-300">
              <a
                href={resolvedUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="break-all font-mono text-emerald-300 underline underline-offset-4 hover:text-emerald-200 sm:text-base"
              >
                {resolvedUrl.replace(/^https?:\/\//, "")}
              </a>
            </p>
            <button
              type="button"
              onClick={() => void copyUrl()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-800 bg-canvas px-3 text-xs text-zinc-300 hover:border-zinc-700 hover:text-white cursor-pointer"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        )}

        {!isLive && (
          <div className="flex flex-wrap items-center gap-4">
            {renderPrimaryCta()}
            {canCancel && (
              <button
                type="button"
                onClick={() => setConfirmCancelOpen(true)}
                className="text-xs text-zinc-400 underline underline-offset-4 hover:text-rose-300 cursor-pointer"
              >
                Cancel Run
              </button>
            )}
          </div>
        )}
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
