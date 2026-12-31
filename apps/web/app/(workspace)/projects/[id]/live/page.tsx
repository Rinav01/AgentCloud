"use client";

import { Suspense, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  Copy,
  Check,
} from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import ProjectWorkspaceHeader from "@/components/deployment/ProjectWorkspaceHeader";
import SleepingNotice from "@/components/deployment/overview/SleepingNotice";
import FinalDeploymentView from "@/components/deployment/FinalDeploymentView";
import WorkspaceCockpitSkeleton from "@/components/skeletons/WorkspaceCockpitSkeleton";
import { ConfettiBurst } from "@/components/services/DeploymentOrchestrationView";
import { useProjectRecord } from "@/lib/hooks/useDeploymentQueries";
import { useDeploymentStream } from "@/lib/hooks/useDeploymentStream";
import { resolveEffectiveDeploymentState } from "@/lib/deployment/deploymentStateModel";
import { useToast } from "@/components/ui/ToastProvider";
import { useCelebrateOnce } from "@/lib/deployment/useCelebrateOnce";
import { describeDeploymentState } from "@/lib/deployment/stateCopy";

// States where the new deployment has stopped without replacing the running version.
const NOT_REPLACING_STATES = new Set(["FAILED", "ERROR", "BLOCKED", "CANCELLING", "CANCELLED", "STOPPED"]);

function LiveDeploymentConfirmationContent() {
  const params = useParams<{ id: string }>();
  const id = params?.id || "";
  const { toast } = useToast();

  const [copied, setCopied] = useState(false);

  const record = useProjectRecord(id);
  const { deployment } = record;
  // Only a plain project row (no deployment) fills in what the deployment would have.
  const project = record.kind === "project" ? record.project : null;
  const stream = useDeploymentStream(id || null, deployment?.state || "QUEUED");
  const effectiveState = resolveEffectiveDeploymentState({
    queryState: deployment?.state,
    streamState: stream.state,
    streamConnected: stream.connectionStatus === "connected",
  });
  const isLiveNow = effectiveState === "RUNNING" || effectiveState === "LIVE";
  const isPreviousRevisionLive =
    !isLiveNow && Boolean(deployment?.live_container_running);
  const newState = describeDeploymentState(effectiveState);
  // The new deployment stopped without replacing the running version.
  const newDeployFailed =
    isPreviousRevisionLive && NOT_REPLACING_STATES.has(String(effectiveState).toUpperCase());
  const newDeployWaiting = isPreviousRevisionLive && !newDeployFailed && newState.isActionRequired;
  // Celebrate the first time this deployment itself is seen live, never for an old version.
  const celebrate = useCelebrateOnce(id, Boolean(deployment) && isLiveNow);

  const loadData = record.refetch;

  // The URL always comes from the API (built server-side by shared/public_url.py); never reconstructed here.
  // When only the previous version runs, `url` is blank and `live_url` points at it.
  const liveUrl = isPreviousRevisionLive
    ? deployment?.live_url || ""
    : deployment?.url || project?.url || "";
  const repoFullName =
    deployment?.repository?.full_name ||
    project?.repo ||
    deployment?.repository?.name ||
    `project-${id.slice(0, 8)}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(liveUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ tone: "error", title: "Couldn't copy the link", description: "Select the address and copy it manually." });
    }
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-[1440px] px-4 sm:px-6">
        <ProjectWorkspaceHeader
          projectId={id}
          activeTab="live"
          project={project}
          deployment={deployment}
          overrideState={effectiveState}
        />

        <section className="space-y-5 py-5 pb-20">
          {isPreviousRevisionLive && (
            <div
              data-testid="prev-revision-banner"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-500/35 bg-blue-500/10 px-4 py-3 text-xs text-blue-100"
            >
              <span role="status">
                {newDeployFailed ? (
                  <>
                    Your latest deployment didn&apos;t go live ({newState.badgeLabel.toLowerCase()}). Your previous
                    version is still running at the address below, unchanged.
                  </>
                ) : newDeployWaiting ? (
                  <>
                    Your latest deployment is waiting for you: {newState.headline.toLowerCase()}. Your previous
                    version keeps running at the address below until the new one is ready.
                  </>
                ) : (
                  <>
                    A new version is being deployed ({newState.badgeLabel.toLowerCase()}). Your previous version
                    keeps running at the address below until the new one is ready.
                  </>
                )}
              </span>
              <Link
                href={newDeployFailed || newDeployWaiting ? `/projects/${id}` : `/projects/${id}/deploy`}
                className="font-mono text-xs text-blue-300 underline underline-offset-4 hover:text-blue-200"
              >
                {newDeployFailed ? "See what went wrong" : newDeployWaiting ? "See what's needed" : "Watch progress"}
              </Link>
            </div>
          )}
          {deployment && (isLiveNow || isPreviousRevisionLive) ? (
            <>
              <div
                data-testid="deployment-confirmation-card"
                className="relative overflow-hidden rounded-2xl border border-emerald-500/40 bg-surface p-5 sm:p-8"
              >
                <ConfettiBurst active={celebrate} />

                <div className="relative z-10 space-y-2">
                  <h2 className="font-heading text-xl font-bold tracking-tight text-zinc-50 sm:text-2xl">
                    {isPreviousRevisionLive
                      ? `${repoFullName}: previous version still live`
                      : `${repoFullName} is live!`}
                  </h2>
                  {isPreviousRevisionLive && (
                    <p className="max-w-xl text-xs leading-relaxed text-zinc-400 sm:text-sm">
                      {newDeployFailed
                        ? "The new deployment didn't replace it, so visitors still get the previous version."
                        : "Visitors get the previous version until the new deployment finishes."}
                    </p>
                  )}
                </div>

                {liveUrl && (
                  <div className="relative z-10 mt-4">
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                      <div className="flex min-w-0 items-center gap-3">
                        <a
                          href={liveUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="break-all font-mono text-sm font-semibold text-emerald-400 underline underline-offset-4 hover:text-emerald-300 sm:text-base"
                        >
                          {liveUrl}
                        </a>
                      </div>

                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center shrink-0">
                        <button
                          type="button"
                          onClick={handleCopy}
                          className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-4 font-mono text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-800 hover:text-white cursor-pointer"
                        >
                          {copied ? (
                            <>
                              <Check className="h-4 w-4 text-emerald-400" />
                              <span className="text-emerald-400">
                                Copied Link!
                              </span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-4 w-4" />
                              <span>Copy Live Link</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <SleepingNotice deploymentId={id} />
              {/* Health, CPU and memory; Stop and Redeploy are under More. */}
              <FinalDeploymentView
                deploymentId={id}
                deployment={deployment}
                onRefresh={loadData}
                showLiveCard={false}
                variant="runtime"
              />
              <p data-testid="live-logs-link" className="text-xs">
                <Link
                  href={`/projects/${id}/deploy`}
                  className="text-zinc-200 underline underline-offset-4 hover:text-white"
                >
                  View logs
                </Link>
              </p>
            </>
          ) : (
            <FinalDeploymentView
              deploymentId={id}
              deployment={deployment}
              onRefresh={loadData}
            />
          )}
        </section>
      </div>
    </AppShell>
  );
}

export default function LiveDeploymentConfirmationPage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
            <WorkspaceCockpitSkeleton />
          </div>
        </AppShell>
      }
    >
      <LiveDeploymentConfirmationContent />
    </Suspense>
  );
}
