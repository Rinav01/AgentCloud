"use client";

import { Suspense, useEffect, useMemo, useState, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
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
import AppShell from "@/components/layout/AppShell";
import ProjectWorkspaceHeader from "@/components/deployment/ProjectWorkspaceHeader";
import DeploymentProgressHero from "@/components/deployment/DeploymentProgressHero";
import GatekeeperModal from "@/components/deployment/GatekeeperModal";
import RepositoryScannerView from "@/components/scanner/RepositoryScannerView";
import RemediationAgentView from "@/components/remediation/RemediationAgentView";
import MemoryPanel from "@/components/remediation/MemoryPanel";
import FinalDeploymentView from "@/components/deployment/FinalDeploymentView";
import { DeploymentSecretsGate } from "@/components/deployment/DeploymentSecretsGate";
import { parseDotEnvText } from "@/components/settings/SecretsTable";
import WorkspaceCockpitSkeleton from "@/components/skeletons/WorkspaceCockpitSkeleton";
import BrandedLoader from "@/components/ui/BrandedLoader";
import HelpTip from "@/components/ui/HelpTip";
import { useToast } from "@/components/ui/ToastProvider";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { useDeploymentStream } from "@/lib/hooks/useDeploymentStream";
import {
  deploymentKeys,
  useDeploymentSecretsQuery,
  useProjectRecord,
} from "@/lib/hooks/useDeploymentQueries";
import { deploymentFromProject } from "@/lib/deployment/projectRecord";
import { describeDeploymentState } from "@/lib/deployment/stateCopy";
import {
  getActiveRunStartMs,
  resolveEffectiveDeploymentState,
} from "@/lib/deployment/deploymentStateModel";
import { recordRecentProject } from "@/lib/recentProjects";
import { SlideBanner } from "@/lib/motion-engine";
import {
  DeploymentRecord,
  RemediationJobResult,
} from "@/lib/api/types";
import { deployedBranchLabel, deployedCommit } from "@/lib/deployment/revision";
import { formatDuration } from "@/lib/deployment/formatDuration";

const ANSI_RE = /\x1b\[[0-9;]*[A-Za-z]/g;

/** The most recent non-empty log line, without colour codes. */
function latestLogLine(lines: readonly string[]): string | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const text = String(lines[i] ?? "").replace(ANSI_RE, "").trim();
    if (text) return text;
  }
  return null;
}

