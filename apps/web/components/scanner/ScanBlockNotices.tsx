import type { DeploymentRecord, ScanReport } from "@/lib/api/types";

/**
 * Why a deployment is blocked, and blocking issues the AI isn't allowed to fix.
 * Shown wherever scan results are summarised: these must never sit behind a toggle.
 */
export default function ScanBlockNotices({
  deployment,
  scanReport,
}: {
  deployment?: DeploymentRecord | null;
  scanReport?: ScanReport | null;
}) {
  const blockReason =
    deployment?.state === "BLOCKED" ? deployment.block_reason || "unknown" : null;
  // The pipeline currently still deploys (warn-first), so say so plainly.
  const unresolvedBlockers = (scanReport?.issues || []).filter(
    (issue) => issue.deployment_blocking && !issue.remediable_by_agent
  );

  return (
    <>
      {blockReason && blockReason !== "awaiting_signoff" && (
        <div
          data-testid="scanner-block-reason"
          className="rounded-md border border-rose-500/30 bg-rose-950/20 px-3 py-2.5 text-xs text-rose-100"
        >
          <p className="font-semibold text-rose-200">
            {blockReason === "security_finding"
              ? "Blocked by a security finding the AI couldn't fix"
              : blockReason === "tests_failed"
                ? "Blocked because tests failed on the final build"
                : blockReason === "missing_digest"
                  ? "Blocked because there's no sealed build yet"
                  : "This deployment is blocked"}
          </p>
          {deployment?.error && <p className="mt-1 text-rose-100/90">{deployment.error}</p>}
          <p className="mt-1 text-rose-100/80">
            This can&apos;t be approved. Fix the cause in your repository, then re-run the pipeline.
          </p>
        </div>
      )}

      {unresolvedBlockers.length > 0 && !blockReason && (
        <div
          data-testid="scanner-unresolved-blockers"
          className="rounded-md border border-amber-500/30 bg-amber-950/20 px-3 py-2.5 text-xs text-amber-100"
        >
          <p className="font-semibold text-amber-200">
            {unresolvedBlockers.length} blocking issue{unresolvedBlockers.length === 1 ? "" : "s"} can&apos;t be fixed automatically
          </p>
          <ul className="mt-1 list-disc pl-4 text-amber-100/90">
            {unresolvedBlockers.slice(0, 3).map((issue) => (
              <li key={issue.id}>{issue.message}</li>
            ))}
          </ul>
          <p className="mt-1 text-amber-100/80">
            AgentCloud still deploys for now. Review these before you share the live link.
          </p>
        </div>
      )}
    </>
  );
}
