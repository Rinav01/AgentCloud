"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Layers } from "lucide-react";
import RepositoryScannerView from "@/components/scanner/RepositoryScannerView";
import type { DeploymentRecord } from "@/lib/api/types";

/** For a live app: the code scan result in one line, with the full scan behind a toggle. */
export default function LiveScanSummary({
  projectId,
  deployment,
  onRefresh,
}: {
  projectId: string;
  deployment: DeploymentRecord;
  onRefresh: () => Promise<void> | void;
}) {
  const [showScannerDetails, setShowScannerDetails] = useState(false);
  return (
    <div className="rounded-xl border border-zinc-800 bg-surface overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-zinc-950/40">
        <div className="flex items-center gap-3">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-300">
            <Layers className="h-4 w-4 text-emerald-400" />
          </span>
          <div>
            <h4 className="text-xs font-semibold text-zinc-100">
              Code scan results
            </h4>
            <p className="text-xs font-mono text-zinc-400">
              {deployment.scan_report
                ? `Analysis completed · ${deployment.scan_report.blocking_count ?? 0} blocking · ${
                    deployment.scan_report.warning_count ?? 0
                  } warnings`
                : "Scan results aren't available for this deployment"}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowScannerDetails((prev) => !prev)}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-mono text-zinc-300 transition-colors hover:border-zinc-600 hover:text-white"
        >
          <Layers className="h-3.5 w-3.5 text-zinc-400" />
          <span>
            {showScannerDetails
              ? "Hide scan details"
              : "View scan details"}
          </span>
          {showScannerDetails ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {showScannerDetails && (
        <div className="p-6 border-t border-zinc-800">
          <RepositoryScannerView
            deploymentId={projectId}
            deployment={deployment}
            scanReport={deployment.scan_report}
            onRefresh={onRefresh}
          />
        </div>
      )}
    </div>
  );
}
