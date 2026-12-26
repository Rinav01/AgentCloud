"use client";

import { useRouter } from "next/navigation";
import HelpTip from "@/components/ui/HelpTip";
import { SlideBanner } from "@/lib/motion-engine";
import { describeDeploymentState } from "@/lib/deployment/stateCopy";
import type { DeploymentRecord } from "@/lib/api/types";

/** Sticky next-action bar, shown when a person needs to act or the run failed. */
export default function NextActionBar({
  projectId,
  deployment,
  onOpenGateModal,
}: {
  projectId: string;
  deployment: DeploymentRecord | null;
  onOpenGateModal: () => void;
}) {
  const router = useRouter();
  const desc = deployment ? describeDeploymentState(deployment.state) : null;
  const showNextActionBar = Boolean(
    deployment &&
      desc &&
      (desc.isActionRequired || deployment.state === "FAILED" || deployment.state === "BLOCKED")
  );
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
              docsHref={deployment.state === "AWAITING_SECRETS" ? "/docs#secrets" : "/docs#fix-build"}
              docsLabel="Read troubleshooting guide"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              if (deployment.state === "AWAITING_APPROVAL") onOpenGateModal();
              else if (deployment.state === "AWAITING_SECRETS") {
                document.getElementById("guided-secrets")?.scrollIntoView({ behavior: "smooth" });
              } else {
                router.push(`/projects/${projectId}/fixes`);
              }
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 text-xs font-semibold text-white hover:bg-indigo-400 cursor-pointer"
          >
            <span>{desc.primaryAction?.label || "Take Action"}</span>
          </button>
        </>
      )}
    </SlideBanner>
  );
}
