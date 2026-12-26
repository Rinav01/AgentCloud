"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Layers } from "lucide-react";
import RepositoryScannerView from "@/components/scanner/RepositoryScannerView";
import ScanBlockNotices from "@/components/scanner/ScanBlockNotices";
import type { DeploymentRecord } from "@/lib/api/types";

const SCANNING_STATES = ["QUEUED", "REPOSITORIES_UPLOADED", "CLONING", "SCANNING"];

/** One-line summary of the code scan. Block notices always show; the full scan is behind a toggle. */
export function scanSummaryLine(deployment: DeploymentRecord): string {
  const report = deployment.scan_report;
  if (report) {
    const blocking = report.blocking_count ?? 0;
    const warnings = report.warning_count ?? 0;
    return `${blocking} blocking · ${warnings} warning${warnings === 1 ? "" : "s"}`;
  }
  if (SCANNING_STATES.includes(deployment.state)) return "Scanning your code…";
  return "Scan results aren't available for this deployment";
}

export default function ScanSummary({
  projectId,
  deployment,
  onRefresh,
  onOpenApprovalGate,
  missingSecrets,
}: {
  projectId: string;
  deployment: DeploymentRecord;
  onRefresh: () => Promise<void> | void;
  onOpenApprovalGate?: () => void;
  missingSecrets?: string[];
}) {
  const [showScannerDetails, setShowScannerDetails] = useState(false);
  return (
    <div data-testid="scan-summary" className="rounded-xl border border-zinc-800 bg-surface overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-zinc-950/40">
        <div className="flex items-center gap-3">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-300">
            <Layers className="h-4 w-4 text-emerald-400" />
          </span>
          <div>
            <h4 className="text-xs font-semibold text-zinc-100">Code scan</h4>
            <p data-testid="scan-summary-line" className="text-xs font-mono text-zinc-400">
              {scanSummaryLine(deployment)}
            </p>
          </div>
        </div>

        <button
          type="button"
          aria-expanded={showScannerDetails}
          onClick={() => setShowScannerDetails((prev) => !prev)}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-mono text-zinc-300 transition-colors hover:border-zinc-600 hover:text-white"
        >
          <Layers className="h-3.5 w-3.5 text-zinc-400" />
          <span>{showScannerDetails ? "Hide scan details" : "View scan details"}</span>
          {showScannerDetails ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      <div className="space-y-3 px-4 pb-4 empty:hidden">
        <ScanBlockNotices deployment={deployment} scanReport={deployment.scan_report} />
      </div>

      {showScannerDetails && (
        <div className="p-6 border-t border-zinc-800">
          <RepositoryScannerView
            deploymentId={projectId}
            deployment={deployment}
            scanReport={deployment.scan_report}
            onRefresh={onRefresh}
            onOpenApprovalGate={onOpenApprovalGate}
            missingSecrets={missingSecrets}
            hideBlockNotices
            hideStateActions
          />
        </div>
      )}
    </div>
  );
}
