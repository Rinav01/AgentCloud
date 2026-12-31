"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import {
  ExternalLink,
  Copy,
  Check,
  Play,
  Square,
  RotateCw,
  History,
  Activity,
  Cpu,
  HardDrive,
  ShieldCheck,
  Search,
  Filter,
  Terminal,
  Globe,
  Radio,
  ChevronDown,
  ChevronUp,
  Layers,
} from "lucide-react";
import { DeploymentRecord, DeploymentState } from "@/lib/api/types";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { ApiError } from "@/lib/api/client";
import {
  useDeploymentLogsQuery,
  useSandboxTelemetryQueries,
} from "@/lib/hooks/useDeploymentQueries";
import {
  DEPLOY_STAGES,
  DeploymentStageRail,
  DeploymentWaterfall,
  VerifiedLiveAppCard,
  type LiveStackCardItem,
} from "@/components/services/DeploymentOrchestrationView";
import { deployedBranchLabel } from "@/lib/deployment/revision";
import { useCelebrateOnce } from "@/lib/deployment/useCelebrateOnce";
import { describeDeploymentState } from "@/lib/deployment/stateCopy";
import { detectedPort } from "@/lib/deployment/projectRecord";
import { cpuLabel, healthLabel, memoryLabel } from "@/lib/deployment/runtimeStats";

interface FinalDeploymentViewProps {
  deploymentId: string;
  deployment?: DeploymentRecord | null;
  onRefresh?: () => void;
  /** Set false where the page already shows its own live card (the Live tab). */
  showLiveCard?: boolean;
  /**
   * What to show. Each tab owns one job, so each shows only its part:
   * - "full": everything (pipeline history, live card, runtime card, runtime log).
   * - "pipeline": pipeline history and the runtime log (Pipeline & Logs tab).
   * - "runtime": health, usage and Stop/Redeploy, without a second title or address (Live tab).
   * - "summary": only the live card and links.
   */
  variant?: "full" | "summary" | "pipeline" | "runtime";
}

