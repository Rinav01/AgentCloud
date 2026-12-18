"use client";

import Link from "next/link";
import { useState } from "react";
import {
  Sparkles,
  CheckCircle2,
  XCircle,
  RotateCcw,
  GitPullRequest,
  Terminal,
  Check,
  Database,
  KeyRound,
  RefreshCw,
  FileDiff,
} from "lucide-react";
import {
  RemediationAttemptSummary,
  RemediationChangesResponse,
  RemediationJobResult,
  RemediationJobStatus,
  DeploymentState,
} from "@/lib/api/types";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import GitDiffStudio from "@/components/remediation/GitDiffStudio";
import RemediationLoopGraphic from "@/components/graphics/RemediationLoopGraphic";

interface RemediationAgentViewProps {
  deploymentId: string;
  pipelineState?: DeploymentState;
  failureClass?: string | null;
  errorMessage?: string | null;
  warnings?: Array<{ code: string; message: string }>;
  hasGoodImage?: boolean;
  remediationTimeline?: RemediationAttemptSummary[];
  remediationStatus?: RemediationJobStatus | null;
  remediationChanges?: RemediationChangesResponse | null;
  remediationResult?: RemediationJobResult | null;
  onActionComplete?: () => void;
  onFixDatabase?: () => void;
}

export default function RemediationAgentView({
  deploymentId,
  pipelineState = "AWAITING_APPROVAL",
  failureClass,
  errorMessage,
  warnings = [],
  hasGoodImage = false,
  remediationTimeline,
  remediationStatus,
  remediationChanges,
  remediationResult,
  onActionComplete,
  onFixDatabase,
}: RemediationAgentViewProps) {
  const [isApproving, setIsApproving] = useState(false);
  const [isRejecting, setIsRejecting] = useState(false);
  const [isRerunning, setIsRerunning] = useState(false);
  const [isRetryingTest, setIsRetryingTest] = useState(false);
  const [isOpeningPr, setIsOpeningPr] = useState(false);
  const [rejectDialogOpen, setRejectDialogOpen] = useState(false);
  const [approvedSuccess, setApprovedSuccess] = useState(false);
  const [actionNotice, setActionNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const changes: RemediationChangesResponse = remediationChanges || {
    deployment_id: deploymentId,
    state: pipelineState,
    summary: {
      files_added: 0,
      files_modified: 0,
      files_deleted: 0,
      total_insertions: 0,
      total_deletions: 0,
    },
    changes: [],
  };

  const toolCalls = remediationResult?.tool_calls || [];
  const attempts =
    remediationResult?.attempts && remediationResult.attempts.length > 0
      ? remediationResult.attempts
      : remediationTimeline || [];
  const isFailedState = pipelineState === "FAILED" || pipelineState === "ERROR";
  const canApproveOrReject = pipelineState === "AWAITING_APPROVAL";
  const canRunManualRemediation = [
    "FAILED",
    "ERROR",
    "AWAITING_APPROVAL",
    "RUNNING",
    "LIVE",
  ].includes(pipelineState);

  const handleApprove = async () => {
    setIsApproving(true);
    setActionNotice(null);
    try {
      await deploymentsApi.approve(deploymentId, "Web User");
      setApprovedSuccess(true);
      if (onActionComplete) onActionComplete();
    } catch (err: unknown) {
      setActionNotice({
        kind: "err",
        text: `Approval failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsApproving(false);
    }
  };

  const executeReject = async () => {
    setIsRejecting(true);
    setActionNotice(null);
    try {
      await deploymentsApi.reject(deploymentId);
      setRejectDialogOpen(false);
      if (onActionComplete) onActionComplete();
    } catch (err: unknown) {
      setActionNotice({
        kind: "err",
        text: `Rejection failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsRejecting(false);
    }
  };

  const handleRerun = async () => {
    setIsRerunning(true);
    setActionNotice(null);
    try {
      await deploymentsApi.rerunRemediation(deploymentId);
      setActionNotice({
        kind: "ok",
        text: "Remediation loop started — collecting logs and synthesizing fixes...",
      });
      if (onActionComplete) onActionComplete();
    } catch (err: unknown) {
      setActionNotice({
        kind: "err",
        text: `Remediation failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsRerunning(false);
    }
  };

  const handleOpenPr = async () => {
    setIsOpeningPr(true);
    setActionNotice(null);
    try {
      await deploymentsApi.openPr(deploymentId);
      setActionNotice({ kind: "ok", text: "Pull request opened on GitHub." });
      if (onActionComplete) onActionComplete();
    } catch (err: unknown) {
      setActionNotice({
        kind: "err",
        text: `Could not open PR: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsOpeningPr(false);
    }
  };

  const handleRetryFromLastGoodImage = async () => {
    setIsRetryingTest(true);
    setActionNotice(null);
    try {
      const res = await deploymentsApi.retryFromLastGoodImage(deploymentId);
      setActionNotice({
        kind: "ok",
        text: `Retrying TESTING stage using last good image (${res.reused_image || "cached"}) — no rebuild needed.`,
      });
      if (onActionComplete) onActionComplete();
    } catch (err: unknown) {
      setActionNotice({
        kind: "err",
        text: `Retry failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsRetryingTest(false);
    }
  };

  return (
    <div className="space-y-4">
      {warnings.length > 0 && (
        <div
          data-testid="remediation-warnings-banner"
          className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 space-y-1"
        >
          {warnings.map((w) => (
            <div key={w.code} className="flex items-center gap-2">
              <span className="font-mono font-semibold text-amber-300">[{w.code}]</span>
              <span>{w.message}</span>
            </div>
          ))}
        </div>
      )}
      {/* What to do next panel when deployment fails */}
      {isFailedState && (
        <div
          data-testid="what-to-do-next-card"
          className="rounded-lg border border-rose-500/30 bg-rose-950/15 p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-rose-300">
                {failureClass || attempts[attempts.length - 1]?.failure_class || "FAILED"}
              </span>
              <h3 className="mt-1.5 text-sm font-semibold text-zinc-100">
                What to do next
              </h3>
              {errorMessage && (
                <div className="mt-1 space-y-1.5">
                  {errorMessage.includes("Previous version is still live") && (
                    <div className="rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-200">
                      Previous version is still live; new version failed to start
                    </div>
                  )}
                  <p className="font-mono text-xs whitespace-pre-wrap text-rose-200/90">
                    {errorMessage}
                  </p>
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {onFixDatabase && (
              <button
                type="button"
                data-testid="action-fix-database"
                onClick={onFixDatabase}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-3 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25"
              >
                <Database className="h-3.5 w-3.5" />
                <span>Fix database</span>
              </button>
            )}
            <Link
              href={`/projects/${deploymentId}/settings`}
              data-testid="action-edit-secrets"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
            >
              <KeyRound className="h-3.5 w-3.5 text-amber-300" />
              <span>Edit secrets</span>
            </Link>
            {hasGoodImage && (
              <button
                type="button"
                data-testid="action-retry-last-image"
                disabled={isRetryingTest}
                onClick={() => void handleRetryFromLastGoodImage()}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-500 px-3 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isRetryingTest ? "animate-spin" : ""}`} />
                <span>
                  {isRetryingTest ? "Retrying Testing..." : "Retry from last good image"}
                </span>
              </button>
            )}
            {changes.changes.length > 0 && (
              <a
                href="#git-diff-studio"
                data-testid="action-view-diff"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
              >
                <FileDiff className="h-3.5 w-3.5 text-emerald-300" />
                <span>View diff</span>
              </a>
            )}
          </div>
        </div>
      )}
      {/* Header & Action Gatekeeper Bar with Animated SVG Synthesis Schematic */}
      <div
        className={`rounded-xl border p-4 sm:p-5 ${
          pipelineState === "AWAITING_APPROVAL"
            ? "border-indigo-500/40 bg-[#111216]"
            : "border-[#24262f] bg-[#111216]"
        }`}
      >
        <div className="grid grid-cols-1 items-center gap-4 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-8">
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-indigo-400">
                <Sparkles className="h-4 w-4" />
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[15px] font-semibold text-zinc-100">
                    Remediation Agent
                  </h2>
                  <span className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-0.5 font-mono text-xs text-indigo-300">
                    Attempt {remediationStatus?.attempt || remediationResult?.attempt || 1} of 3
                  </span>
                  <span className="rounded-full border border-zinc-800 bg-zinc-950 px-2.5 py-0.5 font-mono text-xs text-zinc-400">
                    {changes.summary.total_insertions} insertions, {changes.summary.total_deletions} deletions
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                  When a build or health probe fails in the sandbox, our AI SWE agent diagnoses the root cause, applies a minimal Git patch, and re-verifies automatically.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {canRunManualRemediation && (
              <button
                type="button"
                onClick={handleRerun}
                disabled={isRerunning || approvedSuccess}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-800 disabled:opacity-50"
              >
                <RotateCcw className={`h-3.5 w-3.5 ${isRerunning ? "animate-spin" : ""}`} />
                <span>
                  {pipelineState === "AWAITING_APPROVAL" ? "Re-run Agent" : "Run remediation"}
                </span>
              </button>
            )}

            {canApproveOrReject && (
              <>
                <button
                  type="button"
                  onClick={handleOpenPr}
                  disabled={isOpeningPr || approvedSuccess}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-800 disabled:opacity-50"
                >
                  <GitPullRequest className="h-3.5 w-3.5" />
                  <span>Open PR</span>
                </button>

                <button
                  type="button"
                  onClick={() => setRejectDialogOpen(true)}
                  disabled={isRejecting || approvedSuccess}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-500/35 bg-rose-500/10 px-3 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  <span>Reject Fixes</span>
                </button>

                <button
                  type="button"
                  onClick={handleApprove}
                  disabled={isApproving || approvedSuccess}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
                >
                  {approvedSuccess ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      <span>Approved & Applied</span>
                    </>
                  ) : isApproving ? (
                    <span>Applying...</span>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Approve & Continue Pipeline</span>
                    </>
                  )}
                </button>
              </>
            )}
            </div>
          </div>

          <div className="lg:col-span-4">
            <div className="overflow-hidden rounded-xl border border-zinc-800/90 bg-[#09090b] px-2 py-0.5">
              <RemediationLoopGraphic />
            </div>
          </div>
        </div>

        {actionNotice && (
          <div
            className={`mt-3 rounded-md border px-3 py-2 text-xs font-mono ${actionNotice.kind === "err"
                ? "border-rose-500/40 bg-rose-500/10 text-rose-200"
                : "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
              }`}
          >
            {actionNotice.text}
          </div>
        )}
      </div>

      {/* 4-Stage Agent Reasoning Strip */}
      <div
        data-testid="agent-reasoning-flow"
        className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="rounded-xl border border-[#24262f] bg-[#111216] p-3.5">
          <div className="font-mono text-[11px] text-zinc-400">
            1 &middot; Diagnosis &amp; Evidence
          </div>
          <div className="mt-1 truncate text-xs font-semibold text-zinc-100">
            {failureClass ||
              attempts[attempts.length - 1]?.failure_class ||
              "Automated inspection"}
          </div>
          <div className="mt-0.5 truncate text-[11px] text-zinc-400">
            {errorMessage ||
              attempts[attempts.length - 1]?.short_root_cause ||
              "Inspecting sandbox failure signals"}
          </div>
        </div>

        <div className="rounded-xl border border-[#24262f] bg-[#111216] p-3.5">
          <div className="font-mono text-[11px] text-zinc-400">
            2 &middot; Tool Trace
          </div>
          <div className="mt-1 text-xs font-semibold text-zinc-100 tabular-nums">
            {toolCalls.length} {toolCalls.length === 1 ? "tool call" : "tool calls"}
          </div>
          <div className="mt-0.5 text-[11px] text-zinc-400 tabular-nums">
            Across {Math.max(1, attempts.length)}{" "}
            {Math.max(1, attempts.length) === 1 ? "attempt" : "attempts"}
          </div>
        </div>

        <div className="rounded-xl border border-[#24262f] bg-[#111216] p-3.5">
          <div className="font-mono text-[11px] text-zinc-400">
            3 &middot; Patch Diff
          </div>
          <div className="mt-1 text-xs font-semibold text-zinc-100 tabular-nums">
            {changes.changes.length}{" "}
            {changes.changes.length === 1 ? "file modified" : "files modified"}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-emerald-400 tabular-nums">
            +{changes.summary.total_insertions} / -{changes.summary.total_deletions} lines
          </div>
        </div>

        <div className="rounded-xl border border-[#24262f] bg-[#111216] p-3.5">
          <div className="font-mono text-[11px] text-zinc-400">
            4 &middot; Verification
          </div>
          <div className="mt-1 text-xs font-semibold text-zinc-100">
            {pipelineState === "AWAITING_APPROVAL"
              ? "Passed Sandbox Gate"
              : pipelineState === "LIVE" || pipelineState === "RUNNING"
                ? "Verified Live"
                : isFailedState
                  ? "Needs Attention"
                  : pipelineState.replace(/_/g, " ")}
          </div>
          <div className="mt-0.5 text-[11px] text-zinc-400">
            {canApproveOrReject
              ? "Ready for sign-off"
              : isFailedState
                ? "Review failure & retry"
                : "Tracked in pipeline"}
          </div>
        </div>
      </div>

      {/* Real Remediation Attempts Timeline */}
      <div className="rounded-xl border border-[#24262f] bg-[#111216] p-5">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
              Remediation Attempts Timeline
            </h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Automatic &amp; manual recovery steps: failure detected, LLM/heuristic diagnosis, code/config patch, and redeploy verification.
            </p>
          </div>
          <span className="font-mono text-xs text-zinc-400">
            {attempts.length} {attempts.length === 1 ? "Attempt" : "Attempts"} Logged
          </span>
        </div>

        {attempts.length === 0 ? (
          <div className="py-6 text-center text-xs text-zinc-500">
            {pipelineState === "REMEDIATING"
              ? "Analyzing failure logs and synthesizing patch..."
              : pipelineState === "AWAITING_SECRETS"
                ? "Remediation paused: configure missing application secrets in Settings & Secrets."
                : "No remediation runs recorded yet for this deployment."}
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {attempts.map((att, idx) => {
              const outcome = att.outcome || (att.result === "completed" ? "succeeded" : att.result);
              const badgeCls =
                outcome === "succeeded" || outcome === "fixed"
                  ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30"
                  : outcome === "reverted" || outcome === "skipped-infra"
                    ? "bg-amber-500/10 text-amber-300 border border-amber-500/30"
                    : "bg-rose-500/10 text-rose-300 border border-rose-500/30";
              return (
                <div
                  key={`${att.attempt}-${idx}`}
                  className="rounded-md border border-zinc-800 bg-[#09090b] p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 font-mono text-[11px] text-indigo-300">
                        Attempt #{att.attempt} of 3
                      </span>
                      {att.failure_class && (
                        <span className="rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-zinc-200">
                          {att.failure_class}
                        </span>
                      )}
                      <span className="font-mono text-zinc-400">
                        Stage: {att.failed_stage}
                      </span>
                      {typeof att.duration_sec === "number" && att.duration_sec > 0 && (
                        <span className="font-mono text-[11px] text-zinc-500">
                          ({att.duration_sec.toFixed(1)}s)
                        </span>
                      )}
                    </div>
                    <span className={`rounded px-2 py-0.5 font-mono text-[10px] uppercase ${badgeCls}`}>
                      {outcome}
                    </span>
                  </div>
                  {(att.short_root_cause || att.failure_reason) && (
                    <p className="mt-2 text-rose-300 font-mono text-[11px]">
                      Root cause: {att.short_root_cause || att.failure_reason}
                    </p>
                  )}
                  {(att.action || att.diagnosis) && (
                    <p className="mt-1.5 text-zinc-200 leading-relaxed">
                      Action: {att.action || att.diagnosis}
                    </p>
                  )}
                  {att.files_changed && att.files_changed.length > 0 && (
                    <p className="mt-1.5 font-mono text-[11px] text-emerald-400">
                      Files changed: {att.files_changed.join(", ")}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Main Grid: Git Diff Studio on Top/Right + Agent Audit Stream on Left */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Tool Call Audit Stream */}
        <div className="rounded-xl border border-[#24262f] bg-[#111216] p-4 lg:col-span-4">
          <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5">
            <span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-300">
              <Terminal className="h-3.5 w-3.5 text-zinc-400" />
              <span>Agent Audit Stream</span>
            </span>
            <span className="font-mono text-[10px] text-zinc-500">
              {toolCalls.length} Actions
            </span>
          </div>

          <div className="mt-3 space-y-2.5">
            {toolCalls.length === 0 ? (
              <div className="py-8 text-center text-xs text-zinc-500">
                {pipelineState === "REMEDIATING"
                  ? "Remediation agent is inspecting repository..."
                  : "Standby — No automated tool invocations needed."}
              </div>
            ) : (
              toolCalls.map((call, idx) => (
                <div
                  key={idx}
                  className="rounded-md border border-zinc-800 bg-[#09090b] p-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-indigo-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-indigo-400" />
                      <span>{call.tool}</span>
                    </span>
                    <span className="font-mono text-[10px] text-zinc-500">
                      {call.timestamp || "10:14"}
                    </span>
                  </div>
                  {call.arguments && (
                    <div className="mt-1.5 rounded border border-zinc-800/80 bg-zinc-950 p-1.5 font-mono text-[11px] text-zinc-400">
                      {JSON.stringify(call.arguments)}
                    </div>
                  )}
                  {call.output && (
                    <p className="mt-1.5 text-xs text-zinc-300 leading-relaxed">
                      {call.output}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Git Diff Studio */}
        <div id="git-diff-studio" className="lg:col-span-8">
          <GitDiffStudio
            changes={changes.changes}
            onOpenPr={handleOpenPr}
            prPending={isOpeningPr}
          />
        </div>
      </div>

      <ConfirmDialog
        isOpen={rejectDialogOpen}
        title="Reject AI remediation fixes?"
        description="Are you sure you want to reject the AI proposals? The pipeline will halt."
        confirmLabel={isRejecting ? "Rejecting..." : "Reject & Halt Pipeline"}
        cancelLabel="Cancel"
        tone="danger"
        busy={isRejecting}
        onConfirm={() => void executeReject()}
        onClose={() => setRejectDialogOpen(false)}
      />
    </div>
  );
}
