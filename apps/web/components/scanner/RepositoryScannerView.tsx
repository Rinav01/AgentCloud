"use client";

import { useState, useMemo } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  ShieldAlert,
  AlertTriangle,
  Info,
  Sparkles,
  KeyRound,
  RefreshCw,
  Server,
  Layers,
  Database,
  CheckCircle2,
  ExternalLink,
  ChevronRight,
  Plus,
  Rocket,
} from "lucide-react";
import { ReadinessIssue, ScanReport, DeploymentRecord } from "@/lib/api/types";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import {
  AnalyzerPipelineDAG,
  ReadinessGauge,
  EvidenceSunburst,
} from "@/components/services/RepositoryScannerDAG";
import type { ScannerAnalysisResult } from "@/lib/services/serviceSimStore";
import { deployedCommit, shortCommit } from "@/lib/deployment/revision";
import { toFriendlyError } from "@/lib/errors/friendlyError";

interface RepositoryScannerViewProps {
  deploymentId: string;
  deployment?: DeploymentRecord | null;
  scanReport?: ScanReport | null;
  onRefresh?: () => void;
  onSecretsUpdated?: () => void;
  /** Opens the sign-off dialog. A deployment awaiting approval is never approved from here. */
  onOpenApprovalGate?: () => void;
  /**
   * Secrets still missing right now, from the secrets endpoint. The scan report is a
   * snapshot from scan time, so this wins when given (it changes as secrets are saved).
   */
  missingSecrets?: string[];
}