export default function FinalDeploymentView({
  deploymentId,
  deployment,
  onRefresh,
  showLiveCard = true,
  variant = "full",
}: FinalDeploymentViewProps) {
  const isSummary = variant === "summary";
  const showPipelineHistory = variant === "full" || variant === "pipeline";
  const showRuntimeCard = variant === "full" || variant === "runtime";
  // The runtime card's own title, address and Open button; the Live tab's hero already has them.
  const showRuntimeHeader = variant === "full";
  const showRuntimeLog = variant === "full" || variant === "pipeline";
  const showLive = showLiveCard && (variant === "full" || variant === "summary");
  const isLiveState =
    deployment?.state === "RUNNING" || deployment?.state === "LIVE";
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [isRunning, setIsRunning] = useState(isLiveState);
  const [isActionPending, setIsActionPending] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [logLevelFilter, setLogLevelFilter] = useState<"ALL" | "INFO" | "WARN" | "ERROR">("ALL");
  const [searchFilter, setSearchFilter] = useState("");
  const [streamActive, setStreamActive] = useState(true);
  const [showPipelineDetails, setShowPipelineDetails] = useState(false);
  const terminalRef = useRef<HTMLDivElement>(null);

  const logsQuery = useDeploymentLogsQuery(deploymentId, {
    tail: 500,
    // Variants without the runtime log don't fetch it.
    enabled: Boolean(deploymentId) && showRuntimeLog,
    pollIntervalMs: streamActive && showRuntimeLog ? 5000 : false,
  });
  const fetchedLogsText = typeof logsQuery.data === "string" ? logsQuery.data : "";

  const prevDeploymentStateRef = useRef(deployment?.state);
  useEffect(() => {
    if (prevDeploymentStateRef.current === deployment?.state) return;
    prevDeploymentStateRef.current = deployment?.state;
    const next = deployment?.state === "RUNNING" || deployment?.state === "LIVE";
    const t = setTimeout(() => setIsRunning(next), 0);
    return () => clearTimeout(t);
  }, [deployment?.state]);

  const appSlug =
    deployment?.slug ||
    deployment?.repository?.name?.toLowerCase().replace(/_/g, "-") ||
    deploymentId.slice(0, 8);

  const appUrl = isLiveState ? deployment?.url || "" : "";
  const celebrate = useCelebrateOnce(deployment?.id || deploymentId, showLive && isLiveState);

  // Only an ID the runtime reported; never one derived from the project name.
  const containerId =
    deployment?.deployment_handle?.container_id ||
    (isLiveState ? "Not reported" : "Pending allocation");

  const getStageIndex = (state?: DeploymentState): number => {
    switch (state) {
      case "QUEUED":
      case "CLONING":
        return 0;
      case "INSTALLING":
      case "SCANNING":
      case "SCAN_COMPLETED":
        return 1;
      case "CONFIGURATION_READY":
      case "REMEDIATION_REQUIRED":
      case "REMEDIATING":
      case "AWAITING_APPROVAL":
      case "AWAITING_SECRETS":
        return 2;
      case "SANDBOX_PROVISIONING":
      case "BUILDING":
      case "TESTING":
      case "RE_TESTING":
        return 3;
      case "PASSED":
        return 4;
      case "DEPLOYING":
      case "HEALTH_CHECKING":
        return 5;
      case "RUNNING":
      case "LIVE":
        return 6;
      default:
        return 0;
    }
  };

  const activeStageIdx = getStageIndex(deployment?.state);

  const host = appUrl ? appUrl.replace(/^https?:\/\//, "") : "pending";
  const sbxId = deployment?.sandbox_id;
  const shouldPollSandboxMetrics = Boolean(
    sbxId && sbxId.startsWith("sbx-cnt-") && !isLiveState
  );
  const { metricsQuery: sandboxMetricsQuery } = useSandboxTelemetryQueries(
    sbxId,
    shouldPollSandboxMetrics,
    { pollIntervalMs: 4000 }
  );
  // null = no reading. Shown as "No data yet", never as 0% with "Normal load".
  const { liveCpu, liveMemMb } = useMemo(() => {
    const res = sandboxMetricsQuery.data;
    if (Array.isArray(res) && res.length > 0) {
      const latest = res[res.length - 1] as { cpu?: number; mem_mb?: number };
      return {
        liveCpu: typeof latest.cpu === "number" ? latest.cpu : null,
        liveMemMb: typeof latest.mem_mb === "number" ? latest.mem_mb : null,
      };
    }
    return { liveCpu: null, liveMemMb: null };
  }, [sandboxMetricsQuery.data]);
  const runtimeLogs = useMemo(() => {
    const fallbackTime = "00:00:00";
    const entries: Array<{
      id: number;
      level: "INFO" | "WARN" | "ERROR";
      text: string;
      time: string;
    }> = [];

    if (deployment?.events && deployment.events.length > 0) {
      deployment.events.forEach((ev) => {
        entries.push({
          id: entries.length + 1,
          level: (ev.status === "ERROR" || ev.status === "FAILED"
            ? "ERROR"
            : ev.status === "WARNING"
            ? "WARN"
            : "INFO") as "INFO" | "WARN" | "ERROR",
          text: `[${ev.stage || "PIPELINE"}] ${ev.message || ev.status || "Pipeline event logged"}`,
          time: ev.timestamp
            ? new Date(ev.timestamp as string).toLocaleTimeString()
            : fallbackTime,
        });
      });
    } else {
      entries.push({
        id: entries.length + 1,
        level: "INFO",
        text: "Your app started and its web address is ready",
        time: fallbackTime,
      });
    }

    entries.push({
      id: entries.length + 1,
      level: "INFO",
      text: `Traefik router registered rule: Host(\`${host}\`)`,
      time: fallbackTime,
    });

    if (fetchedLogsText.trim()) {
      const logLines = fetchedLogsText
        .split("\n")
        .map((ln) => ln.replace(/\x1b\[[0-9;]*m/g, "").trim())
        .filter(Boolean);

      logLines.forEach((ln) => {
        const tsMatch = ln.match(/^(\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?)\s+(.*)$/);
        const parsedTime = tsMatch ? tsMatch[1] : fallbackTime;
        const msg = tsMatch ? tsMatch[2] : ln;
        const upper = msg.toUpperCase();
        entries.push({
          id: entries.length + 1,
          level: upper.includes("ERROR") || upper.includes("FAIL")
            ? "ERROR"
            : upper.includes("WARN")
              ? "WARN"
              : "INFO",
          text: msg,
          time: parsedTime,
        });
      });
    } else if (deployment?.last_test_result?.stdout) {
      const stdoutLines = deployment.last_test_result.stdout
        .split("\n")
        .map((ln) => ln.replace(/\x1b\[[0-9;]*m/g, "").trim())
        .filter(Boolean)
        .slice(-25);

      stdoutLines.forEach((ln) => {
        const tsMatch = ln.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s+(.*)$/);
        const parsedTime = tsMatch
          ? new Date(tsMatch[1]).toLocaleTimeString()
          : fallbackTime;
        const msg = tsMatch ? tsMatch[2] : ln;
        entries.push({
          id: entries.length + 1,
          level: msg.includes("ERROR") || msg.includes("Error") ? "ERROR" : "INFO",
          text: msg,
          time: parsedTime,
        });
      });
    } else {
      entries.push({
        id: entries.length + 1,
        level: "INFO",
        text: `Monitoring started for ${deployment?.repository?.full_name || deploymentId}`,
        time: fallbackTime,
      });
    }

    return entries;
  }, [deployment, deploymentId, host, fetchedLogsText]);

  useEffect(() => {
    if (terminalRef.current) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
    }
  }, [runtimeLogs]);

  const handleCopyUrl = () => {
    navigator.clipboard.writeText(appUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  };

  const handleToggleState = async () => {
    if (!deployment) return;
    setIsActionPending(true);
    setActionFeedback(null);
    try {
      if (isRunning) {
        await deploymentsApi.stop(deploymentId);
        setIsRunning(false);
      } else {
        await deploymentsApi.start(deploymentId);
        setIsRunning(true);
      }
      if (onRefresh) onRefresh();
    } catch (err) {
      if (!isRunning && err instanceof ApiError && err.status === 409) {
        setIsRunning(true);
        setActionFeedback("Container is already running; status synced.");
        if (onRefresh) onRefresh();
        return;
      }
      setActionFeedback(
        err instanceof Error ? err.message : "Failed to update container state"
      );
    } finally {
      setIsActionPending(false);
    }
  };

  const handleRedeploy = async () => {
    setIsActionPending(true);
    setActionFeedback(null);
    try {
      await deploymentsApi.redeploy(deploymentId);
      setActionFeedback("Redeployment queued against the latest git revision.");
      if (onRefresh) onRefresh();
    } catch (err: unknown) {
      setActionFeedback(
        `Redeploy failed: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setIsActionPending(false);
    }
  };

  const filteredLogs = runtimeLogs.filter((log) => {
    if (logLevelFilter !== "ALL" && log.level !== logLevelFilter) return false;
    if (searchFilter && !log.text.toLowerCase().includes(searchFilter.toLowerCase())) return false;
    return true;
  });

  const rawAnalysis = deployment?.scan_report?.raw_analysis as
    | {
        repository_type?: string;
        application_type?: string;
        languages?: string[];
        components?: Array<{
          type?: string;
          root?: string;
          framework?: string;
          language?: string;
          package_manager?: string;
          start_command?: string;
          port?: number;
          confidence?: number;
          evidence?: Array<{ signal?: string; value?: string; source?: string }>;
        }>;
        database?: {
          detected?: boolean;
          engine?: string;
          engine_display?: string;
          type?: string;
          orm?: string;
          orm_display?: string;
          evidence?: string[];
        };
        infrastructure?: {
          dockerfile_detected?: boolean;
          dockerfile_status?: string;
          compose_detected?: boolean;
          compose_status?: string;
        };
        environment?: {
          required_variables?: Array<{ key?: string } | string>;
          missing_secrets?: string[];
        };
      }
    | undefined;

  const components = rawAnalysis?.components || [];
  const dbInfo = rawAnalysis?.database;

  const activePort = detectedPort(deployment) || 0;

  // Only what the health check reported; never a made-up "200 OK".
  const reportedProbe = deployment?.last_test_result?.probe_status;
  const probeStatus = reportedProbe ? reportedProbe.replace(/^HTTP\s+/i, "") : null;

  const probeLatencyMs =
    deployment?.last_test_result?.probe_latency_ms ?? null;

  const health = healthLabel({
    handleStatus: deployment?.deployment_handle?.health_status,
    probeStatus,
    isLive: isLiveState,
  });
  const cpu = cpuLabel(liveCpu);
  const memory = memoryLabel(liveMemMb);

  const readinessScore = deployment?.scan_report
    ? deployment.scan_report.blocking_count === 0 &&
      deployment.scan_report.warning_count === 0
      ? 100
      : Math.max(
          10,
          Math.min(
            99,
            100 -
              (deployment.scan_report.blocking_count || 0) * 20 -
              (deployment.scan_report.warning_count || 0) * 10
          )
        )
    : 0;

  const stackCards: LiveStackCardItem[] | undefined = rawAnalysis
    ? (() => {
        const cards: LiveStackCardItem[] = [];

        // 1. Add every component detected by the Repo Scanner
        components.forEach((comp) => {
          const compType = comp.type
            ? `${comp.type.charAt(0).toUpperCase()}${comp.type.slice(1)} Component`
            : "Detected Component";
          const rootSuffix = comp.root ? ` (${comp.root})` : "";
          const badgePort = comp.port || activePort;
          const badgeName = (comp.framework || comp.language || "app").toLowerCase();
          const evidenceSummary = Array.isArray(comp.evidence)
            ? comp.evidence
                .map((e) => `${e.signal}:${e.value}`)
                .slice(0, 3)
                .join(" · ")
            : "";

          cards.push({
            category: `${compType}${rootSuffix}`,
            badge: `● ${badgeName}${badgePort ? `:${badgePort}` : ""}`,
            title: `${comp.framework || comp.language || "Service"}${
              comp.language ? ` · ${comp.language}` : ""
            }${comp.package_manager ? ` (${comp.package_manager})` : ""}`,
            subtitle:
              [
                comp.start_command ? `start: ${comp.start_command}` : null,
                evidenceSummary || null,
              ]
                .filter(Boolean)
                .join(" · ") ||
              (typeof comp.confidence === "number" && comp.confidence > 0
                ? `Confidence: ${Math.round(comp.confidence * 100)}%`
                : "Detected from your code"),
            fillClass: "w-3/4",
          });
        });

        // 2. Add Database card directly from Repo Scanner `raw_analysis.database`
        if (dbInfo) {
          const engineName =
            dbInfo.engine_display || dbInfo.engine || dbInfo.type || "Database";
          const ormName = dbInfo.orm_display || dbInfo.orm;
          cards.push({
            category: "Database Binding",
            badge: dbInfo.detected
              ? `● ${dbInfo.engine || engineName}${ormName ? ` · ${ormName.toLowerCase()}` : ""}`
              : "● none",
            title: dbInfo.detected
              ? `${engineName}${ormName ? ` + ${ormName}` : ""}`
              : "No Database Detected",
            subtitle:
              Array.isArray(dbInfo.evidence) && dbInfo.evidence.length > 0
                ? dbInfo.evidence.join(" · ")
                : dbInfo.detected
                ? "Detected from your code"
                : "Stateless repository",
            fillClass: "w-2/3",
          });
        }

        // 3. If fewer than 3 cards (e.g. single backend repo with no frontend), add Scanner Environment & Infrastructure card
        if (cards.length < 3) {
          const reqVars = rawAnalysis.environment?.required_variables || [];
          const varKeys = reqVars
            .map((v) => (typeof v === "string" ? v : v.key))
            .filter(Boolean);
          const appType = rawAnalysis.application_type || "service";
          const repoType = rawAnalysis.repository_type || "single_project";
          cards.push({
            category: "Scanner Env & Topology",
            badge: `● ${varKeys.length} env vars`,
            title: `${appType} (${repoType}) · ${(rawAnalysis.languages || []).join(", ")}`,
            subtitle:
              varKeys.length > 0
                ? `Vars: ${varKeys.slice(0, 5).join(", ")}${
                    varKeys.length > 5 ? ` (+${varKeys.length - 5} more)` : ""
                  }`
                : `Dockerfile: ${rawAnalysis.infrastructure?.dockerfile_status || "n/a"}`,
            fillClass: "w-1/2",
          });
        }

        return cards;
      })()
    : undefined;

  const isDeployedState =
    deployment?.state === "RUNNING" || deployment?.state === "LIVE";

  return (
    <div className="space-y-6">
      {/* For deployed projects: Pipeline Rail & Waterfall is collapsed behind a separate button */}
      {showPipelineHistory && (isDeployedState ? (
        <div className="rounded-xl border border-line bg-surface overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-zinc-950/40">
            <div className="flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                <Check className="h-4 w-4" />
              </span>
              <div>
                <h4 className="text-xs font-semibold text-zinc-100">
                  Deployment Pipeline Completed
                </h4>
                <p className="text-xs font-mono text-zinc-400">
                  All stages passed · Readiness {readinessScore}/100 · {activePort ? `Port ${activePort}` : "Port not reported"}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowPipelineDetails((prev) => !prev)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-mono text-zinc-300 transition-colors hover:border-zinc-600 hover:text-white"
            >
              <Layers className="h-3.5 w-3.5 text-zinc-400" />
              <span>
                {showPipelineDetails
                  ? "Hide Pipeline Details"
                  : "View Deployment Pipeline (7 Stages)"}
              </span>
              {showPipelineDetails ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>

          {showPipelineDetails && (
            <div className="p-6 pt-4 border-t border-zinc-800 space-y-5 animate-in fade-in duration-200">
              <DeploymentStageRail
                activeIdx={activeStageIdx}
                port={activePort}
                readinessScore={readinessScore}
              />
              <div className="pt-3 border-t border-zinc-800">
                <DeploymentWaterfall activeIdx={activeStageIdx} />
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Uncompleted / in-flight deployment: Compact summary header with expandable 7-stage waterfall */
        <div className="rounded-xl border border-zinc-800 bg-surface overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:px-6">
            <div>
              <span className="text-xs font-mono uppercase tracking-wider text-zinc-400">
                Verification Milestones
              </span>
              <h3 className="mt-0.5 text-sm font-semibold text-zinc-100">
                <span
                  className={
                    deployment?.state === "AWAITING_SECRETS" ||
                    deployment?.state === "AWAITING_APPROVAL"
                      ? "text-indigo-300"
                      : "text-zinc-100"
                  }
                >
                  {activeStageIdx === DEPLOY_STAGES.length - 1
                    ? "All 7 verification gates passed"
                    : deployment?.state === "AWAITING_SECRETS"
                      ? "Paused: Waiting for Missing Secrets (Settings & Secrets)"
                      : deployment?.state === "AWAITING_APPROVAL"
                        ? "Paused: Awaiting Sign-Off Gate Approval"
                        : `Milestone ${activeStageIdx + 1} of 7 · ${DEPLOY_STAGES[activeStageIdx].label}`}
                </span>
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setShowPipelineDetails((prev) => !prev)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 text-xs font-mono text-zinc-300 transition-colors hover:border-zinc-600 hover:text-white cursor-pointer"
            >
              <Layers className="h-3.5 w-3.5 text-zinc-400" />
              <span>
                {showPipelineDetails ? "Hide Stage Timing" : "Stage Timing Waterfall"}
              </span>
              {showPipelineDetails ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
          {showPipelineDetails && (
            <div className="space-y-5 border-t border-zinc-800 p-4 sm:p-6">
              <DeploymentStageRail
                activeIdx={activeStageIdx}
                port={activePort}
                readinessScore={readinessScore}
              />
              <div className="border-t border-zinc-800 pt-3">
                <DeploymentWaterfall activeIdx={activeStageIdx} />
              </div>
            </div>
          )}
        </div>
      ))}

      {/* Verified Live Application Card (only when health check passed / LIVE) */}
      {showLive && isLiveState && appUrl && (
        <VerifiedLiveAppCard
          url={appUrl}
          displayUrl={health.tone === "good" ? `${appUrl} (Health Verified)` : appUrl}
          repoName={deployment?.repository?.full_name || "Repository"}
          branch={deployedBranchLabel(deployment)}
          score={readinessScore}
          port={activePort || null}
          probeStatus={probeStatus}
          probeLatencyMs={probeLatencyMs}
          stackCards={stackCards}
          celebrate={celebrate}
        />
      )}

      {isSummary && isLiveState && (
        <p className="text-xs text-zinc-400" data-testid="live-summary-links">
          Logs, restart and stop controls are on{" "}
          <Link href={`/projects/${deploymentId}/deploy`} className="text-zinc-200 underline underline-offset-4 hover:text-white">
            Pipeline &amp; Logs
          </Link>
          . Runtime details are on{" "}
          <Link href={`/projects/${deploymentId}/live`} className="text-zinc-200 underline underline-offset-4 hover:text-white">
            Live
          </Link>
          .
        </p>
      )}

      {/* Production Live URL Card */}
      {showRuntimeCard && (
      <div data-testid="runtime-card" className="relative overflow-hidden rounded-xl border border-zinc-800 bg-surface p-4 sm:p-6">
        {showRuntimeHeader && (
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3 min-w-0">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <Globe className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold text-zinc-100 sm:text-xl">
                  Live Production Deployment
                </h2>
                <span className="flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                  {isRunning ? "Running" : describeDeploymentState(deployment?.state).badgeLabel}
                </span>
                <span className="rounded-full border border-zinc-800 bg-canvas px-2.5 py-0.5 font-mono text-xs text-zinc-400">
                  {health.tone === "good"
                    ? "Health check passed"
                    : health.tone === "bad"
                      ? "Health check failing"
                      : "Awaiting health check"}
                </span>
              </div>
              {isLiveState && appUrl ? (
                <div className="mt-2 flex flex-wrap items-center gap-2.5">
                  <span className="break-all font-mono text-sm text-emerald-400 underline underline-offset-4">
                    {appUrl}
                  </span>
                  <button
                    onClick={handleCopyUrl}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white cursor-pointer"
                  >
                    {copiedUrl ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                    {copiedUrl ? "Copied" : "Copy"}
                  </button>
                </div>
              ) : (
                <p className="mt-2 text-xs font-mono text-zinc-400">
                  Live URL is issued only after build, deployment, and HTTP 2xx health checks pass.
                </p>
              )}
            </div>
          </div>

          {isLiveState && appUrl && (
            <div className="flex items-center gap-3 shrink-0">
              <a
                href={appUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition-[color,background-color,transform] duration-150 hover:bg-indigo-400 active:scale-[0.97] sm:w-auto"
              >
                <span>Open Application</span>
                <ExternalLink className="h-4 w-4" />
              </a>
            </div>
          )}
        </div>
        )}
        {actionFeedback && (
          <div className="mt-4 rounded-md border border-zinc-700 bg-zinc-900/70 px-3 py-2 text-xs font-mono text-zinc-200">
            {actionFeedback}
          </div>
        )}

        {/* Telemetry Metrics Grid */}
        <div className={`${showRuntimeHeader ? "mt-6" : ""} grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4`}>
          <div className="rounded-md border border-zinc-800 bg-canvas p-4">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Container ID</span>
              <HardDrive className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="mt-2 font-mono text-sm font-semibold text-zinc-100 truncate">
              {containerId}
            </div>
            <div className="mt-1 flex items-center justify-between text-xs text-gray-500">
              <span>Docker rootless runtime</span>
              <Link href="/metrics" className="text-xs text-blue-400 hover:underline">
                Live Telemetry →
              </Link>
            </div>
          </div>

          <div className="rounded-md border border-zinc-800 bg-canvas p-4">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Health Status</span>
              <ShieldCheck
                className={`h-4 w-4 ${health.tone === "good" ? "text-emerald-400" : health.tone === "bad" ? "text-rose-400" : "text-zinc-500"}`}
              />
            </div>
            <div
              data-testid="live-health-status"
              className={`mt-2 text-sm font-semibold ${health.tone === "good" ? "text-emerald-400" : health.tone === "bad" ? "text-rose-400" : "text-zinc-300"}`}
            >
              {health.title}
            </div>
            <div className="mt-1 text-xs text-zinc-400">{health.detail}</div>
          </div>

          <div className="rounded-md border border-zinc-800 bg-canvas p-4">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>CPU Usage</span>
              <Cpu className="h-4 w-4 text-indigo-400" />
            </div>
            <div data-testid="live-cpu-usage" className="mt-2 text-sm font-semibold text-zinc-100 tabular-nums">
              {cpu.value}
            </div>
            <div className="mt-1 text-xs text-zinc-400">{cpu.caption}</div>
          </div>

          <div className="rounded-md border border-zinc-800 bg-canvas p-4">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Memory Usage</span>
              <Activity className="h-4 w-4 text-blue-400" />
            </div>
            <div data-testid="live-memory-usage" className="mt-2 text-sm font-semibold text-zinc-100 tabular-nums">
              {memory.value}
            </div>
            <div className="mt-1 text-xs text-zinc-400">{memory.caption}</div>
          </div>
        </div>

        {/* Operational Controls Bar */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-zinc-800 pt-4">
          <div className="text-xs text-zinc-400">
            Stop the app, or redeploy the latest version of your code.
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={handleToggleState}
              disabled={isActionPending || !deployment}
              className={`inline-flex items-center gap-1.5 rounded-md border px-3.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 cursor-pointer ${isRunning
                  ? "border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20"
                  : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                }`}
            >
              {isRunning ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {isRunning ? "Stop Container" : "Start Container"}
            </button>

            <button
              onClick={handleRedeploy}
              disabled={isActionPending}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 hover:text-white"
            >
              <RotateCw className="h-3.5 w-3.5" />
              Redeploy Latest
            </button>
          </div>
        </div>
      </div>
      )}

      {/* Streaming Runtime Logs Viewer */}
      {showRuntimeLog && (
      <div className="overflow-hidden rounded-xl border border-line bg-canvas">
        <div className="flex flex-col gap-3 border-b border-line bg-surface px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-2 font-mono text-xs text-zinc-200">
              <Terminal className="h-4 w-4 text-emerald-400" />
              Container Runtime Log Stream
            </span>
            <span className="flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-300">
              <Radio className="h-3 w-3 animate-pulse" /> Live Feed
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <div className="flex items-center gap-1 rounded-md border border-zinc-800 bg-canvas p-0.5 text-xs">
              {(["ALL", "INFO", "WARN", "ERROR"] as const).map((lvl) => (
                <button
                  key={lvl}
                  onClick={() => setLogLevelFilter(lvl)}
                  className={`rounded px-2 py-0.5 font-mono text-xs ${logLevelFilter === lvl
                      ? "bg-zinc-800 text-zinc-100"
                      : "text-zinc-400 hover:text-zinc-300"
                    }`}
                >
                  {lvl}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-400" />
              <input
                aria-label="Search runtime logs"
                type="text"
                placeholder="Search runtime logs..."
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                className="rounded-md border border-zinc-800 bg-canvas pl-8 pr-3 py-1 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-zinc-600"
              />
            </div>

            <button
              onClick={() => setStreamActive(!streamActive)}
              className="rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
            >
              {streamActive ? "Pause" : "Resume"}
            </button>
          </div>
        </div>

        {/* Runtime Logs Stream Body */}
        <div
          ref={terminalRef}
          className="h-[360px] overflow-y-auto p-4 font-mono text-xs leading-relaxed text-gray-300"
        >
          {filteredLogs.map((log) => (
            <div key={log.id} className="py-0.5">
              <span className="pr-3 text-gray-600 select-none">{log.time}</span>
              <span
                className={`font-semibold mr-2 ${log.level === "ERROR"
                    ? "text-rose-400"
                    : log.level === "WARN"
                      ? "text-indigo-400"
                      : "text-emerald-400"
                  }`}
              >
                [{log.level}]
              </span>
              <span>{log.text}</span>
            </div>
          ))}
        </div>
      </div>
      )}
    </div>
  );
}

