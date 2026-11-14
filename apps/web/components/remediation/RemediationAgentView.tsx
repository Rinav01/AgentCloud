"use client";

import { useState } from "react";
import {
  Sparkles,
  CheckCircle2,
  XCircle,
  RotateCcw,
  GitPullRequest,
  Terminal,
  Check,
} from "lucide-react";
import {
  RemediationChangesResponse,
  RemediationJobResult,
  RemediationJobStatus,
  DeploymentState,
} from "@/lib/api/types";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import GitDiffStudio from "@/components/remediation/GitDiffStudio";
import { RemediationOrbitStudio } from "@/components/services/RemediationOrbitStudio";

interface RemediationAgentViewProps {
  deploymentId: string;
  pipelineState?: DeploymentState;
  remediationStatus?: RemediationJobStatus | null;
  remediationChanges?: RemediationChangesResponse | null;
  remediationResult?: RemediationJobResult | null;
  onActionComplete?: () => void;
}

export default function RemediationAgentView({
  deploymentId,
  pipelineState = "AWAITING_APPROVAL",
  remediationStatus,
  remediationChanges,
  remediationResult,
  onActionComplete,
}: RemediationAgentViewProps) {
  const [isApproving, setIsApproving] = useState(false);
  const [isRejecting, setIsRejecting] = useState(false);
  const [isRerunning, setIsRerunning] = useState(false);
  const [isOpeningPr, setIsOpeningPr] = useState(false);
  const [approvedSuccess, setApprovedSuccess] = useState(false);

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

  const handleApprove = async () => {
    setIsApproving(true);
    try {
      await deploymentsApi.approve(deploymentId, "Web User");
      setApprovedSuccess(true);
      if (onActionComplete) onActionComplete();
    } catch (err: unknown) {
      alert(`Approval failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsApproving(false);
    }
  };

  const handleReject = async () => {
    if (!confirm("Are you sure you want to reject the AI proposals? The pipeline will halt.")) return;
    setIsRejecting(true);
    try {
      await deploymentsApi.reject(deploymentId);
      if (onActionComplete) onActionComplete();
    } catch (err: unknown) {
      alert(`Rejection failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsRejecting(false);
    }
  };

  const handleRerun = async () => {
    setIsRerunning(true);
    try {
      await deploymentsApi.rerunRemediation(deploymentId);
      if (onActionComplete) onActionComplete();
    } catch (err: unknown) {
      alert(`Re-run failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsRerunning(false);
    }
  };

  const handleOpenPr = async () => {
    setIsOpeningPr(true);
    try {
      await deploymentsApi.openPr(deploymentId);
      if (onActionComplete) onActionComplete();
    } catch (err: unknown) {
      alert(`Could not open PR: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsOpeningPr(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Action Gatekeeper Bar */}
      <div
        className={`rounded-lg border p-5 ${
          pipelineState === "AWAITING_APPROVAL"
            ? "border-indigo-500/40 bg-[#121215]"
            : "border-zinc-800 bg-[#121215]"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-md border border-indigo-500/30 bg-indigo-500/10 text-indigo-400">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[15px] font-semibold text-zinc-100">
                  Remediation Agent
                </h2>
                <span className="rounded border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 font-mono text-xs text-indigo-300">
                  Attempt {remediationStatus?.attempt || remediationResult?.attempt || 1} of 3
                </span>
                <span className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 font-mono text-xs text-zinc-400">
                  {changes.summary.total_insertions} insertions, {changes.summary.total_deletions} deletions
                </span>
              </div>
              <p className="mt-0.5 text-xs text-zinc-400">
                Autonomous code patches synthesized to resolve containerization and deployment readiness defects.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRerun}
              disabled={isRerunning || approvedSuccess}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-800 disabled:opacity-50"
            >
              <RotateCcw className={`h-3.5 w-3.5 ${isRerunning ? "animate-spin" : ""}`} />
              <span>Re-run Agent</span>
            </button>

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
              onClick={handleReject}
              disabled={isRejecting || approvedSuccess}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-red-500/30 bg-red-500/10 px-3 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/20 disabled:opacity-50"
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
          </div>
        </div>
      </div>

      {/* Animated 9-Tool Gemini Orbit & 15-Step Execution Tape */}
      <RemediationOrbitStudio compact />

      {/* Main Grid: Git Diff Studio on Top/Right + Agent Audit Stream on Left */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Tool Call Audit Stream */}
        <div className="rounded-lg border border-zinc-800 bg-[#121215] p-4 lg:col-span-4">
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
        <div className="lg:col-span-8">
          <GitDiffStudio
            changes={changes.changes}
            onOpenPr={handleOpenPr}
            prPending={isOpeningPr}
          />
        </div>
      </div>
    </div>
  );
}