export default function RepositoryScannerView({
  deploymentId,
  deployment,
  scanReport,
  onRefresh,
  onSecretsUpdated,
  onOpenApprovalGate,
  missingSecrets,
}: RepositoryScannerViewProps) {
  const [filter, setFilter] = useState<"ALL" | "BLOCKER" | "WARNING" | "INFO">("ALL");
  const [selectedIssue, setSelectedIssue] = useState<ReadinessIssue | null>(null);
  const [secretDrawerOpen, setSecretDrawerOpen] = useState(false);
  const [secretKey, setSecretKey] = useState("");
  const [secretValue, setSecretValue] = useState("");
  const [submittingSecret, setSubmittingSecret] = useState(false);
  const [secretSuccessMsg, setSecretSuccessMsg] = useState("");
  const [secretErrorMsg, setSecretErrorMsg] = useState("");
  const [isScanning, setIsScanning] = useState(false);
  const [isPromoting, setIsPromoting] = useState(false);
  const [promoteError, setPromoteError] = useState<string | null>(null);
  const [isSkippingDb, setIsSkippingDb] = useState(false);
  const [autoFixingId, setAutoFixingId] = useState<string | null>(null);
  const [expandedHowToId, setExpandedHowToId] = useState<string | null>(null);
  const [checklistActionNotice, setChecklistActionNotice] = useState<string | null>(null);

  const isPendingScan =
    !scanReport &&
    (deployment?.state === "QUEUED" ||
      deployment?.state === "CLONING" ||
      deployment?.state === "SCANNING");

  const curState = String(deployment?.state || "");
  const blockReason = curState === "BLOCKED" ? deployment?.block_reason || "unknown" : null;
  // A blocked deployment waiting only for sign-off is an approval wait like any other.
  const needsSignOff =
    curState === "AWAITING_APPROVAL" || blockReason === "awaiting_signoff";
  const isPipelineBusy = [
    "QUEUED",
    "REPOSITORIES_UPLOADED",
    "CLONING",
    "SCANNING",
    "CONFIGURATION_READY",
    "REMEDIATING",
    "BUILDING",
    "TESTING",
    "RE_TESTING",
    "DEPLOYING",
  ].includes(curState);

  const canContinueToDeployment = Boolean(
    deployment &&
    deployment.state !== "RUNNING" &&
    deployment.state !== "LIVE" &&
    !isPipelineBusy &&
    (!isPendingScan || curState === "BLOCKED") &&
    // Without a sign-off dialog to open, hide the button rather than approve blind.
    (!needsSignOff || Boolean(onOpenApprovalGate))
  );

  // Blocking issues the AI isn't allowed to fix. The pipeline currently still
  // deploys (warn-first), so say so plainly instead of letting them pass silently.
  const unresolvedBlockers = (scanReport?.issues || []).filter(
    (issue) => issue.deployment_blocking && !issue.remediable_by_agent
  );

  const repoName =
    scanReport?.repository_name ||
    deployment?.repository?.full_name ||
    "Repository";
  const commitSha =
    scanReport?.commit_sha ||
    shortCommit(deployedCommit(deployment)) ||
    "pending";

  // Dynamic live report object (no hardcoded demo-service)
  const report: ScanReport = scanReport || {
    repository_name: repoName,
    commit_sha: commitSha,
    deployment_ready: false,
    blocking_count: 0,
    warning_count: 0,
    issues: [],
    raw_analysis: {
      components: [],
      database: { detected: false },
      environment: { required_variables: [], missing_variables: [] },
    },
    scanned_at: isPendingScan ? undefined : new Date().toISOString(),
  };

  const readinessScore = isPendingScan
    ? 0
    : report.blocking_count === 0 && report.warning_count === 0
      ? 100
      : Math.max(
        10,
        Math.min(99, 100 - report.blocking_count * 25 - report.warning_count * 10)
      );

  const isFailedRun = curState === "FAILED" || curState === "ERROR";
  const scanEnv = report.raw_analysis?.environment;
  const missingKeys: string[] =
    missingSecrets ??
    (scanEnv?.missing_secrets && scanEnv.missing_secrets.length > 0
      ? scanEnv.missing_secrets
      : scanEnv?.missing_variables || []);
  const liveMissingCount = missingKeys.length;
  const warningsText = `${report.warning_count} non-blocking warning${report.warning_count === 1 ? "" : "s"}`;
  const readiness: { tone: "good" | "bad" | "wait"; title: string; detail: string } = isPendingScan
    ? { tone: "wait", title: "Scan Queued", detail: "Waiting for the scan" }
    : report.blocking_count > 0
      ? { tone: "bad", title: `${report.blocking_count} Blockers`, detail: warningsText + " also found" }
      : isFailedRun
        ? { tone: "bad", title: "Scan passed, deploy failed", detail: "The code scan found no blockers, but the build or health check failed" }
        : liveMissingCount > 0
          ? { tone: "wait", title: "Waiting for secrets", detail: `${liveMissingCount} required secret${liveMissingCount === 1 ? "" : "s"} still missing` }
          : { tone: "good", title: "Ready to Deploy", detail: `${warningsText} detected` };

  const analysisData: ScannerAnalysisResult = useMemo(() => {
    type ExtendedComp = NonNullable<
      NonNullable<ScanReport["raw_analysis"]>["components"]
    >[number] & {
      confidence?: number;
      build_command?: string | null;
      evidence?: Array<{ signal?: string; value?: string; source?: string }>;
    };
    const primaryComp = report.raw_analysis?.components?.[0] as
      | ExtendedComp
      | undefined;
    const secComp = report.raw_analysis?.components?.[1] as
      | ExtendedComp
      | undefined;
    const dbRaw = report.raw_analysis?.database as
      | (NonNullable<NonNullable<ScanReport["raw_analysis"]>["database"]> & {
        engine_display?: string;
        engine?: string;
        orm_display?: string;
        orm?: string;
      })
      | undefined;
    const reqVarsRaw =
      report.raw_analysis?.environment?.required_variables || [];
    const reqVarKeys: string[] = Array.isArray(reqVarsRaw)
      ? reqVarsRaw.map((v: string | { key?: string }) =>
        typeof v === "string" ? v : v?.key || "ENV_VAR"
      )
      : [];

    const isJsOrTs =
      primaryComp?.language?.toLowerCase() === "javascript" ||
      primaryComp?.language?.toLowerCase() === "typescript";

    const evidenceItems: Array<{ signal?: string; value?: string; source?: string }> =
      Array.isArray(primaryComp?.evidence) ? primaryComp.evidence : [];
    const depSignals = evidenceItems
      .filter((e) => e.signal === "dependency" && e.value)
      .map((e) => e.value as string);

    return {
      classification: primaryComp?.framework
        ? `${primaryComp.framework} Service`
        : isPendingScan
          ? "Scan in progress"
          : "Web Application",
      readiness_score: readinessScore,
      components: {
        backend: {
          // Only what the scan found. "Not detected" beats a confident guess
          // (this used to default to Express/Node at 95% with made-up files).
          framework: primaryComp?.framework || (isPendingScan ? "Scanning..." : "Not detected"),
          language: primaryComp?.language || (isPendingScan ? "Scanning..." : "Not detected"),
          confidence: primaryComp?.confidence ?? 0,
          path: primaryComp?.root || primaryComp?.entry_point || "Not detected",
          port: primaryComp?.port ?? null,
          build_cmd:
            primaryComp?.build_command ||
            (primaryComp?.dockerfile_present ? "docker build -t app ." : "Not detected"),
          start_cmd:
            primaryComp?.start_command ||
            (primaryComp?.entry_point
              ? `${isJsOrTs ? "node" : "python"} ${primaryComp.entry_point}`
              : "Not detected"),
          evidence: {
            dependencies: depSignals,
            config_files: [],
            folder_names: primaryComp?.root ? [primaryComp.root] : [],
            source_files: primaryComp?.entry_point ? [primaryComp.entry_point] : [],
          },
        },
        frontend: {
          framework: secComp?.framework || "",
          language: secComp?.language || "",
          confidence: secComp?.confidence ?? 0,
          path: secComp?.root || secComp?.entry_point || "Not detected",
          port: secComp?.port ?? null,
          start_cmd: secComp?.start_command || "Not detected",
          evidence: {
            dependencies: [],
            config_files: [],
            folder_names: [],
            source_files: [],
          },
        },
      },
      infrastructure: {
        has_dockerfile: !report.issues.some((i) => i.id?.includes("DOCKERFILE")),
        has_docker_compose: false,
        has_nginx_config: false,
        database: dbRaw?.detected
          ? dbRaw.type || dbRaw.engine_display || dbRaw.engine || "Detected (type unknown)"
          : "None",
        migration_tool: dbRaw?.detected
          ? dbRaw.orm_display || dbRaw.orm || "Not detected"
          : "None",
      },
      environment_variables: reqVarKeys.map((k) => ({
        key: k,
        source: "Code scan",
        required: true,
        has_default: false,
      })),
      issues: report.issues.map((i) => ({
        severity: i.severity === "error" ? "error" : i.severity === "warning" ? "warning" : "info",
        component: i.component || "Repository",
        message: i.message,
        remediation: (i.actions || []).join(", "),
      })),
    };
  }, [report, isPendingScan, readinessScore]);

  const filteredIssues = report.issues.filter((issue) => {
    if (filter === "BLOCKER") return issue.deployment_blocking || issue.severity === "error";
    if (filter === "WARNING") return issue.severity === "warning";
    if (filter === "INFO") return issue.severity === "info";
    return true;
  });

  const handleManualScan = async () => {
    setIsScanning(true);
    setPromoteError(null);
    try {
      const cur = (deployment?.state || "").toUpperCase();
      if (
        deploymentId &&
        ["RUNNING", "STOPPED", "FAILED", "ERROR"].includes(cur)
      ) {
        await deploymentsApi.redeploy(deploymentId);
        if (onRefresh) onRefresh();
        return;
      }
      const targetFullName =
        deployment?.repository?.full_name || report.repository_name;
      if (targetFullName && targetFullName !== "Repository") {
        const repoMeta = (deployment?.repository || {}) as unknown as Record<string, unknown>;
        const res = await deploymentsApi.orchestrate({
          repository: {
            full_name: targetFullName,
          },
          target_revision: deployment?.initial_commit_sha || undefined,
          ...(repoMeta.architecture === "monorepo" || repoMeta.architecture === "dual_repo"
            ? { architecture: repoMeta.architecture }
            : {}),
          ...(typeof repoMeta.backend_dir === "string"
            ? { backend_dir: repoMeta.backend_dir }
            : {}),
          ...(typeof repoMeta.frontend_dir === "string"
            ? { frontend_dir: repoMeta.frontend_dir }
            : {}),
          ...(repoMeta.frontend_repository && typeof repoMeta.frontend_repository === "object"
            ? {
              frontend_repository: repoMeta.frontend_repository as {
                full_name: string;
                id?: number;
                name?: string;
              },
            }
            : {}),
        });
        if (
          res?.deployment_id &&
          res.deployment_id !== deploymentId &&
          typeof window !== "undefined"
        ) {
          window.location.assign(`/projects/${res.deployment_id}`);
          return;
        }
      }
    } catch (err) {
      setPromoteError(`Couldn't start a new scan. ${toFriendlyError(err).message}`);
    } finally {
      setTimeout(() => {
        setIsScanning(false);
        if (onRefresh) onRefresh();
      }, 1500);
    }
  };

  const handleSubmitSecret = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!secretKey.trim() || !secretValue.trim()) return;

    setSubmittingSecret(true);
    setSecretErrorMsg("");
    try {
      await deploymentsApi.submitSecrets(deploymentId, {
        [secretKey.trim()]: secretValue.trim(),
      });
      setSecretSuccessMsg(`Secret ${secretKey.trim()} encrypted and stored.`);
      setSecretKey("");
      setSecretValue("");
      if (onSecretsUpdated) onSecretsUpdated();
      setTimeout(() => {
        setSecretDrawerOpen(false);
        setSecretSuccessMsg("");
      }, 1500);
    } catch (err: unknown) {
      setSecretErrorMsg(
        err instanceof Error ? err.message : "Failed to save secret."
      );
    } finally {
      setSubmittingSecret(false);
    }
  };

  const handleSkipDatabaseFromScanner = async () => {
    setIsSkippingDb(true);
    setPromoteError(null);
    try {
      await deploymentsApi.configureDatabase(deploymentId, "none");
      if (onRefresh) await onRefresh();
    } catch (err) {
      setPromoteError(`Couldn't skip the database. ${toFriendlyError(err).message}`);
    } finally {
      setIsSkippingDb(false);
    }
  };

  const handleContinueToDeployment = async () => {
    if (curState === "AWAITING_SECRETS") {
      setSecretDrawerOpen(true);
      return;
    }
    if (needsSignOff) {
      // Approval needs the review in the sign-off dialog.
      onOpenApprovalGate?.();
      return;
    }
    setIsPromoting(true);
    setPromoteError(null);
    try {
      if (curState === "BLOCKED" || curState === "FAILED" || curState === "ERROR") {
        // Security findings, failed tests and missing builds can't be approved:
        // the only way forward is to fix the cause and run the pipeline again.
        await deploymentsApi.redeploy(deploymentId);
      } else if (curState === "STOPPED" || curState === "PASSED") {
        await deploymentsApi.start(deploymentId);
      }
      if (onRefresh) await onRefresh();
    } catch (err) {
      setPromoteError(err instanceof Error ? err.message : "That didn't work. Please try again.");
    } finally {
      setIsPromoting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header Card */}
      <div className="relative overflow-hidden rounded-xl border border-zinc-800 bg-surface p-6">
        {/* Subtle Radar sweep animation during active scan */}
        {isScanning && (
          <motion.div
            className="pointer-events-none absolute inset-y-0 left-0 w-40 bg-emerald-500/[0.08]"
            initial={{ x: "-100%" }}
            animate={{ x: "600%" }}
            transition={{ repeat: Infinity, duration: 1.5, ease: "linear" }}
          />
        )}

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 text-emerald-400">
                <Layers className="h-4 w-4" />
              </span>
              <h2 className="text-xl font-semibold text-zinc-100">Repository Scanner</h2>
              <span className="rounded-full border border-zinc-800 bg-canvas px-2.5 py-0.5 font-mono text-xs text-zinc-400">
                SHA: {report.commit_sha.slice(0, 7)}
              </span>
            </div>
            <p className="mt-1 text-sm text-zinc-400">
              Automated detection of frameworks, container readiness, database bindings, and deployment blockers.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={handleManualScan}
              disabled={isScanning || isPromoting}
              className="inline-flex items-center gap-2 rounded-md border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-200 transition-[color,background-color,border-color,opacity,transform,box-shadow] hover:bg-zinc-800 hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isScanning ? "animate-spin text-emerald-400" : ""}`} />
              {isScanning ? "Scanning..." : "Re-Scan Repository"}
            </button>
            <button
              onClick={() => setSecretDrawerOpen(true)}
              className="inline-flex items-center gap-2 rounded-md bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition-[color,background-color,border-color,opacity,transform,box-shadow] hover:bg-white"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Manage Secrets
            </button>
            {curState === "AWAITING_SECRETS" && (
              <button
                type="button"
                data-testid="scanner-skip-db-btn"
                onClick={handleSkipDatabaseFromScanner}
                disabled={isSkippingDb}
                className="inline-flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-semibold text-amber-200 transition-[color,background-color,border-color,opacity,transform,box-shadow] hover:bg-amber-500/20 disabled:opacity-50"
              >
                <Database className="h-3.5 w-3.5" />
                {isSkippingDb ? "Skipping DB..." : "Skip DB & Continue"}
              </button>
            )}
            {canContinueToDeployment && (
              <button
                type="button"
                onClick={handleContinueToDeployment}
                disabled={isPromoting}
                className="inline-flex items-center gap-2 rounded-md bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition-[color,background-color,border-color,opacity,transform,box-shadow] hover:bg-emerald-400 disabled:opacity-50"
              >
                <Rocket className="h-3.5 w-3.5" />
                {isPromoting
                  ? "Processing..."
                  : curState === "AWAITING_SECRETS"
                    ? "Provide Required Secrets"
                    : needsSignOff
                      ? "Review & Approve Deployment"
                      : curState === "BLOCKED"
                      ? "Re-run Pipeline"
                      : curState === "FAILED" || curState === "ERROR"
                        ? "Repair & Retry Pipeline"
                        : "Continue to Deployment"}
              </button>
            )}
          </div>
        </div>

        {promoteError && (
          <div role="alert" className="mt-4 rounded-md border border-rose-500/30 bg-rose-950/20 px-3 py-2 text-xs text-rose-200">
            {promoteError}
          </div>
        )}

        {blockReason && blockReason !== "awaiting_signoff" && (
          <div
            data-testid="scanner-block-reason"
            className="mt-4 rounded-md border border-rose-500/30 bg-rose-950/20 px-3 py-2.5 text-xs text-rose-100"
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
            className="mt-4 rounded-md border border-amber-500/30 bg-amber-950/20 px-3 py-2.5 text-xs text-amber-100"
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

        {/* Framework & Runtime Classifications */}
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {report.raw_analysis?.components && report.raw_analysis.components.length > 0 ? (
            report.raw_analysis.components.map((comp, idx) => (
              <div
                key={idx}
                className="rounded-md border border-zinc-800 bg-canvas p-4 transition-[color,background-color,border-color,opacity,transform,box-shadow] hover:border-zinc-700"
              >
                <div className="flex items-center justify-between text-xs text-zinc-400">
                  <span>Classification</span>
                  <span className="flex items-center gap-1 font-mono text-xs text-emerald-400">
                    <Server className="h-3 w-3" /> Port {comp.port || 8000}
                  </span>
                </div>
                <div className="mt-2 text-base font-semibold text-zinc-100">{comp.framework || "Web Service"}</div>
                <div className="mt-1 flex items-center gap-2 font-mono text-xs text-zinc-400">
                  <span>{comp.language || "Python"}</span>
                  <span>•</span>
                  <span className="truncate">{comp.start_command || comp.entry_point || comp.root || "main"}</span>
                </div>
              </div>
            ))
          ) : (
            <div className="rounded-md border border-zinc-800 bg-canvas p-4">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Classification</span>
                <Server className="h-3.5 w-3.5 text-zinc-400" />
              </div>
              <div className="mt-2 text-base font-semibold text-zinc-100">
                {isPendingScan ? "Scanning Repository..." : "Stateless Repository"}
              </div>
              <div className="mt-1 text-xs text-zinc-400">
                {isPendingScan ? "Checking dependencies…" : "Single service"}
              </div>
            </div>
          )}

          {/* Database Detection */}
          {(() => {
            const dbMeta = report.raw_analysis?.database as
              | {
                detected?: boolean;
                engine_display?: string;
                engine?: string;
                type?: string;
                orm_display?: string;
              }
              | undefined;
            return (
              <>
                <div className="rounded-md border border-zinc-800 bg-canvas p-4">
                  <div className="flex items-center justify-between text-xs text-zinc-400">
                    <span>Database Binding</span>
                    <Database className="h-3.5 w-3.5 text-indigo-400" />
                  </div>
                  <div className="mt-2 text-base font-semibold text-zinc-100">
                    {dbMeta?.detected
                      ? `${dbMeta.engine_display ||
                      dbMeta.engine ||
                      dbMeta.type ||
                      "Database"
                      }${dbMeta.orm_display ? ` (${dbMeta.orm_display})` : ""}`
                      : isPendingScan
                        ? "Checking bindings..."
                        : "No Database"}
                  </div>
                  <div className="mt-1 text-xs text-zinc-400">
                    {dbMeta?.detected
                      ? "Requires DB connection URI"
                      : isPendingScan
                        ? "Analyzing connection strings"
                        : "Stateless service"}
                  </div>
                </div>

                {/* Secrets Status */}
                <div className="rounded-md border border-zinc-800 bg-canvas p-4">
                  <div className="flex items-center justify-between text-xs text-zinc-400">
                    <span>Environment Variables</span>
                    <KeyRound className="h-3.5 w-3.5 text-indigo-400" />
                  </div>
                  <div className="mt-2 text-base font-semibold text-zinc-100">
                    {missingKeys.length > 0
                      ? `${missingKeys.length} Missing`
                      : isPendingScan
                        ? "Inspecting variables..."
                        : "All Secrets Ready"}
                  </div>
                  <div className="mt-1 text-xs text-indigo-300/80 truncate">
                    {missingKeys.join(", ") ||
                      (isPendingScan ? "Waiting for the scan" : "No required secrets pending")}
                  </div>
                </div>
              </>
            );
          })()}

          {/* Overall Readiness: the scan's verdict, overridden by what happened since. */}
          <div className="rounded-md border border-zinc-800 bg-canvas p-4">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Readiness State</span>
              {readiness.tone === "good" ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              ) : readiness.tone === "bad" ? (
                <ShieldAlert className="h-4 w-4 text-rose-400" />
              ) : (
                <ShieldAlert className="h-4 w-4 text-amber-400" />
              )}
            </div>
            <div
              data-testid="scanner-readiness-state"
              className={`mt-2 text-base font-semibold ${readiness.tone === "good"
                ? "text-emerald-400"
                : readiness.tone === "bad"
                  ? "text-rose-400"
                  : "text-amber-300"
                }`}
            >
              {readiness.title}
            </div>
            <div className="mt-1 text-xs text-zinc-400">{readiness.detail}</div>
          </div>
        </div>
      </div>

      {/* Animated 9-Stage Analyzer Pipeline DAG + Readiness Gauge & Evidence Sunburst */}
      <AnalyzerPipelineDAG
        data={analysisData}
        scanning={isScanning || isPendingScan}
        onTriggerRescan={handleManualScan}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 rounded-xl border border-zinc-800 bg-surface p-5 flex flex-col justify-between">
          <div>
            <span className="text-xs font-mono uppercase tracking-wider text-zinc-400">
              Readiness Telemetry
            </span>
            <h4 className="text-sm font-semibold text-zinc-100 mt-0.5">
              Deployment Readiness Score
            </h4>
          </div>
          {isPendingScan ? (
            <p data-testid="readiness-score-pending" className="py-10 text-center text-xs text-zinc-400">
              The score appears when the scan finishes.
            </p>
          ) : (
            <ReadinessGauge
              value={readinessScore}
              ghost={null}
            />
          )}
        </div>

        <div className="lg:col-span-8 rounded-xl border border-zinc-800 bg-surface p-5">
          <div className="mb-3">
            <span className="text-xs font-mono uppercase tracking-wider text-zinc-400">
              What the scan found
            </span>
            <h4 className="text-sm font-semibold text-zinc-100 mt-0.5">
              Multi-Channel Evidence Sunburst
            </h4>
          </div>
          <EvidenceSunburst
            data={analysisData}
          />
        </div>
      </div>

      {/* 7-Item Production Readiness Checklist */}
      {Array.isArray(report.raw_analysis?.readiness?.checklist) &&
        report.raw_analysis.readiness.checklist.length > 0 && (
          <div
            data-testid="readiness-checklist"
            className="rounded-xl border border-zinc-800 bg-surface p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="text-xs font-mono uppercase tracking-wider text-zinc-400">
                  Preflight Verification
                </span>
                <h3 className="text-base font-semibold text-zinc-100 mt-0.5">
                  Readiness Checklist
                </h3>
              </div>
              <span className="rounded-full border border-zinc-800 bg-canvas px-3 py-1 font-mono text-xs text-zinc-300">
                {
                  report.raw_analysis.readiness.checklist.filter(
                    (c) => c.status === "pass"
                  ).length
                }{" "}
                / {report.raw_analysis.readiness.checklist.length} passed
              </span>
            </div>

            {checklistActionNotice && (
              <div className="rounded-md border border-indigo-500/30 bg-indigo-950/30 px-3 py-2 text-xs text-indigo-200">
                {checklistActionNotice}
              </div>
            )}

            <div className="divide-y divide-zinc-800/80 rounded-lg border border-zinc-800 bg-canvas">
              {report.raw_analysis.readiness.checklist.map((item) => {
                const isHowToOpen = expandedHowToId === item.id;
                return (
                  <div key={item.id} className="p-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-start gap-3">
                        {item.status === "pass" ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400 mt-0.5" />
                        ) : item.status === "warn" ? (
                          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
                        ) : (
                          <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
                        )}
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-zinc-100">
                              {item.label}
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono text-xs uppercase ${item.status === "pass"
                                ? "bg-emerald-500/15 text-emerald-300"
                                : item.status === "warn"
                                  ? "bg-amber-500/15 text-amber-300"
                                  : "bg-rose-500/15 text-rose-300"
                                }`}
                            >
                              {item.status}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-zinc-400">
                            {item.explanation}
                          </p>
                        </div>
                      </div>

                      {item.action_type === "configure_secrets" && (
                        <button
                          type="button"
                          onClick={() => setSecretDrawerOpen(true)}
                          className="inline-flex items-center gap-1.5 rounded-md bg-zinc-100 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-white"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          <span>{item.action_label || "Configure secrets"}</span>
                        </button>
                      )}

                      {item.action_type === "fix_automatically" && (
                        <button
                          type="button"
                          disabled={autoFixingId === item.id}
                          onClick={async () => {
                            setAutoFixingId(item.id);
                            setChecklistActionNotice(null);
                            try {
                              await deploymentsApi.rerunRemediation(deploymentId);
                              setChecklistActionNotice(
                                `Automatic remediation queued for: ${item.label}`
                              );
                              if (onRefresh) await onRefresh();
                            } catch (err: unknown) {
                              setChecklistActionNotice(
                                err instanceof Error
                                  ? err.message
                                  : "Unable to queue automatic remediation right now."
                              );
                            } finally {
                              setAutoFixingId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          <span>
                            {autoFixingId === item.id
                              ? "Fixing..."
                              : item.action_label || "Fix automatically"}
                          </span>
                        </button>
                      )}

                      {item.action_type === "how_to_fix" && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedHowToId(isHowToOpen ? null : item.id)
                          }
                          className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-zinc-500"
                        >
                          <span>{isHowToOpen ? "Hide guide" : item.action_label || "How to fix"}</span>
                        </button>
                      )}
                    </div>

                    {isHowToOpen && item.how_to_fix && (
                      <div className="ml-7 rounded-md border border-zinc-800 bg-surface px-3 py-2 text-xs text-zinc-300">
                        {item.how_to_fix}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

      {/* Filter Tabs & Issue List */}
      <div className="rounded-xl border border-zinc-800 bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
          <div className="flex items-center gap-2">
            {(["ALL", "BLOCKER", "WARNING", "INFO"] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setFilter(tab)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-[color,background-color,border-color,opacity,transform,box-shadow] ${filter === tab
                  ? "bg-white/10 text-white shadow-sm"
                  : "text-gray-400 hover:bg-white/[0.04] hover:text-gray-200"
                  }`}
              >
                {tab}
                {tab === "BLOCKER" && report.blocking_count > 0 && (
                  <span className="ml-1.5 rounded-full bg-rose-500/20 px-1.5 py-0.2 font-mono text-xs text-rose-300">
                    {report.blocking_count}
                  </span>
                )}
              </button>
            ))}
          </div>
          <span className="text-xs text-gray-400">
            Showing {filteredIssues.length} of {report.issues.length} detected findings
          </span>
        </div>

        {/* Issue Cards */}
        <div className="mt-4 space-y-3">
          {filteredIssues.length === 0 && (
            <div className="py-12 text-center text-xs text-zinc-400">
              <CheckCircle2 className="mx-auto mb-2 h-7 w-7 text-emerald-400" />
              <div className="text-sm font-semibold text-zinc-200">
                {isPendingScan ? "Scan In Progress" : "No Issues Detected"}
              </div>
              <p className="mt-1 text-zinc-400">
                {isPendingScan
                  ? "Scanning your repository…"
                  : "All checks passed. Nothing blocks deployment."}
              </p>
            </div>
          )}

          {filteredIssues.map((issue) => (
            <motion.div
              key={issue.id}
              layout
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              onClick={() => setSelectedIssue(selectedIssue?.id === issue.id ? null : issue)}
              className={`cursor-pointer rounded-xl border p-4 transition-[color,background-color,border-color,opacity,transform,box-shadow] ${issue.deployment_blocking
                ? "border-rose-500/30 bg-rose-950/[0.08] hover:border-rose-500/50"
                : issue.severity === "warning"
                  ? "border-indigo-500/20 bg-indigo-950/[0.08] hover:border-indigo-500/40"
                  : "border-white/[0.08] bg-sunken hover:border-white/[0.15]"
                }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5">
                    {issue.deployment_blocking ? (
                      <ShieldAlert className="h-5 w-5 text-rose-400" />
                    ) : issue.severity === "warning" ? (
                      <AlertTriangle className="h-5 w-5 text-indigo-400" />
                    ) : (
                      <Info className="h-5 w-5 text-blue-400" />
                    )}
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold uppercase tracking-wider text-white">
                        {issue.id}
                      </span>
                      {issue.deployment_blocking && (
                        <span className="rounded bg-rose-500/20 px-2 py-0.5 font-mono text-xs font-semibold text-rose-300">
                          BLOCKER
                        </span>
                      )}
                      {issue.remediable_by_agent && (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-0.5 font-mono text-xs font-medium text-emerald-300">
                          <Sparkles className="h-2.5 w-2.5" />
                          AI Remediable
                        </span>
                      )}
                      {issue.component && (
                        <span className="rounded bg-white/[0.06] px-2 py-0.5 text-xs text-gray-300">
                          {issue.component}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-gray-300">{issue.message}</p>
                    {issue.target_path && (
                      <div className="mt-2 flex items-center gap-2 font-mono text-xs text-gray-400">
                        <span className="text-gray-500">Target:</span>
                        <span className="rounded bg-black/40 px-2 py-0.5 text-gray-300">
                          {issue.target_path}
                          {issue.line_number ? `:${issue.line_number}` : ""}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 text-xs text-gray-400">
                  <span>{selectedIssue?.id === issue.id ? "Hide Details" : "Details"}</span>
                  <ChevronRight
                    className={`h-4 w-4 transition-transform ${selectedIssue?.id === issue.id ? "rotate-90" : ""
                      }`}
                  />
                </div>
              </div>

              {/* Collapsible Action Drawer */}
              <AnimatePresence>
                {selectedIssue?.id === issue.id && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    className="mt-4 border-t border-white/[0.08] pt-4"
                  >
                    <div className="text-xs font-medium uppercase tracking-wider text-gray-400">
                      Recommended Remediation Steps
                    </div>
                    <ul className="mt-2 space-y-1 text-xs text-gray-300">
                      {issue.actions?.map((action, aidx) => (
                        <li key={aidx} className="flex items-center gap-2">
                          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-blue-400" />
                          {action}
                        </li>
                      ))}
                    </ul>
                    {issue.remediable_by_agent && (
                      <div className="mt-3 inline-flex items-center gap-2 rounded-lg bg-blue-950/40 border border-blue-500/30 px-3 py-2 text-xs text-blue-200">
                        <Sparkles className="h-4 w-4 text-blue-400" />
                        This blocker will be autonomously repaired by the Remediation Agent during the pipeline.
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          ))}
        </div>
      </div>

      {/* Secrets Management Drawer */}
      <AnimatePresence>
        {secretDrawerOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="w-full max-w-md rounded-xl border border-zinc-800 bg-surface p-6 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-base font-semibold text-zinc-100">
                  <KeyRound className="h-5 w-5 text-emerald-400" />
                  Add Secret Variable
                </div>
                <button
                  onClick={() => setSecretDrawerOpen(false)}
                  className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                >
                  ✕
                </button>
              </div>
              <p className="mt-1 text-xs text-zinc-400">
                Encrypted and injected into the pipeline sandbox and production container.
              </p>

              {secretSuccessMsg && (
                <div className="mt-4 rounded-md border border-emerald-500/30 bg-emerald-950/30 p-3 text-xs text-emerald-300">
                  {secretSuccessMsg}
                </div>
              )}

              {secretErrorMsg && (
                <div className="mt-4 rounded-md border border-rose-500/30 bg-rose-950/30 p-3 text-xs text-rose-300">
                  {secretErrorMsg}
                </div>
              )}

              <form onSubmit={handleSubmitSecret} className="mt-4 space-y-4">
                <div>
                  <label htmlFor="scanner-secret-key" className="block text-xs font-medium text-zinc-300">Key Name</label>
                  <input
                    id="scanner-secret-key"
                    type="text"
                    required
                    placeholder="e.g. DATABASE_URL"
                    value={secretKey}
                    onChange={(e) => setSecretKey(e.target.value.toUpperCase())}
                    className="mt-1 w-full rounded-md border border-zinc-800 bg-canvas px-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 outline-none focus:border-zinc-600"
                  />
                </div>

                <div>
                  <label htmlFor="scanner-secret-value" className="block text-xs font-medium text-zinc-300">Value</label>
                  <textarea
                    id="scanner-secret-value"
                    required
                    placeholder="postgresql://user:pass@localhost:5432/db"
                    value={secretValue}
                    onChange={(e) => setSecretValue(e.target.value)}
                    rows={3}
                    className="mt-1 w-full rounded-md border border-zinc-800 bg-canvas px-3 py-2 text-sm font-mono text-zinc-100 placeholder-zinc-500 outline-none focus:border-zinc-600"
                  />
                </div>

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setSecretDrawerOpen(false)}
                    className="rounded-md border border-zinc-800 px-4 py-2 text-xs font-medium text-zinc-400 hover:bg-zinc-900"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingSecret}
                    className="rounded-md bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-50"
                  >
                    {submittingSecret ? "Encrypting & Storing..." : "Save Secret"}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

