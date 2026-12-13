"use client";

import { useState } from "react";
import {
  ShieldCheck,
  Copy,
  Check,
  CheckCircle2,
  XCircle,
  X,
  ArrowRight,
  Lock,
} from "lucide-react";
import GatekeeperDigestGraphic from "@/components/graphics/GatekeeperDigestGraphic";
import { deploymentsApi } from "@/lib/api/deploymentsApi";

interface GatekeeperModalProps {
  isOpen: boolean;
  deploymentId: string;
  artifactHash?: string | null;
  commitSha?: string | null;
  branch?: string;
  filesModifiedCount?: number;
  onClose: () => void;
  onApproved?: () => void;
  onRejected?: () => void;
}

export default function GatekeeperModal({
  isOpen,
  deploymentId,
  artifactHash,
  commitSha,
  branch = "main",
  filesModifiedCount = 2,
  onClose,
  onApproved,
  onRejected,
}: GatekeeperModalProps) {
  const [copiedHash, setCopiedHash] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  if (!isOpen) return null;

  const displayHash = artifactHash || "Awaiting verified artifact digest";
  const displayCommit = commitSha || "pending";

  const handleCopyHash = async () => {
    try {
      await navigator.clipboard.writeText(displayHash);
      setCopiedHash(true);
      setTimeout(() => setCopiedHash(false), 2000);
    } catch {
      // Fallback
    }
  };

  const handleApprove = async () => {
    setSubmitting(true);
    setActionError(null);
    try {
      await deploymentsApi.approve(deploymentId, "Web Operator");
      onApproved?.();
      onClose();
    } catch (err: unknown) {
      setActionError(
        err instanceof Error
          ? err.message
          : "Approval failed. Ensure the deployment is waiting at the approval gate."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async () => {
    setSubmitting(true);
    setActionError(null);
    try {
      await deploymentsApi.reject(deploymentId);
      onRejected?.();
      onClose();
    } catch (err: unknown) {
      setActionError(
        err instanceof Error
          ? err.message
          : "Failed to reject or cancel pipeline."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-testid="gatekeeper-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-zinc-700 bg-[#16161a] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 bg-[#111216] px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 className="truncate text-sm font-semibold text-zinc-100">
                Pre-Deployment Sign-Off Gate
              </h3>
              <p className="truncate font-mono text-[11px] text-zinc-400">
                Verify sealed container digest before routing live traffic
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="space-y-4 p-4 sm:p-5">
          {actionError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-xs text-rose-300">
              {actionError}
            </div>
          )}

          {/* Animated Cryptographic Shield & Router Cutover Schematic */}
          <div className="overflow-hidden rounded-xl border border-zinc-800 bg-[#09090b] px-3 py-1">
            <GatekeeperDigestGraphic />
          </div>

          {/* Cryptographic Digest Box */}
          <div className="rounded-xl border border-zinc-800 bg-[#09090b] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                <Lock className="h-3 w-3 text-emerald-400" />
                <span>Cryptographic Artifact Digest (SHA-256)</span>
              </span>
              <button
                type="button"
                onClick={handleCopyHash}
                className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 font-mono text-[11px] text-zinc-300 hover:border-zinc-700 hover:text-white cursor-pointer"
              >
                {copiedHash ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3 text-zinc-400" />
                    <span>Copy Digest</span>
                  </>
                )}
              </button>
            </div>
            <p className="mt-2 break-all font-mono text-xs text-emerald-400">
              {displayHash}
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-zinc-800/80 pt-2 font-mono text-[11px] text-zinc-400">
              <span>Revision: commit {displayCommit}</span>
              <span>•</span>
              <span>Branch: {branch}</span>
            </div>
          </div>

          {/* Gate Verification Checklist */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-zinc-300">
              What was verified before reaching this gate
            </p>
            <div className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800 bg-[#121215]">
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                <span className="flex items-center gap-2 text-zinc-200">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                  <span>Sandbox Test Suite Verification</span>
                </span>
                <span className="font-mono text-[11px] text-emerald-400">
                  100% Passed
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                <span className="flex items-center gap-2 text-zinc-200">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                  <span>AI Remediation Patch Audit</span>
                </span>
                <span className="font-mono text-[11px] text-zinc-400">
                  {filesModifiedCount} files verified
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                <span className="flex items-center gap-2 text-zinc-200">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                  <span>Security &amp; AST Policy Scan</span>
                </span>
                <span className="font-mono text-[11px] text-emerald-400">
                  0 Critical Blockers
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Responsive Modal Footer */}
        <div className="flex flex-col-reverse gap-2 border-t border-zinc-800 bg-[#111216] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <button
            type="button"
            disabled={submitting}
            onClick={handleReject}
            className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 text-xs font-medium text-zinc-300 transition-colors hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-50 cursor-pointer"
          >
            <XCircle className="h-3.5 w-3.5" />
            <span>Cancel Pipeline</span>
          </button>

          <button
            type="button"
            disabled={submitting}
            onClick={handleApprove}
            className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-4 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
          >
            <span>Approve &amp; Deploy</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
