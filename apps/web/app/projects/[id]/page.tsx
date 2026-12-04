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
  KeyRound,
  Rocket,
  Clock,
  ShieldCheck,
} from "lucide-react";
import Navbar from "@/components/layout/Navbar";
import ProjectWorkspaceHeader from "@/components/deployment/ProjectWorkspaceHeader";
import RepositoryScannerView from "@/components/scanner/RepositoryScannerView";
import RemediationAgentView from "@/components/remediation/RemediationAgentView";
import SandboxTesterView from "@/components/sandbox/SandboxTesterView";
import AnsiTerminal from "@/components/sandbox/AnsiTerminal";
import FinalDeploymentView from "@/components/deployment/FinalDeploymentView";
import WorkspaceCockpitSkeleton from "@/components/skeletons/WorkspaceCockpitSkeleton";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { projectsApi } from "@/lib/api/projectsApi";
import { useDeploymentStream } from "@/lib/hooks/useDeploymentStream";
import {
  DeploymentRecord,
  Project,
  RemediationJobResult,
  SecretItemMeta,
} from "@/lib/api/types";

function ProjectDetailContent() {
  const params = useParams<{ id: string }>();
  const id = params?.id || "";

  const [project, setProject] = useState<Project | null>(null);
  const [deployment, setDeployment] = useState<DeploymentRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [showScannerDetails, setShowScannerDetails] = useState(false);
  const [missingSecretDetails, setMissingSecretDetails] = useState<
    Array<{ key: string; description: string; where_to_get: string }>
  >([]);
  const [savedSecretItems, setSavedSecretItems] = useState<SecretItemMeta[]>([]);
  const [secretInputs, setSecretInputs] = useState<Record<string, string>>({});
  const [submittingSecrets, setSubmittingSecrets] = useState(false);
  const [secretsNotice, setSecretsNotice] = useState<string | null>(null);
  const [secretsError, setSecretsError] = useState<string | null>(null);
  const [remediationResult, setRemediationResult] = useState<RemediationJobResult | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const isTerminalRef = useRef(false);

  const terminalStates = ["LIVE", "RUNNING", "FAILED", "CANCELLED", "STOPPED", "ERROR"];
  const {
    rawLogs: streamLogs,
    state: streamState,
    sessionClosed,
  } = useDeploymentStream(deployment && !notFound ? id : null, deployment?.state || "QUEUED");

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
    const initTimer = setTimeout(() => {
      void loadData();
    }, 0);
    return () => clearTimeout(initTimer);
  }, [id]);

  // Immediately refresh when SSE stream reports a new stage
  useEffect(() => {
    if (streamState && deployment && streamState !== deployment.state) {
      const t = setTimeout(() => {
        void loadData();
      }, 0);
      return () => clearTimeout(t);
    }
  }, [streamState]);

  // Live elapsed timer during active deployment states
  useEffect(() => {
    if (!deployment || terminalStates.includes(deployment.state)) {
      return;
    }
    const startMs = deployment.created_at
      ? Date.parse(deployment.created_at) || Date.now()
      : Date.now();
    const tick = () => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    };
    const initTick = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(initTick);
      clearInterval(timer);
    };
  }, [deployment?.id, deployment?.state, deployment?.created_at]);

  // Fetch secret requirements & masked saved items whenever deployment enters AWAITING_SECRETS or loads
  useEffect(() => {
    if (!id || !deployment) return;
    deploymentsApi
      .getSecrets(id)
      .then((res) => {
        setSavedSecretItems(res.items || []);
        const details =
          res.missing_details && res.missing_details.length > 0
            ? res.missing_details
            : (res.missing || []).map((k) => ({
                key: k,
                description: `Application environment secret required by this repository (${k}).`,
                where_to_get: "Copy this value from your third-party provider dashboard.",
              }));
        setMissingSecretDetails(details);
      })
      .catch(() => {
        // Non-blocking if auth not ready
      });

    if (
      deployment.state === "FAILED" ||
      deployment.state === "ERROR" ||
      deployment.state === "REMEDIATING" ||
      deployment.state === "REMEDIATION_REQUIRED" ||
      deployment.state === "LIVE" ||
      deployment.state === "RUNNING"
    ) {
      deploymentsApi
        .getRemediationResult(id)
        .then((res) => setRemediationResult(res))
        .catch(() => {});
    }
  }, [id, deployment?.state]);

  useEffect(() => {
    if (notFound || isTerminalRef.current) return;

    const inFlightStates = [
      "QUEUED",
      "REPOSITORIES_UPLOADED",
      "CLONING",
      "INSTALLING",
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
      "HEALTH_CHECKING",
    ];
    const interval = setInterval(() => {
      if (deployment && inFlightStates.includes(deployment.state) && !isTerminalRef.current) {
        loadData();
      }
    }, 2000);

    return () => clearInterval(interval);
  }, [id, deployment?.state, notFound]);

  const handleSaveGuidedSecrets = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: Record<string, string> = {};
    for (const [k, v] of Object.entries(secretInputs)) {
      if (v.trim()) payload[k.trim()] = v.trim();
    }
    if (Object.keys(payload).length === 0) {
      setSecretsError("Please enter a value for at least one required secret.");
      return;
    }
    setSubmittingSecrets(true);
    setSecretsError(null);
    setSecretsNotice(null);
    try {
      const res = await deploymentsApi.submitSecrets(id, payload);
      setSecretInputs({});
      setSecretsNotice(
        res.missing && res.missing.length === 0
          ? "Secrets encrypted (AES-256-GCM) and pipeline automatically resumed."
          : `Saved secrets. Remaining required keys: ${res.missing.join(", ")}`
      );
      await loadData();
    } catch (err: unknown) {
      setSecretsError(
        err instanceof Error ? err.message : "Failed to encrypt and save secrets."
      );
    } finally {
      setSubmittingSecrets(false);
    }
  };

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
              {sessionClosed && (
                <div
                  data-testid="session-closed-banner"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-xs text-amber-200"
                >
                  <span>
                    This session was closed because a newer session was started. Start a fresh deployment to continue.
                  </span>
                  <Link
                    href="/projects/new"
                    className="rounded-md bg-amber-400 px-3 py-1 font-semibold text-zinc-950 hover:bg-amber-300"
                  >
                    Start New Deployment
                  </Link>
                </div>
              )}

              {/* Live Stage Progress & Full Searchable Console while active or on errors/pauses */}
              {deployment &&
                (!terminalStates.includes(deployment.state) ||
                  (["FAILED", "ERROR", "CANCELLED"].includes(deployment.state) && streamLogs.length > 0)) && (
                <div
                  data-testid="live-pipeline-progress"
                  className="rounded-xl border border-zinc-800 bg-[#121215] p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`h-2.5 w-2.5 rounded-full ${
                          ["FAILED", "ERROR", "CANCELLED"].includes(deployment.state)
                            ? "bg-rose-400"
                            : "bg-indigo-400 animate-pulse"
                        }`}
                      />
                      <span className="text-sm font-semibold text-zinc-100">
                        Pipeline Stage: <span className="font-mono text-indigo-300">{deployment.state}</span>
                      </span>
                    </div>
                    <div className="flex items-center gap-3 font-mono text-xs text-zinc-400">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" />
                        Elapsed {elapsedSeconds}s
                      </span>
                    </div>
                  </div>
                  <AnsiTerminal
                    title={`Live Pipeline & Sandbox Console (${deployment.state})`}
                    logs={
                      streamLogs.length > 0
                        ? streamLogs
                        : [
                            `[PIPELINE] Active state: ${deployment.state}`,
                            "[STREAM] Waiting for container and build log output...",
                          ]
                    }
                    maxHeightClass="h-[340px]"
                  />
                </div>
              )}

              {/* Guided Inline Configure Secrets Card when AWAITING_SECRETS */}
              {deployment?.state === "AWAITING_SECRETS" && (
                <div
                  data-testid="guided-secrets-card"
                  className="rounded-xl border border-indigo-500/30 bg-[#121215] p-6 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-0.5 text-[11px] font-mono text-indigo-300 mb-2">
                        <KeyRound className="h-3 w-3" />
                        Step 4 of 7 · Configure Your App Secrets
                      </div>
                      <h3 className="text-lg font-semibold text-zinc-100">
                        Enter Required Application Secrets
                      </h3>
                      <p className="mt-1 text-xs text-zinc-400 max-w-2xl">
                        Only application-owned secrets are requested here. Internal platform keys (session secrets, JWT keys, encryption keys) are automatically generated and never asked from you. Values are encrypted at rest with AES-256-GCM and masked after saving.
                      </p>
                    </div>
                  </div>

                  {savedSecretItems.length > 0 && (
                    <div className="rounded-lg border border-emerald-500/20 bg-emerald-950/15 p-3 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-300">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        <span>Already Saved &amp; Prefilled (Encrypted)</span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {savedSecretItems.map((item) => (
                          <span
                            key={item.key}
                            className="rounded border border-emerald-500/25 bg-[#09090b] px-2.5 py-1 font-mono text-[11px] text-zinc-200"
                          >
                            {item.key}: <span className="text-emerald-300">{item.masked_value}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {secretsError && (
                    <div className="rounded-md border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-xs text-rose-300">
                      {secretsError}
                    </div>
                  )}
                  {secretsNotice && (
                    <div className="rounded-md border border-emerald-500/30 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-300">
                      {secretsNotice}
                    </div>
                  )}

                  <form onSubmit={handleSaveGuidedSecrets} className="space-y-4">
                    {missingSecretDetails.map((item) => (
                      <div
                        key={item.key}
                        className="rounded-lg border border-zinc-800 bg-[#09090b] p-4 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label
                            htmlFor={`guided-secret-${item.key}`}
                            className="font-mono text-xs font-semibold text-zinc-100"
                          >
                            {item.key}
                          </label>
                          <span className="text-[11px] text-zinc-500">
                            Encrypted AES-256-GCM
                          </span>
                        </div>
                        <p className="text-xs text-zinc-300">{item.description}</p>
                        <p className="text-[11px] text-zinc-500">
                          Where to get it: {item.where_to_get}
                        </p>
                        <input
                          id={`guided-secret-${item.key}`}
                          data-testid={`guided-secret-input-${item.key}`}
                          type="password"
                          autoComplete="new-password"
                          value={secretInputs[item.key] || ""}
                          onChange={(e) =>
                            setSecretInputs((prev) => ({
                              ...prev,
                              [item.key]: e.target.value,
                            }))
                          }
                          placeholder={`Paste ${item.key} value...`}
                          className="mt-1 w-full rounded-md border border-zinc-800 bg-[#121215] px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-indigo-500"
                        />
                      </div>
                    ))}

                    <div className="flex flex-wrap items-center justify-end gap-3">
                      <Link
                        href={`/projects/${id}/settings`}
                        className="rounded-md border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                      >
                        Advanced Secrets Editor
                      </Link>
                      <button
                        type="submit"
                        data-testid="save-secrets-deploy-btn"
                        disabled={submittingSecrets}
                        className="inline-flex items-center gap-2 rounded-md bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
                      >
                        <Rocket className="h-3.5 w-3.5" />
                        <span>
                          {submittingSecrets
                            ? "Encrypting & Resuming..."
                            : "Save Secrets & Continue to Deploy"}
                        </span>
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* Auto-Remediation & Failure Diagnosis inline when FAILED / ERROR / REMEDIATING */}
              {(deployment?.state === "FAILED" ||
                deployment?.state === "ERROR" ||
                deployment?.state === "REMEDIATING" ||
                deployment?.state === "REMEDIATION_REQUIRED") && (
                <RemediationAgentView
                  deploymentId={id}
                  pipelineState={deployment.state}
                  remediationResult={remediationResult}
                  onActionComplete={loadData}
                />
              )}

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
                    logs={streamLogs}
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
