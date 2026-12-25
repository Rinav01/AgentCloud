"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  CheckCircle2,
  ExternalLink,
  Copy,
  Check,
  Globe,
  Activity,
  GitBranch,
  Terminal,
  Settings,
} from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import ProjectWorkspaceHeader from "@/components/deployment/ProjectWorkspaceHeader";
import DeploymentStageCanvas from "@/components/deployment/DeploymentStageCanvas";
import FinalDeploymentView from "@/components/deployment/FinalDeploymentView";
import TechnicalDetailsDrawer from "@/components/ui/TechnicalDetailsDrawer";
import WorkspaceCockpitSkeleton from "@/components/skeletons/WorkspaceCockpitSkeleton";
import { ConfettiBurst } from "@/components/services/DeploymentOrchestrationView";
import { useDeploymentQuery } from "@/lib/hooks/useDeploymentQueries";
import { useDeploymentStream } from "@/lib/hooks/useDeploymentStream";
import { resolveEffectiveDeploymentState } from "@/lib/deployment/deploymentStateModel";
import { projectsApi } from "@/lib/api/projectsApi";
import { useToast } from "@/components/ui/ToastProvider";
import { Project } from "@/lib/api/types";
import { deployedBranchLabel } from "@/lib/deployment/revision";
import { useCelebrateOnce } from "@/lib/deployment/useCelebrateOnce";
import { describeDeploymentState } from "@/lib/deployment/stateCopy";

// States where the new deployment has stopped without replacing the running version.
const NOT_REPLACING_STATES = new Set(["FAILED", "ERROR", "BLOCKED", "CANCELLING", "CANCELLED", "STOPPED"]);

