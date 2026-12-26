"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import HelpTip from "@/components/ui/HelpTip";
import { SlideBanner } from "@/lib/motion-engine";
import { describeDeploymentState } from "@/lib/deployment/stateCopy";
import { actionBarOwnsAction, resolvePrimaryAction } from "@/lib/deployment/primaryAction";
import type { DeploymentRecord, DeploymentState } from "@/lib/api/types";

/**
 * Sticky next-action bar, shown when a person needs to act or the run failed.
 * While it shows, it owns the page's primary action (one button per state).
 */
export default function NextActionBar({
  projectId,
  deployment,
  overrideState,
  onOpenGateModal,
  onRetry,
}: {
  projectId: string;
  deployment: DeploymentRecord | null;
  /** The live state from the stream, when newer than the record. */
  overrideState?: DeploymentState;
  onOpenGateModal: () => void;
  onRetry: () => Promise<void> | void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const state = overrideState || deployment?.state;
  const desc = state ? describeDeploymentState(state) : null;
  const action = state ? resolvePrimaryAction(state, deployment?.block_reason) : undefined;
  const showNextActionBar = Boolean(deployment && state && actionBarOwnsAction(state));

  const runAction = async () => {
    if (!action) return;
    switch (action.kind) {
      case "review-gate":
        onOpenGateModal();
        return;
      case "configure-secrets":
        document.getElementById("guided-secrets")?.scrollIntoView({ behavior: "smooth" });
        return;
      case "retry":
        setBusy(true);
        try {
          await onRetry();
        } finally {
          setBusy(false);
        }
        return;
      default:
        router.push(`/projects/${projectId}${action.hrefSuffix || "/fixes"}`);
    }
  };

  return (
    <SlideBanner
      isOpen={showNextActionBar}
      role="region"
      aria-label="Required next action"
      className="sticky top-14 z-30 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-500/35 bg-raised/95 px-4 py-2.5 shadow-lg backdrop-blur-md"
    >
      {deployment && desc && (
        <>
          <div className="flex items-center gap-2.5">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-indigo-400 animate-pulse" />
            <span className="text-xs font-semibold text-zinc-100">{desc.headline}</span>
            <HelpTip
              title="Why is this paused?"
              body={desc.explanation}
              docsHref={state === "AWAITING_SECRETS" ? "/docs#secrets" : "/docs#fix-build"}
              docsLabel="Read troubleshooting guide"
            />
          </div>
          {action && (
            <button
              type="button"
              data-testid="next-action-button"
              disabled={busy}
              onClick={() => void runAction()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-60 cursor-pointer"
            >
              <span>{busy ? "Starting…" : action.label}</span>
            </button>
          )}
        </>
      )}
    </SlideBanner>
  );
}
