"use client";

import { Suspense, useEffect, useState, useRef } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Plus,
  Layers,
  ChevronDown,
  ChevronUp,
  KeyRound,
  Rocket,
  Clock,
  ShieldCheck,
  Upload,
  FileText,
  Database,
} from "lucide-react";
import Navbar from "@/components/layout/Navbar";
import ProjectWorkspaceHeader from "@/components/deployment/ProjectWorkspaceHeader";
import DeploymentProgressHero from "@/components/deployment/DeploymentProgressHero";
import GatekeeperModal from "@/components/deployment/GatekeeperModal";
import RepositoryScannerView from "@/components/scanner/RepositoryScannerView";
import RemediationAgentView from "@/components/remediation/RemediationAgentView";
import SandboxTesterView from "@/components/sandbox/SandboxTesterView";
import AnsiTerminal from "@/components/sandbox/AnsiTerminal";
import FinalDeploymentView from "@/components/deployment/FinalDeploymentView";
import { parseDotEnvText } from "@/components/settings/SecretsTable";
import WorkspaceCockpitSkeleton from "@/components/skeletons/WorkspaceCockpitSkeleton";
import BrandedLoader from "@/components/ui/BrandedLoader";
import HelpTip from "@/components/ui/HelpTip";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { projectsApi } from "@/lib/api/projectsApi";
import { useDeploymentStream } from "@/lib/hooks/useDeploymentStream";
import { describeDeploymentState } from "@/lib/deployment/stateCopy";
import { recordRecentProject } from "@/lib/recentProjects";
import { CollapseReveal, SlideBanner } from "@/lib/motion-engine";
import {
  DeploymentRecord,
  Project,
  RemediationJobResult,
  SecretItemMeta,
} from "@/lib/api/types";