function LiveDeploymentConfirmationContent() {
  const params = useParams<{ id: string }>();
  const id = params?.id || "";
  const { toast } = useToast();

  const [project, setProject] = useState<Project | null>(null);
  const [copied, setCopied] = useState(false);

  const { data: deployment = null, isError: deploymentFailed, refetch } =
    useDeploymentQuery(id);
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

  useEffect(() => {
    if (!id || !deploymentFailed || deployment) return;
    let cancelled = false;
    projectsApi
      .getById(id)
      .then((p) => {
        if (!cancelled) setProject(p);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [id, deploymentFailed, deployment]);

  const loadData = async () => {
    await refetch();
  };

  const appSlug =
    deployment?.slug ||
    deployment?.repository?.name?.toLowerCase().replace(/_/g, "-") ||
    `app-${id.slice(0, 6)}`;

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

  // Only show what the API reported. Unknown values say so instead of
  // pretending (no invented "HTTP 200 OK", port 3000 or container IDs).
  const containerId =
    deployment?.sandbox_id ||
    (deployment?.deployment_handle?.container_id
      ? `ctr-${deployment.deployment_handle.container_id}`
      : null);

  const activePort =
    deployment?.last_test_result?.port ||
    deployment?.deployment_handle?.port ||
    (
      deployment?.scan_report?.raw_analysis?.components as
        | Array<{ port?: number }>
        | undefined
    )?.[0]?.port ||
    null;

  const probeStatus = deployment?.last_test_result?.probe_status || null;
  const probeLatencyMs = deployment?.last_test_result?.probe_latency_ms ?? null;
  const healthLabel = probeStatus
    ? probeLatencyMs != null
      ? `${probeStatus} (${probeLatencyMs}ms)`
      : probeStatus
    : "Health check not reported";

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
          onRefresh={loadData}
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
                className="font-mono text-[11px] text-blue-300 underline underline-offset-4 hover:text-blue-200"
              >
                {newDeployFailed ? "See what went wrong" : newDeployWaiting ? "See what's needed" : "Watch progress"}
              </Link>
            </div>
          )}
          {deployment && (isLiveNow || isPreviousRevisionLive) ? (
            <>
              <div
                data-testid="deployment-confirmation-card"
                className="relative overflow-hidden rounded-2xl border border-emerald-500/40 bg-surface p-5 shadow-2xl sm:p-8"
              >
                <ConfettiBurst active={celebrate} />

                <div className="relative z-10 grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
                  <div className="space-y-3.5 lg:col-span-7">
                    <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-1 font-mono text-xs font-semibold text-emerald-300">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                      <span>
                        {isPreviousRevisionLive
                          ? "PREVIOUS VERSION LIVE"
                          : probeStatus
                            ? "DEPLOYMENT CONFIRMED · HEALTH VERIFIED LIVE"
                            : "DEPLOYMENT LIVE"}
                      </span>
                    </div>

                    <h2 className="font-heading text-2xl font-bold tracking-tight text-zinc-50 sm:text-3xl">
                      {isPreviousRevisionLive
                        ? `${repoFullName}: previous version still live`
                        : `${repoFullName} is live!`}
                    </h2>

                    <p className="max-w-xl text-xs leading-relaxed text-zinc-400 sm:text-sm">
                      {isPreviousRevisionLive
                        ? newDeployFailed
                          ? "The new deployment didn't replace it, so visitors still get the previous version."
                          : "Visitors get the previous version until the new deployment finishes."
                        : probeStatus
                          ? "Your container passed sandbox checks and its live health check is responding."
                          : "Your container is running. No live health check result has been reported yet."}
                    </p>

                    {/* Health and branch describe the new deployment, so hide them for the previous version. */}
                    {!isPreviousRevisionLive && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5 font-mono text-xs">
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300">
                        <Activity className="h-3.5 w-3.5 text-emerald-400" />
                        {healthLabel}
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-canvas px-2.5 py-1 text-zinc-300">
                        <GitBranch className="h-3.5 w-3.5 text-zinc-400" />
                        {deployedBranchLabel(deployment)}
                      </span>
                    </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Link
                        href={`/projects/${id}/settings`}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-800 bg-canvas px-3.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
                      >
                        <Settings className="h-3.5 w-3.5" />
                        <span>Secrets &amp; Settings</span>
                      </Link>
                      <Link
                        href={`/projects/${id}/deploy`}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-800 bg-canvas px-3.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
                      >
                        <Terminal className="h-3.5 w-3.5" />
                        <span>Pipeline &amp; Logs</span>
                      </Link>
                    </div>
                  </div>

                  {/* Animated SVG Live Edge Ingress Schematic */}
                  <div className="lg:col-span-5">
                    <DeploymentStageCanvas
                      scene="live-ingress"
                      state={deployment.state}
                      port={activePort}
                      probeLatencyMs={
                        deployment?.last_test_result?.probe_latency_ms
                      }
                    />
                  </div>
                </div>

                {liveUrl && (
                  <div className="relative z-10 mt-6 rounded-xl border border-emerald-500/30 bg-canvas/95 p-4 sm:p-5">
                    <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-emerald-400/90">
                      {isPreviousRevisionLive ? "Previous Version Address" : "Verified Live Endpoint"}
                    </div>
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                          <Globe className="h-5 w-5" />
                        </span>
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

                        <a
                          href={liveUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-emerald-400 px-5 text-xs font-semibold text-zinc-950 shadow-lg shadow-emerald-500/20 transition-[color,background-color,transform] duration-150 hover:bg-emerald-300 active:scale-[0.97] sm:text-sm"
                        >
                          <span>Open Live Application</span>
                          <ExternalLink className="h-4 w-4" />
                        </a>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <TechnicalDetailsDrawer
                title="Live Runtime & Ingress Telemetry"
                items={[
                  { label: "Deployment ID", value: id },
                  { label: "Runtime Container", value: containerId || "Not reported" },
                  { label: "Internal Port", value: activePort ? `:${activePort}` : "Not reported" },
                  { label: "Health Probe", value: healthLabel },
                ]}
              />

              <FinalDeploymentView
                deploymentId={id}
                deployment={deployment}
                onRefresh={loadData}
                showLiveCard={false}
              />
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
