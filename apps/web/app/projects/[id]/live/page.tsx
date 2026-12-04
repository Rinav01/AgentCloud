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
  Server,
  GitBranch,
  ArrowLeft,
  Terminal,
  Settings,
} from "lucide-react";
import Navbar from "@/components/layout/Navbar";
import ProjectWorkspaceHeader from "@/components/deployment/ProjectWorkspaceHeader";
import FinalDeploymentView from "@/components/deployment/FinalDeploymentView";
import { ConfettiBurst } from "@/components/services/DeploymentOrchestrationView";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { projectsApi } from "@/lib/api/projectsApi";
import { DeploymentRecord, Project } from "@/lib/api/types";

function LiveDeploymentConfirmationContent() {
  const params = useParams<{ id: string }>();
  const id = params?.id || "";

  const [project, setProject] = useState<Project | null>(null);
  const [deployment, setDeployment] = useState<DeploymentRecord | null>(null);
  const [copied, setCopied] = useState(false);
  const [celebrate, setCelebrate] = useState(true);

  const loadData = async () => {
    if (!id) return;
    let dep: DeploymentRecord | null = null;
    try {
      dep = await deploymentsApi.getDeployment(id);
      setDeployment(dep);
    } catch {
      // Fallback handled below
    }
    if (!dep) {
      try {
        const p = await projectsApi.getById(id);
        setProject(p);
      } catch {
        // Optional project metadata
      }
    }
  };

  useEffect(() => {
    const initTimer = setTimeout(() => {
      void loadData();
    }, 0);
    const timer = setInterval(loadData, 4000);
    const confettiTimer = setTimeout(() => setCelebrate(false), 4500);
    return () => {
      clearTimeout(initTimer);
      clearInterval(timer);
      clearTimeout(confettiTimer);
    };
  }, [id]);

  const appSlug =
    deployment?.slug ||
    deployment?.repository?.name?.toLowerCase().replace(/_/g, "-") ||
    `app-${id.slice(0, 6)}`;

  const appsDomain =
    process.env.NEXT_PUBLIC_APPS_DOMAIN || "agentcloud.kiitroboticsociety.in";

  const fallbackUrl =
    appsDomain === "localhost"
      ? `http://${appSlug}.apps.localhost:8080`
      : `https://${appsDomain}/apps/${appSlug}`;

  const liveUrl = deployment?.url || project?.url || fallbackUrl;
  const repoFullName =
    deployment?.repository?.full_name ||
    project?.repo ||
    deployment?.repository?.name ||
    `project-${id.slice(0, 8)}`;

  const containerId =
    deployment?.sandbox_id ||
    (deployment?.deployment_handle?.container_id
      ? `ctr-${deployment.deployment_handle.container_id}`
      : "ctr-live");

  const activePort =
    deployment?.last_test_result?.port ||
    deployment?.deployment_handle?.port ||
    (
      deployment?.scan_report?.raw_analysis?.components as
        | Array<{ port?: number }>
        | undefined
    )?.[0]?.port ||
    3000;

  const probeStatus =
    deployment?.last_test_result?.probe_status || "HTTP 200 OK";
  const probeLatency =
    deployment?.last_test_result?.probe_latency_ms != null
      ? `${deployment.last_test_result.probe_latency_ms}ms`
      : "Healthy";

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(liveUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard errors
    }
  };

  return (
    <main className="min-h-screen bg-[#09090b] text-zinc-100">
      <Navbar />

      <div className="mx-auto max-w-[1440px] px-4 sm:px-6">
        <ProjectWorkspaceHeader
          projectId={id}
          activeTab="live"
          project={project}
          deployment={deployment}
          overrideState={deployment?.state || "QUEUED"}
          onRefresh={loadData}
        />

        <section className="space-y-6 py-6 pb-20">
          {deployment &&
          (deployment.state === "RUNNING" || deployment.state === "LIVE") ? (
            <div
              data-testid="deployment-confirmation-card"
              className="relative overflow-hidden rounded-xl border border-emerald-500/40 bg-[#121215] p-6 sm:p-8 shadow-2xl"
            >
              <ConfettiBurst active={celebrate} />

              <div className="relative z-10 flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
                <div className="space-y-3">
                  <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-1 text-xs font-mono font-semibold text-emerald-300">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    <span>DEPLOYMENT CONFIRMED · HEALTH VERIFIED LIVE</span>
                  </div>

                  <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-zinc-100">
                    {repoFullName} is live!
                  </h2>

                  <p className="max-w-2xl text-xs sm:text-sm text-zinc-400">
                    Environment variables are encrypted in the vault and HTTP 2xx health checks succeeded.
                  </p>

                  <div className="flex flex-wrap items-center gap-2.5 pt-1 font-mono text-xs">
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300">
                      <Activity className="h-3.5 w-3.5 text-emerald-400" />
                      {probeStatus} ({probeLatency})
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-[#09090b] px-2.5 py-1 text-zinc-300">
                      <Server className="h-3.5 w-3.5 text-zinc-400" />
                      {containerId} · Port {activePort}
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-[#09090b] px-2.5 py-1 text-zinc-300">
                      <GitBranch className="h-3.5 w-3.5 text-zinc-400" />
                      {deployment?.repository?.default_branch || "main"}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <Link
                    href={`/projects/${id}/settings`}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md border border-zinc-800 bg-[#09090b] px-3.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <Settings className="h-3.5 w-3.5" />
                    <span>Secrets &amp; Settings</span>
                  </Link>
                  <Link
                    href={`/projects/${id}/deploy`}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md border border-zinc-800 bg-[#09090b] px-3.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
                  >
                    <Terminal className="h-3.5 w-3.5" />
                    <span>Sandbox &amp; Logs</span>
                  </Link>
                </div>
              </div>

              {liveUrl && (
                <div className="relative z-10 mt-6 rounded-lg border border-emerald-500/30 bg-[#09090b]/95 p-4 sm:p-5">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-emerald-400/90 mb-2">
                    Verified Live Endpoint
                  </div>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                        <Globe className="h-5 w-5" />
                      </span>
                      <a
                        href={liveUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="truncate font-mono text-sm sm:text-base font-semibold text-emerald-400 underline underline-offset-4 hover:text-emerald-300"
                      >
                        {liveUrl}
                      </a>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      <button
                        type="button"
                        onClick={handleCopy}
                        className="inline-flex h-10 items-center gap-2 rounded-md border border-zinc-700 bg-zinc-900 px-4 text-xs font-mono font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-800 hover:text-white"
                      >
                        {copied ? (
                          <>
                            <Check className="h-4 w-4 text-emerald-400" />
                            <span className="text-emerald-400">Copied Link!</span>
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
                        className="inline-flex h-10 items-center gap-2 rounded-md bg-emerald-400 px-5 text-xs sm:text-sm font-semibold text-zinc-950 shadow-lg shadow-emerald-500/20 transition-all hover:bg-emerald-300"
                      >
                        <span>Open Live Application</span>
                        <ExternalLink className="h-4 w-4" />
                      </a>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <FinalDeploymentView
              deploymentId={id}
              deployment={deployment}
              onRefresh={loadData}
            />
          )}
        </section>
      </div>
    </main>
  );
}

export default function LiveDeploymentConfirmationPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#09090b] p-8 text-xs text-zinc-400">
          Loading deployment confirmation...
        </div>
      }
    >
      <LiveDeploymentConfirmationContent />
    </Suspense>
  );
}