function ProjectDetailContent() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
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
  const [localhostWarnings, setLocalhostWarnings] = useState<
    Array<{ id: string; key: string; message: string; masked_url: string }>
  >([]);
  const [showEnvPaste, setShowEnvPaste] = useState(false);
  const [envPasteText, setEnvPasteText] = useState("");
  const guidedEnvInputRef = useRef<HTMLInputElement>(null);
  const [remediationResult, setRemediationResult] = useState<RemediationJobResult | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [dbMode, setDbMode] = useState<"provisioned" | "external" | "none">("provisioned");
  const [externalDbUrl, setExternalDbUrl] = useState("");
  const [showFixDbPanel, setShowFixDbPanel] = useState(false);
  const [showRawConsole, setShowRawConsole] = useState(false);
  const [gateModalOpen, setGateModalOpen] = useState(false);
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
          const resolvedName =
            liveDeployment.repository?.name ||
            liveDeployment.repository?.full_name?.split("/")[1] ||
            liveDeployment.slug ||
            `Project ${liveDeployment.id.slice(0, 8)}`;
          recordRecentProject(id, resolvedName);
          setDeployment(liveDeployment);
          setProject({
            id: liveDeployment.id,
            name: resolvedName,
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
        setLocalhostWarnings(res.warnings || []);
        if (res.db_mode === "external" || res.db_mode === "provisioned" || res.db_mode === "none") {
          setDbMode(res.db_mode);
        }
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

  const submitSecretMap = async (payload: Record<string, string>) => {
    if (Object.keys(payload).length === 0) {
      setSecretsError("Please enter or import a value for at least one secret.");
      return;
    }
    setSubmittingSecrets(true);
    setSecretsError(null);
    setSecretsNotice(null);
    try {
      const res = await deploymentsApi.submitSecrets(id, payload);
      setSecretInputs({});
      if (res.warnings) {
        setLocalhostWarnings(res.warnings);
      }
      if (res.state && res.state !== "AWAITING_SECRETS") {
        setDeployment((prev) => (prev ? { ...prev, state: res.state as DeploymentRecord["state"] } : prev));
      }
      setSecretsNotice(
        res.missing && res.missing.length === 0
          ? "Secrets encrypted (AES-256-GCM) and pipeline automatically resumed."
          : `Saved ${Object.keys(payload).length} key(s). Still missing: ${res.missing.join(", ")}`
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

  const hasDetectedDatabase = Boolean(
    deployment?.scan_report?.raw_analysis?.database?.detected ||
      missingSecretDetails.some((m) => m.key === "DATABASE_URL") ||
      localhostWarnings.length > 0
  );

  const errorLower = (deployment?.error || "").toLowerCase();
  const isExplicitDbFailure =
    deployment?.failure_class === "INFRA_DB_UNREACHABLE" ||
    /p1001|pg_isready|cannot reach postgres|cannot reach database|econnrefused.*5432|database.*unreachable/.test(
      errorLower
    );
  const isNonDbBuildFailure =
    deployment?.failure_class === "NATIVE_BINARY_MISMATCH" ||
    deployment?.failure_class === "PACKAGE_MANAGER_INTERNAL_ERROR" ||
    deployment?.failure_class === "DEPENDENCY_CONFLICT" ||
    deployment?.failure_class === "LOCKFILE_ERROR" ||
    deployment?.failure_class === "BUILD_OOM" ||
    deployment?.failure_class === "DOCKERFILE_ERROR";
  const isDatabaseRelatedFailure = Boolean(
    isExplicitDbFailure || (hasDetectedDatabase && !isNonDbBuildFailure)
  );

  const visibleMissingSecrets = missingSecretDetails.filter(
    (item) =>
      !(
        (dbMode === "provisioned" || dbMode === "none") &&
        (item.key === "DATABASE_URL" || item.key === "DB_URL")
      )
  );

  const handleSkipDatabase = async () => {
    setSubmittingSecrets(true);
    setSecretsError(null);
    setSecretsNotice(null);
    try {
      setDbMode("none");
      const dbRes = await deploymentsApi.configureDatabase(id, "none");
      if (dbRes.scan_report) {
        setDeployment((prev) =>
          prev ? { ...prev, scan_report: dbRes.scan_report } : prev
        );
      }
      if (dbRes.state && dbRes.state !== "AWAITING_SECRETS") {
        setDeployment((prev) =>
          prev ? { ...prev, state: dbRes.state as DeploymentRecord["state"] } : prev
        );
      }
      setSecretsNotice("Database skipped — continuing deployment without a database.");
      await loadData();
    } catch (err: unknown) {
      setSecretsError(
        err instanceof Error ? err.message : "Failed to skip database configuration."
      );
    } finally {
      setSubmittingSecrets(false);
    }
  };

  const handleSaveGuidedSecrets = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: Record<string, string> = {};
    for (const [k, v] of Object.entries(secretInputs)) {
      if (v.trim()) payload[k.trim()] = v.trim();
    }
    if (hasDetectedDatabase && dbMode === "external" && externalDbUrl.trim() && !payload.DATABASE_URL) {
      payload.DATABASE_URL = externalDbUrl.trim();
    }

    setSubmittingSecrets(true);
    setSecretsError(null);
    setSecretsNotice(null);
    try {
      if (Object.keys(payload).length > 0) {
        const secRes = await deploymentsApi.submitSecrets(id, payload);
        if (secRes.scan_report) {
          setDeployment((prev) =>
            prev ? { ...prev, scan_report: secRes.scan_report } : prev
          );
        }
        if (secRes.warnings) setLocalhostWarnings(secRes.warnings);
      }
      if (hasDetectedDatabase) {
        const dbRes = await deploymentsApi.configureDatabase(
          id,
          dbMode,
          dbMode === "external" ? externalDbUrl.trim() || payload.DATABASE_URL : undefined
        );
        if (dbRes.state && dbRes.state !== "AWAITING_SECRETS") {
          setDeployment((prev) =>
            prev ? { ...prev, state: dbRes.state as DeploymentRecord["state"] } : prev
          );
        }
        setSecretsNotice(
          dbMode === "provisioned"
            ? "Database provisioning enabled & pipeline resumed."
            : dbMode === "none"
            ? "Database skipped & pipeline resumed."
            : "Database configuration saved & pipeline resumed."
        );
      } else if (Object.keys(payload).length === 0) {
        setSecretsError("Please enter or import a value for at least one secret.");
        setSubmittingSecrets(false);
        return;
      }
      setSecretInputs({});
      await loadData();
    } catch (err: unknown) {
      setSecretsError(
        err instanceof Error ? err.message : "Failed to save database / secret configuration."
      );
    } finally {
      setSubmittingSecrets(false);
    }
  };

  const handleApplyDatabaseFix = async (mode: "provisioned" | "external") => {
    setSubmittingSecrets(true);
    setSecretsError(null);
    try {
      await deploymentsApi.configureDatabase(
        id,
        mode,
        mode === "external" ? externalDbUrl.trim() : undefined
      );
      if (deployment?.has_good_image && ["FAILED", "ERROR"].includes(deployment.state)) {
        await deploymentsApi.retryFromLastGoodImage(id);
      }
      setShowFixDbPanel(false);
      await loadData();
    } catch (err: unknown) {
      setSecretsError(
        err instanceof Error ? err.message : "Failed to apply database fix."
      );
    } finally {
      setSubmittingSecrets(false);
    }
  };

  const handleGuidedEnvImport = async (rawText: string) => {
    const parsed = parseDotEnvText(rawText);
    if (Object.keys(parsed).length === 0) {
      setSecretsError("No valid KEY=VALUE entries found in .env content.");
      return;
    }
    setShowEnvPaste(false);
    setEnvPasteText("");
    await submitSecretMap(parsed);
  };

  const handleGuidedEnvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const text = await file.text();
    await handleGuidedEnvImport(text);
  };

  return (
    <main id="main-content" className="min-h-screen bg-[#09090b] text-zinc-100">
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

              {/* Sticky Next-Action Bar when human action or triage is needed */}
              {(() => {
                const desc = deployment
                  ? describeDeploymentState(deployment.state)
                  : null;
                const showNextActionBar = Boolean(
                  deployment &&
                    desc &&
                    (desc.isActionRequired ||
                      deployment.state === "FAILED" ||
                      deployment.state === "BLOCKED")
                );
                return (
                  <SlideBanner
                    isOpen={showNextActionBar}
                    role="region"
                    aria-label="Required next action"
                    className="sticky top-14 z-30 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-500/35 bg-[#12131d]/95 px-4 py-2.5 shadow-lg backdrop-blur-md"
                  >
                    {deployment && desc && (
                      <>
                        <div className="flex items-center gap-2.5">
                          <span className="h-2 w-2 rounded-full bg-indigo-400 animate-pulse" />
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
                            if (deployment.state === "AWAITING_APPROVAL") setGateModalOpen(true);
                            else if (deployment.state === "AWAITING_SECRETS") {
                              document.getElementById("guided-secrets")?.scrollIntoView({ behavior: "smooth" });
                            } else {
                              router.push(`/projects/${id}/fixes`);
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
              })()}

              {/* State-Reactive Animated SVG Hero & Single Primary Next-Action Guide */}
              {deployment && (
                <DeploymentProgressHero
                  projectId={id}
                  deployment={deployment}
                  elapsedSeconds={elapsedSeconds}
                  liveUrl={deployment.url || project?.url || null}
                  missingSecretsCount={visibleMissingSecrets.length}
                  onOpenGateModal={() => setGateModalOpen(true)}
                  onConfigureSecretsClick={() => {
                    document
                      .getElementById("guided-secrets")
                      ?.scrollIntoView({ behavior: "smooth" });
                  }}
                  onRetry={async () => {
                    try {
                      await deploymentsApi.redeploy(id);
                      isTerminalRef.current = false;
                      await loadData();
                    } catch {
                      // Handled via inline remediation view
                    }
                  }}
                  onCancel={async () => {
                    try {
                      await deploymentsApi.cancel(id);
                      await loadData();
                    } catch {
                      // Fallback
                    }
                  }}
                />
              )}

              {/* Collapsible Live Build & Container Activity Console */}
              {deployment &&
                (!terminalStates.includes(deployment.state) ||
                  (["FAILED", "ERROR", "CANCELLED"].includes(deployment.state) &&
                    streamLogs.length > 0)) && (
                <div
                  data-testid="live-pipeline-progress"
                  className="rounded-xl border border-zinc-800 bg-[#121215] p-4 sm:p-5 space-y-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          ["FAILED", "ERROR", "CANCELLED"].includes(deployment.state)
                            ? "bg-rose-400"
                            : "bg-blue-400 animate-pulse"
                        }`}
                      />
                      <span className="text-xs sm:text-sm font-semibold text-zinc-100">
                        Live Build &amp; Sandbox Stream
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5 font-mono text-xs text-zinc-400">
                      <button
                        type="button"
                        onClick={() => setShowRawConsole((v) => !v)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800 cursor-pointer"
                      >
                        {showRawConsole || !terminalStates.includes(deployment.state)
                          ? "Collapse Console"
                          : `Expand Console (${streamLogs.length})`}
                      </button>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" />
                        {elapsedSeconds}s
                      </span>
                    </div>
                  </div>
                  <CollapseReveal isOpen={showRawConsole || !terminalStates.includes(deployment.state)}>
                    <AnsiTerminal
                      title="Live Container & Build Output"
                      logs={
                        streamLogs.length > 0
                          ? streamLogs
                          : [
                              "Preparing isolated build environment...",
                              "Waiting for live container log stream...",
                            ]
                      }
                      maxHeightClass="h-[260px] sm:h-[320px]"
                    />
                  </CollapseReveal>
                  {localhostWarnings.length > 0 && (
                    <div
                      data-testid="localhost-url-warning"
                      className="rounded-lg border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-xs text-amber-200 space-y-1"
                    >
                      <div className="font-semibold text-amber-300">
                        Container Network Rewrite Active for Localhost URL
                      </div>
                      {localhostWarnings.map((w) => (
                        <p key={w.id} className="text-[11px] leading-relaxed text-amber-100/90">
                          {w.message}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Guided Inline Configure Secrets Card when AWAITING_SECRETS */}
              {deployment?.state === "AWAITING_SECRETS" && (
                <div
                  id="guided-secrets"
                  data-testid="guided-secrets-card"
                  className="rounded-2xl border border-indigo-500/35 bg-[#121215] p-4 sm:p-6 space-y-4"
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
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={guidedEnvInputRef}
                        type="file"
                        accept=".env,.env.*,text/plain"
                        onChange={handleGuidedEnvFile}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={submittingSecrets}
                        onClick={() => guidedEnvInputRef.current?.click()}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 hover:border-zinc-600 hover:bg-zinc-800 disabled:opacity-50"
                      >
                        <Upload className="h-3.5 w-3.5 text-indigo-300" />
                        <span>Upload .env</span>
                      </button>
                      <button
                        type="button"
                        disabled={submittingSecrets}
                        onClick={() => setShowEnvPaste((v) => !v)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 hover:border-zinc-600 hover:bg-zinc-800 disabled:opacity-50"
                      >
                        <FileText className="h-3.5 w-3.5 text-indigo-300" />
                        <span>{showEnvPaste ? "Close .env Paste" : "Paste .env"}</span>
                      </button>
                    </div>
                  </div>

                  {showEnvPaste && (
                    <div className="rounded-lg border border-indigo-500/30 bg-[#09090b] p-4 space-y-2">
                      <label className="block text-xs font-medium text-zinc-300">
                        Paste your <code className="font-mono text-indigo-300">.env</code> contents below to encrypt all variables and auto-resume deployment:
                      </label>
                      <textarea
                        rows={4}
                        value={envPasteText}
                        onChange={(e) => setEnvPasteText(e.target.value)}
                        placeholder={"PAYPAL_CLIENT_ID=...\nPAYPAL_CLIENT_SECRET=..."}
                        className="w-full rounded-md border border-zinc-800 bg-[#121215] p-2.5 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowEnvPaste(false)}
                          className="h-8 rounded-md border border-zinc-800 px-3 text-xs text-zinc-400 hover:text-zinc-200"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={submittingSecrets}
                          onClick={() => void handleGuidedEnvImport(envPasteText)}
                          className="h-8 rounded-md bg-indigo-500 px-3 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
                        >
                          Encrypt .env &amp; Resume
                        </button>
                      </div>
                    </div>
                  )}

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
                    {hasDetectedDatabase && (
                      <div
                        data-testid="database-choice-card"
                        className="rounded-lg border border-indigo-500/30 bg-[#09090b] p-4 space-y-3"
                      >
                        <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                          <Database className="h-4 w-4 text-indigo-400" />
                          <span>PostgreSQL Database Configuration</span>
                        </div>
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                          <label
                            className={`flex cursor-pointer items-start gap-2.5 rounded-md border p-3 text-xs ${
                              dbMode === "provisioned"
                                ? "border-emerald-500/50 bg-emerald-950/20 text-zinc-100"
                                : "border-zinc-800 bg-[#121215] text-zinc-400"
                            }`}
                          >
                            <input
                              type="radio"
                              name="db-mode"
                              value="provisioned"
                              checked={dbMode === "provisioned"}
                              onChange={() => setDbMode("provisioned")}
                              className="mt-0.5"
                            />
                            <div>
                              <div className="font-semibold text-zinc-100">
                                Provision a database for this deployment
                              </div>
                              <div className="mt-0.5 text-[11px] text-zinc-400">
                                Starts isolated postgres:16-alpine container + runs Prisma migrations &amp; seed automatically.
                              </div>
                            </div>
                          </label>
                          <label
                            className={`flex cursor-pointer items-start gap-2.5 rounded-md border p-3 text-xs ${
                              dbMode === "external"
                                ? "border-indigo-500/50 bg-indigo-950/20 text-zinc-100"
                                : "border-zinc-800 bg-[#121215] text-zinc-400"
                            }`}
                          >
                            <input
                              type="radio"
                              name="db-mode"
                              value="external"
                              checked={dbMode === "external"}
                              onChange={() => setDbMode("external")}
                              className="mt-0.5"
                            />
                            <div>
                              <div className="font-semibold text-zinc-100">
                                Use my own reachable database URL
                              </div>
                              <div className="mt-0.5 text-[11px] text-zinc-400">
                                Connect to an external Postgres/Neon/RDS URL reachable from the container.
                              </div>
                            </div>
                          </label>
                          <label
                            className={`flex cursor-pointer items-start gap-2.5 rounded-md border p-3 text-xs ${
                              dbMode === "none"
                                ? "border-amber-500/50 bg-amber-950/20 text-zinc-100"
                                : "border-zinc-800 bg-[#121215] text-zinc-400"
                            }`}
                          >
                            <input
                              type="radio"
                              name="db-mode"
                              value="none"
                              checked={dbMode === "none"}
                              onChange={() => setDbMode("none")}
                              className="mt-0.5"
                            />
                            <div>
                              <div className="font-semibold text-zinc-100">
                                No database needed (Skip)
                              </div>
                              <div className="mt-0.5 text-[11px] text-zinc-400">
                                Skip database provisioning and DATABASE_URL checks for stateless apps.
                              </div>
                            </div>
                          </label>
                        </div>
                        {dbMode === "external" && (
                          <input
                            type="text"
                            data-testid="external-db-url-input"
                            value={externalDbUrl}
                            onChange={(e) => setExternalDbUrl(e.target.value)}
                            placeholder="postgresql://user:password@db-host:5432/dbname"
                            className="w-full rounded-md border border-zinc-800 bg-[#121215] px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                          />
                        )}
                      </div>
                    )}

                    {visibleMissingSecrets.map((item) => (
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
                      <button
                        type="button"
                        data-testid="skip-database-btn"
                        disabled={submittingSecrets}
                        onClick={() => void handleSkipDatabase()}
                        className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                      >
                        Skip Database &amp; Continue
                      </button>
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

              {/* Fix database modal/inline panel when triggered from What To Do Next */}
              {showFixDbPanel && (
                <div
                  id="database-config"
                  data-testid="fix-database-panel"
                  className="rounded-xl border border-indigo-500/40 bg-[#121215] p-5 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <h4 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                      <Database className="h-4 w-4 text-indigo-400" />
                      <span>Fix Database Reachability</span>
                    </h4>
                    <button
                      type="button"
                      onClick={() => setShowFixDbPanel(false)}
                      className="text-xs text-zinc-400 hover:text-zinc-200"
                    >
                      Close
                    </button>
                  </div>
                  <p className="text-xs text-zinc-400">
                    Switch to an isolated platform Postgres container or supply a reachable external DATABASE_URL and re-test without rebuilding your image.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={submittingSecrets}
                      onClick={() => void handleApplyDatabaseFix("provisioned")}
                      className="rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
                    >
                      Provision Postgres &amp; Retry Test
                    </button>
                    <input
                      type="text"
                      value={externalDbUrl}
                      onChange={(e) => setExternalDbUrl(e.target.value)}
                      placeholder="postgresql://user:pass@host:5432/app"
                      className="min-w-[260px] flex-1 rounded-md border border-zinc-800 bg-[#09090b] px-3 py-1.5 font-mono text-xs text-zinc-100"
                    />
                    <button
                      type="button"
                      disabled={submittingSecrets || !externalDbUrl.trim()}
                      onClick={() => void handleApplyDatabaseFix("external")}
                      className="rounded-md border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
                    >
                      Use External URL &amp; Retry
                    </button>
                  </div>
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
                  failureClass={deployment.failure_class}
                  errorMessage={deployment.error}
                  warnings={deployment.warnings}
                  hasGoodImage={deployment.has_good_image}
                  remediationResult={remediationResult}
                  onActionComplete={loadData}
                  onFixDatabase={
                    isDatabaseRelatedFailure ? () => setShowFixDbPanel(true) : undefined
                  }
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

            <GatekeeperModal
              isOpen={gateModalOpen}
              deploymentId={id}
              artifactHash={deployment?.approved_artifact_hash}
              commitSha={
                deployment?.initial_commit_sha ||
                deployment?.scan_report?.commit_sha ||
                "main"
              }
              branch={deployment?.repository?.default_branch || "main"}
              onClose={() => setGateModalOpen(false)}
              onApproved={loadData}
              onRejected={loadData}
            />
          </>
        )}
      </div>
    </main>
  );
}

export default function ProjectDetailPage() {
  return (
    <Suspense
      fallback={<BrandedLoader message="Loading workspace" hint="Fetching deployment status" />}
    >
      <ProjectDetailContent />
    </Suspense>
  );
}
