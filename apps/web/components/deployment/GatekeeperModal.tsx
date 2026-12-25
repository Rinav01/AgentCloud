"use client";

import { useEffect, useId, useState } from "react";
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
import Link from "next/link";
import GatekeeperDigestGraphic from "@/components/graphics/GatekeeperDigestGraphic";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import type { RemediationChangesResponse } from "@/lib/api/types";
import { ModalSurface } from "@/lib/motion-engine";
import { useToast } from "@/components/ui/ToastProvider";

interface GatekeeperModalProps {
  isOpen: boolean;
  deploymentId: string;
  artifactHash?: string | null;
  commitSha?: string | null;
  branch?: string;
  /** Number of files the AI repairs changed, if known. */
  filesModifiedCount?: number;
  /** Result of the final sandbox tests, if reported. */
  testsPassed?: boolean | null;
  /** Blocking issues in the scan, if reported. */
  blockingCount?: number | null;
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
  filesModifiedCount,
  testsPassed,
  blockingCount,
  onClose,
  onApproved,
  onRejected,
}: GatekeeperModalProps) {
  const { toast } = useToast();
  const [copiedHash, setCopiedHash] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Two kinds of approval:
  //  - release: a sealed build exists; the approval is bound to its digest.
  //  - repairs: the main pipeline asks for approval right after AI repairs,
  //    before any build exists; the approval is bound to the repairs'
  //    fingerprint, and the dialog shows those repairs instead of a digest.
  // Either way the server refuses the approval if what it holds has changed.
  const hasHash = Boolean(artifactHash);
  const kind: "release" | "repairs" = hasHash ? "release" : "repairs";
  const [repairs, setRepairs] = useState<RemediationChangesResponse | null>(null);
  const [repairsLoading, setRepairsLoading] = useState(false);

  useEffect(() => {
    if (!isOpen || hasHash) return;
    let cancelled = false;
    const start = setTimeout(() => {
      setRepairsLoading(true);
      deploymentsApi
        .getRemediationChanges(deploymentId)
        .then((res) => {
          if (!cancelled) setRepairs(res);
        })
        .catch(() => {
          if (!cancelled) setRepairs(null);
        })
        .finally(() => {
          if (!cancelled) setRepairsLoading(false);
        });
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(start);
    };
  }, [isOpen, hasHash, deploymentId]);
  const displayHash = artifactHash || "Awaiting verified artifact digest";
  const titleId = useId();

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, submitting, onClose]);
  const displayCommit = commitSha || "pending";

  const handleCopyHash = async () => {
    if (!artifactHash) return;
    try {
      await navigator.clipboard.writeText(artifactHash);
      setCopiedHash(true);
      setTimeout(() => setCopiedHash(false), 2000);
    } catch {
      toast({ tone: "error", title: "Couldn't copy the digest", description: "Your browser blocked clipboard access. Select the text and copy it manually." });
    }
  };

  const handleApprove = async () => {
    setSubmitting(true);
    setActionError(null);
    try {
      await deploymentsApi.approve(deploymentId, "Web Operator", {
        artifactHash,
        repairsFingerprint: repairs?.fingerprint,
      });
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
    <ModalSurface
      isOpen={isOpen}
      onBackdropClick={onClose}
      role="dialog"
      aria-modal="true"
      trapFocus
      aria-labelledby={titleId}
      data-testid="gatekeeper-modal"
      backdropClassName="fixed inset-0 z-50 flex justify-center bg-black/85 p-4 overflow-y-auto"
      panelClassName="w-full max-w-xl overflow-hidden rounded-2xl border border-zinc-700 bg-raised shadow-2xl"
    >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 bg-surface px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 id={titleId} className="truncate text-sm font-semibold text-zinc-100">
                {kind === "release" ? "Pre-Deployment Sign-Off Gate" : "Approve AI Repairs"}
              </h3>
              <p className="truncate text-xs text-zinc-400">
                {kind === "release"
                  ? "Verify sealed container digest before routing live traffic"
                  : "Review the code changes the AI made before the build continues"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-300 cursor-pointer"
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

          {kind === "repairs" && (
            <div data-testid="gatekeeper-repairs" className="rounded-xl border border-zinc-800 bg-canvas p-3.5 text-xs">
              {repairsLoading ? (
                <p className="text-zinc-400">Loading the repairs to review…</p>
              ) : repairs && repairs.changes.length > 0 ? (
                <>
                  <p className="font-medium text-zinc-200">
                    {repairs.changes.length} file{repairs.changes.length === 1 ? "" : "s"} changed
                    <span className="ml-2 font-mono text-emerald-400">+{repairs.summary.total_insertions}</span>
                    <span className="ml-1 font-mono text-rose-400">−{repairs.summary.total_deletions}</span>
                  </p>
                  <ul className="mt-2 space-y-1 font-mono text-zinc-300">
                    {repairs.changes.slice(0, 6).map((c) => (
                      <li key={c.file_path} className="truncate">
                        {c.change_type === "added" ? "+ " : c.change_type === "deleted" ? "− " : "~ "}
                        {c.file_path}
                      </li>
                    ))}
                    {repairs.changes.length > 6 && (
                      <li className="text-zinc-400">…and {repairs.changes.length - 6} more</li>
                    )}
                  </ul>
                </>
              ) : (
                <p className="text-zinc-400">
                  {repairs ? "The AI made no code changes." : "Couldn't load the repairs."}
                </p>
              )}
              <Link
                href={`/projects/${deploymentId}/fixes`}
                onClick={onClose}
                className="mt-3 inline-block text-xs font-medium text-indigo-300 underline hover:text-indigo-200"
              >
                Review the full changes
              </Link>
            </div>
          )}

          {kind === "release" && (
          <>
          {/* Animated Cryptographic Shield & Router Cutover Schematic */}
          <div className="overflow-hidden rounded-xl border border-zinc-800 bg-canvas px-3 py-1">
            <GatekeeperDigestGraphic />
          </div>

          {/* Cryptographic Digest Box */}
          <div className="rounded-xl border border-zinc-800 bg-canvas p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-zinc-400">
                <Lock className="h-3 w-3 text-emerald-400" />
                <span>Cryptographic Artifact Digest (SHA-256)</span>
              </span>
              <button
                type="button"
                onClick={handleCopyHash}
                disabled={!hasHash}
                className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 font-mono text-xs text-zinc-300 hover:border-zinc-700 hover:text-white disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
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
            <p
              className={`mt-2 break-all font-mono text-xs ${hasHash ? "text-emerald-400" : "text-zinc-400"}`}
            >
              {displayHash}
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-zinc-800/80 pt-2 font-mono text-xs text-zinc-400">
              <span>Revision: commit {displayCommit}</span>
              <span>•</span>
              <span>Branch: {branch}</span>
            </div>
          </div>

          {/* Gate Verification Checklist: only reported facts, "Not reported" otherwise */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-zinc-300">
              What was checked before reaching this gate
            </p>
            <div className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800 bg-surface">
              {[
                {
                  label: "Sandbox tests",
                  value:
                    testsPassed == null ? "Not reported" : testsPassed ? "Passed" : "Failed",
                  ok: testsPassed === true,
                  bad: testsPassed === false,
                },
                {
                  label: "AI repairs",
                  value:
                    filesModifiedCount == null
                      ? "Not reported"
                      : filesModifiedCount === 0
                        ? "No files changed"
                        : `${filesModifiedCount} file${filesModifiedCount === 1 ? "" : "s"} changed`,
                  ok: filesModifiedCount != null,
                  bad: false,
                },
                {
                  label: "Blocking scan issues",
                  value: blockingCount == null ? "Not reported" : String(blockingCount),
                  ok: blockingCount === 0,
                  bad: blockingCount != null && blockingCount > 0,
                },
              ].map((row) => (
                <div
                  key={row.label}
                  data-testid="gate-check-row"
                  className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                >
                  <span className="flex items-center gap-2 text-zinc-200">
                    {row.bad ? (
                      <XCircle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden />
                    ) : (
                      <CheckCircle2
                        className={`h-4 w-4 shrink-0 ${row.ok ? "text-emerald-500" : "text-zinc-600"}`}
                        aria-hidden
                      />
                    )}
                    <span>{row.label}</span>
                  </span>
                  <span
                    className={`font-mono text-xs ${
                      row.bad ? "text-rose-300" : row.ok ? "text-emerald-400" : "text-zinc-400"
                    }`}
                  >
                    {row.value}
                  </span>
                </div>
              ))}
            </div>
          </div>
          </>
          )}
        </div>

        {/* Responsive Modal Footer */}
        <div className="flex flex-col-reverse gap-2 border-t border-zinc-800 bg-surface px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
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
            disabled={submitting || repairsLoading}
            onClick={handleApprove}
            className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-4 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
          >
            <span>{kind === "release" ? "Approve & Deploy" : "Approve Repairs & Continue"}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
    </ModalSurface>
  );
}