function ProjectDetailContent() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params?.id || "";
  const { toast } = useToast();

  const queryClient = useQueryClient();
  // One shared record for every tab: the deployment, or a plain project row if there is none.
  // A load error is not "not found"; a failed refresh keeps the page and shows a toast.
  const record = useProjectRecord(id, { notifyRefreshErrors: true });
  const project = record.project;
  const deployment = useMemo(
    () => record.deployment ?? (record.project ? deploymentFromProject(record.project, id) : null),
    [record.deployment, record.project, id]
  );
  const notFound = record.kind === "missing";
  const loadError = record.loadError;
  const [retrying, setRetrying] = useState(false);
  const loading = record.isLoading || (retrying && !deployment);
  // Optimistic updates go to the shared cache, so every tab sees them.
  const patchDeployment = (patch: Partial<DeploymentRecord>) => {
    queryClient.setQueryData<DeploymentRecord>(deploymentKeys.detail(id), (prev) =>
      prev ? { ...prev, ...patch } : prev
    );
  };
  const secretsQuery = useDeploymentSecretsQuery(id, { enabled: Boolean(deployment) });
  const [showScannerDetails, setShowScannerDetails] = useState(false);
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
  const [gateModalOpen, setGateModalOpen] = useState(false);

  const terminalStates = ["LIVE", "RUNNING", "FAILED", "CANCELLED", "STOPPED", "ERROR"];
  const {
    logs: streamLogLines,
    rawLogs: streamLogs,
    state: streamState,
    connectionStatus: streamConnectionStatus,
    sessionClosed,
    reconnect: reconnectStream,
  } = useDeploymentStream(deployment && !notFound ? id : null, deployment?.state || "QUEUED");

  const effectiveState = resolveEffectiveDeploymentState({
    queryState: deployment?.state,
    streamState,
    streamConnected: streamConnectionStatus === "connected",
  });

  // Reload the record and its secrets after an action.
  const refresh = async () => {
    await Promise.all([
      record.refetch(),
      queryClient.invalidateQueries({ queryKey: deploymentKeys.secrets(id) }),
    ]);
  };

  useEffect(() => {
    if (record.kind === "deployment" && project?.name) recordRecentProject(id, project.name);
  }, [id, record.kind, project?.name]);

  // Immediately refresh when SSE stream reports a new stage
  // (the stream only patches the state; a new stage can bring new fields such as the scan report)
  useEffect(() => {
    if (streamState && deployment) {
      void queryClient.invalidateQueries({ queryKey: deploymentKeys.detail(id) });
    }
  }, [streamState]);

  // Live elapsed timer during active deployment states
  useEffect(() => {
    if (!deployment || terminalStates.includes(deployment.state)) {
      return;
    }
    const startMs = getActiveRunStartMs(deployment) ?? Date.now();
    const tick = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    };
    const initTick = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(initTick);
      clearInterval(timer);
    };
  }, [deployment?.id, deployment?.state, deployment?.updated_at, deployment?.created_at]);

  // Secret requirements & masked saved items (shared with Settings), refreshed when the stage changes.
  const savedSecretItems = useMemo(() => secretsQuery.data?.items || [], [secretsQuery.data]);
  const missingSecretDetails = useMemo(() => {
    const res = secretsQuery.data;
    if (!res) return [];
    return res.missing_details && res.missing_details.length > 0
      ? res.missing_details
      : (res.missing || []).map((k) => ({
          key: k,
          description: `Application environment secret required by this repository (${k}).`,
          where_to_get: "Copy this value from your third-party provider dashboard.",
        }));
  }, [secretsQuery.data]);

  // Warnings and the database choice start from the server's answer and can then change on this page.
  useEffect(() => {
    const res = secretsQuery.data;
    if (!res) return;
    const t = setTimeout(() => {
      setLocalhostWarnings(res.warnings || []);
      if (res.db_mode === "external" || res.db_mode === "provisioned" || res.db_mode === "none") {
        setDbMode(res.db_mode);
      }
    }, 0);
    return () => clearTimeout(t);
  }, [secretsQuery.data]);

  const prevStateRef = useRef<string | null>(null);
  useEffect(() => {
    if (!id || !deployment) return;
    if (prevStateRef.current !== null && prevStateRef.current !== deployment.state) {
      void queryClient.invalidateQueries({ queryKey: deploymentKeys.secrets(id) });
    }
    prevStateRef.current = deployment.state;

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
        patchDeployment({ state: res.state as DeploymentRecord["state"] });
      }
      setSecretsNotice(
        res.missing && res.missing.length === 0
          ? "Secrets saved securely. The deployment is resuming."
          : `Saved ${Object.keys(payload).length} key(s). Still missing: ${res.missing.join(", ")}`
      );
      await refresh();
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
        patchDeployment({ scan_report: dbRes.scan_report });
      }
      if (dbRes.state && dbRes.state !== "AWAITING_SECRETS") {
        patchDeployment({ state: dbRes.state as DeploymentRecord["state"] });
      }
      setSecretsNotice("Database skipped — continuing deployment without a database.");
      await refresh();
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
          patchDeployment({ scan_report: secRes.scan_report });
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
          patchDeployment({ state: dbRes.state as DeploymentRecord["state"] });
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
      await refresh();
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
      await refresh();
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
    <AppShell>
      <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
        {loading ? (
          <WorkspaceCockpitSkeleton />
        ) : loadError && !deployment ? (
          <div
            role="alert"
            data-testid="project-load-error"
            className="my-12 flex min-h-[360px] flex-col items-center justify-center rounded-2xl border border-rose-500/30 bg-surface p-10 text-center"
          >
            <AlertTriangle className="h-7 w-7 text-rose-400" aria-hidden="true" />
            <h2 className="mt-5 font-heading text-2xl font-bold text-white">Couldn&apos;t load this project</h2>
            <p className="mt-2 max-w-md text-sm text-zinc-400 leading-relaxed">
              {loadError.title}: {loadError.message}
            </p>
            <button
              type="button"
              onClick={async () => {
                setRetrying(true);
                try {
                  await refresh();
                } finally {
                  setRetrying(false);
                }
              }}
              className="mt-6 inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-xs font-semibold text-black hover:bg-zinc-200 cursor-pointer"
            >
              Try again
            </button>
          </div>
        ) : notFound ? (
          <div className="my-12 flex min-h-[460px] flex-col items-center justify-center rounded-2xl border border-zinc-800 bg-surface p-10 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-zinc-700 bg-zinc-900 text-indigo-400">
              <AlertTriangle className="h-7 w-7 text-indigo-400" />
            </div>
            <h2 className="mt-5 font-heading text-2xl font-bold text-white">Project Not Found</h2>
            <p className="mt-2 max-w-md text-xs sm:text-sm text-zinc-400 leading-relaxed">
              This project doesn&apos;t exist or was deleted. It may also belong to a different account.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/projects"
                className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-zinc-700"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Back to Projects</span>
              </Link>
              <Link
                href="/projects/new"
                className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-xs font-semibold text-black transition-[color,background-color,transform] duration-150 hover:bg-zinc-200 active:scale-[0.97]"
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
              overrideState={effectiveState}
              onRefresh={refresh}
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
                  overrideState={effectiveState}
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
                      await refresh();
                    } catch (err) {
                      toast({ tone: "error", title: "Couldn't restart the deployment", description: err instanceof Error ? err.message : "Please try again." });
                    }
                  }}
                  onCancel={async () => {
                    try {
                      await deploymentsApi.cancel(id);
                      await refresh();
                    } catch (err) {
                      toast({ tone: "error", title: "Couldn't cancel the deployment", description: err instanceof Error ? err.message : "Please try again." });
                    }
                  }}
                />
              )}

              {/* Pipeline activity: a one-line summary. The full logs live on Pipeline & Logs. */}
              {deployment &&
                (!terminalStates.includes(deployment.state) ||
                  (["FAILED", "ERROR", "CANCELLED"].includes(deployment.state) &&
                    streamLogs.length > 0)) && (() => {
                const runStopped = ["FAILED", "ERROR", "CANCELLED"].includes(deployment.state);
                const lastLine = latestLogLine(streamLogs);
                const elapsedLabel = formatDuration(elapsedSeconds);
                return (
                <div
                  data-testid="live-pipeline-progress"
                  className="rounded-xl border border-zinc-800 bg-surface p-4 sm:p-5 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className={`h-2 w-2 rounded-full ${
                          runStopped ? "bg-rose-400" : "bg-blue-400 animate-pulse"
                        }`}
                      />
                      <span className="text-xs sm:text-sm font-semibold text-zinc-100">
                        {runStopped ? "This run stopped" : "Deployment in progress"}
                      </span>
                      {!runStopped && elapsedLabel && (
                        <span className="inline-flex items-center gap-1 font-mono text-xs text-zinc-400">
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{elapsedLabel}</span>
                        </span>
                      )}
                    </div>
                    <Link
                      href={`/projects/${id}/deploy`}
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white"
                    >
                      {runStopped ? "View the logs from this run" : "View full logs"} →
                    </Link>
                  </div>
                  {lastLine && (
                    <p
                      data-testid="latest-log-line"
                      className="truncate font-mono text-xs text-zinc-400"
                      title={lastLine}
                    >
                      <span className="text-zinc-400">Latest: </span>
                      {lastLine}
                    </p>
                  )}
                  {localhostWarnings.length > 0 && (
                    <div
                      data-testid="localhost-url-warning"
                      className="rounded-lg border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-xs text-amber-200 space-y-1"
                    >
                      <div className="font-semibold text-amber-300">
                        Container Network Rewrite Active for Localhost URL
                      </div>
                      {localhostWarnings.map((w) => (
                        <p key={w.id} className="text-xs leading-relaxed text-amber-100/90">
                          {w.message}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
                );
              })()}

              {/* Guided Inline Configure Secrets Card when AWAITING_SECRETS */}
              {deployment?.state === "AWAITING_SECRETS" && (
                <DeploymentSecretsGate
                  deploymentId={id}
                  guidedEnvInputRef={guidedEnvInputRef}
                  submittingSecrets={submittingSecrets}
                  showEnvPaste={showEnvPaste}
                  setShowEnvPaste={setShowEnvPaste}
                  envPasteText={envPasteText}
                  setEnvPasteText={setEnvPasteText}
                  onGuidedEnvFile={handleGuidedEnvFile}
                  onGuidedEnvImport={handleGuidedEnvImport}
                  savedSecretItems={savedSecretItems}
                  secretsError={secretsError}
                  secretsNotice={secretsNotice}
                  hasDetectedDatabase={hasDetectedDatabase}
                  dbMode={dbMode}
                  setDbMode={setDbMode}
                  externalDbUrl={externalDbUrl}
                  setExternalDbUrl={setExternalDbUrl}
                  visibleMissingSecrets={visibleMissingSecrets}
                  secretInputs={secretInputs}
                  setSecretInputs={setSecretInputs}
                  onSaveGuidedSecrets={handleSaveGuidedSecrets}
                  onSkipDatabase={() => void handleSkipDatabase()}
                />
              )}

              {/* Fix database modal/inline panel when triggered from What To Do Next */}
              {showFixDbPanel && (
                <div
                  id="database-config"
                  data-testid="fix-database-panel"
                  className="rounded-xl border border-indigo-500/40 bg-surface p-5 space-y-3"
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
                      aria-label="External database URL"
                      type="text"
                      value={externalDbUrl}
                      onChange={(e) => setExternalDbUrl(e.target.value)}
                      placeholder="postgresql://user:pass@host:5432/app"
                      className="min-w-[260px] flex-1 rounded-md border border-zinc-800 bg-canvas px-3 py-1.5 font-mono text-xs text-zinc-100"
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
                  artifactHash={deployment.approved_artifact_hash}
                  remediationResult={remediationResult}
                  liveLogs={streamLogLines}
                  streamConnectionStatus={streamConnectionStatus}
                  onRemediationTriggered={() => {
                    reconnectStream();
                    void refresh();
                  }}
                  onRedeployTriggered={() => {
                    reconnectStream();
                    void refresh();
                  }}
                  onActionComplete={refresh}
                  onFixDatabase={
                    isDatabaseRelatedFailure ? () => setShowFixDbPanel(true) : undefined
                  }
                />
              )}

              <MemoryPanel projectId={id} />

              {/* If project is successfully deployed (RUNNING / LIVE): Display Observability & Metrics first */}
              {deployment?.state === "RUNNING" || deployment?.state === "LIVE" ? (
                <>
                  {/* Collapsible Repository Scan & AST Verification Banner */}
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
                            {deployment?.scan_report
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
                          deploymentId={id}
                          deployment={deployment}
                          scanReport={deployment?.scan_report}
                          onRefresh={refresh}
                        />
                      </div>
                    )}
                  </div>

                  {/* Live status and the way to the app. Logs and runtime controls are on Pipeline & Logs. */}
                  <FinalDeploymentView
                    deploymentId={id}
                    deployment={deployment}
                    onRefresh={refresh}
                    variant="summary"
                  />
                </>
              ) : (
                /* Project is not yet deployed: Display Setup / Repository Scanner view */
                <RepositoryScannerView
                  deploymentId={id}
                  deployment={deployment}
                  scanReport={deployment?.scan_report}
                  onRefresh={refresh}
                  onOpenApprovalGate={() => setGateModalOpen(true)}
                />
              )}
            </section>

            <GatekeeperModal
              isOpen={gateModalOpen}
              deploymentId={id}
              artifactHash={deployment?.approved_artifact_hash}
              commitSha={deployedCommit(deployment)}
              branch={deployedBranchLabel(deployment)}
              testsPassed={deployment?.last_test_result?.passed ?? null}
              blockingCount={deployment?.scan_report?.blocking_count ?? null}
              onClose={() => setGateModalOpen(false)}
              onApproved={refresh}
              onRejected={refresh}
            />
          </>
        )}
      </div>
    </AppShell>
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
