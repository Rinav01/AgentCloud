"use client";

import { Suspense, useEffect, useState, useRef } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Plus,
  Activity,
  Layers,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import Navbar from "@/components/layout/Navbar";
import ProjectWorkspaceHeader from "@/components/deployment/ProjectWorkspaceHeader";
import RepositoryScannerView from "@/components/scanner/RepositoryScannerView";
import SandboxTesterView from "@/components/sandbox/SandboxTesterView";
import FinalDeploymentView from "@/components/deployment/FinalDeploymentView";
import WorkspaceCockpitSkeleton from "@/components/skeletons/WorkspaceCockpitSkeleton";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { projectsApi } from "@/lib/api/projectsApi";
import { DeploymentRecord, Project } from "@/lib/api/types";

function ProjectDetailContent() {
  const params = useParams<{ id: string }>();
  const id = params?.id || "";

  const [project, setProject] = useState<Project | null>(null);
  const [deployment, setDeployment] = useState<DeploymentRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [showScannerDetails, setShowScannerDetails] = useState(false);
  const isTerminalRef = useRef(false);

  const loadData = async () => {
    if (!id || notFound) return;
    try {
      let liveDeployment: DeploymentRecord | null = null;
      let deploymentFound = false;

      try {
        liveDeployment = await deploymentsApi.getDeployment(id);
        if (liveDeployment && liveDeployment.id) {
          deploymentFound = true;
          setDeployment(liveDeployment);
          setProject({
            id: liveDeployment.id,
            name:
              liveDeployment.repository?.name ||
              liveDeployment.repository?.full_name?.split("/")[1] ||
              liveDeployment.slug ||
              `Project ${liveDeployment.id.slice(0, 8)}`,
            description: `Cloud-native deployment for ${
              liveDeployment.repository?.full_name || liveDeployment.slug || liveDeployment.id
            }`,
            status: (liveDeployment.state === "RUNNING" || liveDeployment.state === "LIVE"
              ? "Deployed"
              : liveDeployment.state === "FAILED" || liveDeployment.state === "BLOCKED"
              ? "Failed"
              : "Processing") as Project["status"],
            updated: "Just now",
            repo: liveDeployment.repository?.full_name
              ? `github.com/${liveDeployment.repository.full_name}`
              : "",
            url: liveDeployment.url,
          });

          // Check if deployment reached a terminal state
          const terminalStates = ["LIVE", "RUNNING", "FAILED", "CANCELLED", "STOPPED"];
          isTerminalRef.current = terminalStates.includes(liveDeployment.state);
        }
      } catch {
        // If 404, it doesn't exist in deployment store
      }

      if (!deploymentFound) {
        // Try DB project only if an authenticated token is present
        const hasToken =
          typeof window !== "undefined" &&
          (Boolean(localStorage.getItem("agentcloud_session_token")) ||
            document.cookie.includes("agentcloud_session_token"));

        if (hasToken) {
          try {
            const p = await projectsApi.getById(id);
            if (p && p.name) {
              setProject(p);
              setDeployment({
                id,
                repository: { full_name: p.repo || p.name },
                state: p.status === "Deployed" ? "RUNNING" : "QUEUED",
                version: 1,
                slug: p.name.toLowerCase().replace(/[^a-z0-9]/g, "-"),
                url: "",
              });
              deploymentFound = true;
            }
          } catch {
            // Not found in DB either
          }
        }
      }

      if (!deploymentFound) {
        setNotFound(true);
        isTerminalRef.current = true;
      }
    } catch (err) {
      console.error("Error loading project:", err);
      setNotFound(true);
      isTerminalRef.current = true;
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [id]);

  useEffect(() => {
    if (notFound || isTerminalRef.current) return;

    const inFlightStates = [
      "QUEUED",
      "REPOSITORIES_UPLOADED",
      "CLONING",
      "SCANNING",
      "SCAN_COMPLETED",
      "CONFIGURATION_READY",
      "SANDBOX_PROVISIONING",
      "CONFIG_READY",
      "BUILDING",
      "TESTING",
      "REMEDIATION_REQUIRED",
      "REMEDIATING",
      "RE_TESTING",
      "AWAITING_APPROVAL",
      "AWAITING_SECRETS",
      "PASSED",
      "DEPLOYING",
    ];
    const interval = setInterval(() => {
      if (deployment && inFlightStates.includes(deployment.state) && !isTerminalRef.current) {
        loadData();
      }
    }, 2500);

    return () => clearInterval(interval);
  }, [id, deployment?.state, notFound]);

  return (
    <main className="min-h-screen bg-[#09090b] text-zinc-100">
      <Navbar />

      <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
        {loading ? (
          <WorkspaceCockpitSkeleton />
        ) : notFound ? (
          <div className="my-12 flex min-h-[460px] flex-col items-center justify-center rounded-2xl border border-zinc-800 bg-[#121215] p-10 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-zinc-700 bg-zinc-900 text-indigo-400">
              <AlertTriangle className="h-7 w-7 text-indigo-400" />
            </div>
            <h2 className="mt-5 font-heading text-2xl font-bold text-white">Project Not Found</h2>
            <p className="mt-2 max-w-md text-xs sm:text-sm text-zinc-400 leading-relaxed">
              The project or deployment <code className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-zinc-200">{id}</code> was not found in your workspace or the development server restarted.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/projects"
                className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800 px-5 py-2.5 text-xs font-semibold text-white transition-all hover:bg-zinc-700"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Back to Projects</span>
              </Link>
              <Link
                href="/projects/new"
                className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-xs font-semibold text-black transition-all hover:bg-zinc-200 active:scale-[0.99]"
              >
                <Plus className="h-4 w-4" />
                <span>Create New Project</span>
              </Link>
            </div>
          </div>
        ) : (
          <>
            <ProjectWorkspaceHeader
              projectId={id}
              activeTab="overview"
              project={project}
              deployment={deployment}
              onRefresh={loadData}
            />

            <section className="space-y-6 py-6 pb-20">
              {/* If project is successfully deployed (RUNNING / LIVE): Display Observability & Metrics first */}
              {deployment?.state === "RUNNING" || deployment?.state === "LIVE" ? (
                <>
                  {/* Collapsible Repository Scan & AST Verification Banner */}
                  <div className="rounded-xl border border-zinc-800 bg-[#121215] overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-zinc-950/40">
                      <div className="flex items-center gap-3">
                        <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-300">
                          <Layers className="h-4 w-4 text-emerald-400" />
                        </span>
                        <div>
                          <h4 className="text-xs font-semibold text-zinc-100">
                            Repository AST Scan &amp; Dependency Verification
                          </h4>
                          <p className="text-[11px] font-mono text-zinc-400">
                            Analysis completed · 0 blocking issues · Ready to inspect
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
                            ? "Hide Scanner Details"
                            : "View AST Scan & Build Manifest"}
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
                          deploymentId={id}
                          deployment={deployment}
                          scanReport={deployment?.scan_report}
                          onRefresh={loadData}
                        />
                      </div>
                    )}
                  </div>

                  {/* Primary Project Observability: Live Metrics, Vitals, cgroups & Processes */}
                  <SandboxTesterView
                    deploymentId={id}
                    sandboxId={
                      deployment?.sandbox_id ||
                      (deployment?.deployment_handle?.container_id
                        ? `ctr-${deployment.deployment_handle.container_id}`
                        : undefined)
                    }
                    detectedPort={
                      deployment?.last_test_result?.port ||
                      deployment?.deployment_handle?.port ||
                      (
                        deployment?.scan_report?.raw_analysis?.components as
                          | Array<{ port?: number }>
                          | undefined
                      )?.[0]?.port ||
                      3000
                    }
                    pipelineState={deployment?.state}
                    testResult={deployment?.last_test_result}
                    onRerunTests={loadData}
                  />

                  {/* Production Endpoint & Real-Time Container Stream */}
                  <FinalDeploymentView
                    deploymentId={id}
                    deployment={deployment}
                    onRefresh={loadData}
                  />
                </>
              ) : (
                /* Project is not yet deployed: Display Setup / Repository Scanner view */
                <RepositoryScannerView
                  deploymentId={id}
                  deployment={deployment}
                  scanReport={deployment?.scan_report}
                  onRefresh={loadData}
                />
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}

export default function ProjectDetailPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#09090b] p-8 text-xs text-zinc-400">
          Loading workspace...
        </div>
      }
    >
      <ProjectDetailContent />
    </Suspense>
  );
}
