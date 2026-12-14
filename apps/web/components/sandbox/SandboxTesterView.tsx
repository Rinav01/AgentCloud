"use client";

import {
  Activity,
  CheckCircle2,
  XCircle,
  RotateCw,
  Server,
  Zap,
  ShieldAlert,
} from "lucide-react";
import { TestResult, DeploymentState } from "@/lib/api/types";
import AnsiTerminal from "@/components/sandbox/AnsiTerminal";
import SandboxEnclaveGraphic from "@/components/graphics/SandboxEnclaveGraphic";
import {
  LiveMetricChart,
  LifecycleRibbon,
  IsolationShieldCard,
  ProcessBubblesCard,
} from "@/components/services/SandboxVitalsDashboard";
import type {
  SandboxMetricSample,
  SecurityIsolationControl,
} from "@/lib/services/serviceSimStore";
import { useEffect, useState } from "react";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { servicesApi } from "@/lib/api/servicesApi";
import { hasAuthToken } from "@/lib/api/client";
import type { ProcessBubbleInput } from "@/lib/services/svgChartUtils";

interface SandboxTesterViewProps {
  deploymentId: string;
  sandboxId?: string | null;
  detectedPort?: number | null;
  pipelineState?: DeploymentState;
  testResult?: TestResult | null;
  logs?: string[];
  onRerunTests?: () => void;
}

export default function SandboxTesterView({
  deploymentId,
  sandboxId,
  detectedPort,
  pipelineState = "TESTING",
  testResult,
  logs = [],
  onRerunTests,
}: SandboxTesterViewProps) {
  const effectiveSandboxId = sandboxId || "Pending sandbox allocation";
  const [liveSamples, setLiveSamples] = useState<SandboxMetricSample[]>([]);
  const [liveProcesses, setLiveProcesses] = useState<ProcessBubbleInput[]>([]);
  const [liveSecurity, setLiveSecurity] = useState<SecurityIsolationControl[]>([]);
  const [liveLogs, setLiveLogs] = useState<string[]>([]);
  const [fetchedDeploymentLogs, setFetchedDeploymentLogs] = useState<string[]>([]);

  useEffect(() => {
    if (!deploymentId) return;
    let cancelled = false;

    const loadDeploymentLogs = () => {
      if (!hasAuthToken()) return;
      deploymentsApi
        .getLogs(deploymentId, 500)
        .then((text) => {
          if (cancelled || typeof text !== "string" || !text.trim()) return;
          const lines = text
            .split("\n")
            .map((l) => l.trimEnd())
            .filter(Boolean);
          if (lines.length > 0) {
            setFetchedDeploymentLogs(lines);
          }
        })
        .catch(() => {});
    };

    loadDeploymentLogs();
    const isActive = [
      "QUEUED",
      "CLONING",
      "INSTALLING",
      "SCANNING",
      "REMEDIATING",
      "BUILDING",
      "TESTING",
      "DEPLOYING",
      "HEALTH_CHECKING",
    ].includes(pipelineState);
    if (!isActive) {
      return () => {
        cancelled = true;
      };
    }
    const timer = setInterval(loadDeploymentLogs, 3500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [deploymentId, pipelineState]);

  useEffect(() => {
    // Only poll /sandboxes/{sandboxId} for SandboxManager containers (sbx-cnt-*), not ephemeral workspaces
    const isRealSandbox = Boolean(
      sandboxId &&
      sandboxId.startsWith("sbx-cnt-") &&
      ["CLONING", "INSTALLING", "SCANNING", "REMEDIATING", "BUILDING", "TESTING"].includes(
        pipelineState
      )
    );
    if (!isRealSandbox || !sandboxId) return;
    let cancelled = false;
    const targetId = sandboxId;

    const fetchTelemetry = () => {
      if (!hasAuthToken()) return;
      servicesApi
        .getSandboxMetrics(targetId, true, 50)
        .then((res) => {
          if (cancelled) return;
          if (Array.isArray(res) && res.length > 0) {
            setLiveSamples(res);
          }
        })
        .catch(() => { });

      servicesApi
        .getSandboxProcesses(targetId)
        .then((res) => {
          if (cancelled) return;
          const list = Array.isArray(res) ? res : res?.processes;
          if (Array.isArray(list) && list.length > 0) {
            setLiveProcesses(list);
          }
        })
        .catch(() => { });

      servicesApi
        .getSandboxSecurity(targetId)
        .then((res) => {
          if (cancelled) return;
          if (Array.isArray(res?.controls) && res.controls.length > 0) {
            setLiveSecurity(res.controls);
          }
        })
        .catch(() => { });

      servicesApi
        .getSandboxLogs(targetId, 80)
        .then((res) => {
          if (cancelled) return;
          const list = Array.isArray(res) ? res : res?.logs;
          if (Array.isArray(list) && list.length > 0) {
            setLiveLogs(
              list.map((item) =>
                typeof item === "string"
                  ? item
                  : item.message || JSON.stringify(item)
              )
            );
          }
        })
        .catch(() => { });
    };

    fetchTelemetry();
    const timer = setInterval(fetchTelemetry, 3500);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [deploymentId, sandboxId]);

  const activePort = testResult?.port || detectedPort || 8000;
  const isHealthyState =
    pipelineState === "PASSED" ||
    pipelineState === "LIVE" ||
    pipelineState === "RUNNING" ||
    Boolean(testResult?.passed);

  const isInFlightVerification = [
    "QUEUED",
    "CLONING",
    "INSTALLING",
    "SCANNING",
    "SANDBOX_PROVISIONING",
    "BUILDING",
    "TESTING",
    "RE_TESTING",
    "REMEDIATING",
    "DEPLOYING",
    "HEALTH_CHECKING",
  ].includes(pipelineState);

  const isFailedState =
    pipelineState === "FAILED" ||
    pipelineState === "ERROR" ||
    (!isInFlightVerification && Boolean(testResult && !testResult.passed));

  const result: TestResult = testResult || {
    passed: isHealthyState,
    exit_code: pipelineState === "FAILED" ? 1 : 0,
    stdout: isHealthyState
      ? "Container image built and verified in ephemeral sandbox. Health probes succeeded."
      : `Pipeline state: ${pipelineState}. Verification pending.`,
    stderr: "",
    duration_ms: 0,
    test_suite: "Automated Container Sandbox Verification",
    port: activePort,
    error_summary:
      pipelineState === "FAILED"
        ? `Container health check failed on port ${activePort}`
        : null,
  };

  const probeHealthy =
    result.probe_status_code != null
      ? result.probe_status_code >= 200 && result.probe_status_code < 400
      : result.passed;
  const probeStatusLabel =
    result.probe_status ||
    (probeHealthy
      ? "HTTP 200 OK"
      : pipelineState === "FAILED"
        ? "HTTP Probe Failed"
        : "Awaiting Verification");
  const probeTargetLabel = result.probe_target || "GET /healthz";
  const probeLatencyLabel =
    result.probe_latency_ms != null
      ? `${result.probe_latency_ms}ms latency`
      : probeHealthy
        ? "Verified"
        : "Pending";
  const bindAddressLabel =
    result.bind_address || `0.0.0.0:${result.port || activePort}`;

  const stdoutLines =
    testResult?.stdout
      ?.split("\n")
      .map((l) => l.trim())
      .filter(Boolean) || [];

  const combinedLogs = Array.from(
    new Set([...fetchedDeploymentLogs, ...logs, ...liveLogs].filter(Boolean))
  );

  const terminalLogs =
    combinedLogs.length > 0
      ? combinedLogs
      : stdoutLines.length > 0
        ? stdoutLines
        : [
          "[SANDBOX:INIT] Spawning isolated ephemeral container sandbox...",
          `[SANDBOX:CONTAINER] ID: ${effectiveSandboxId} bound to network bridge`,
          `[PIPELINE:STATE] Active state: ${pipelineState}`,
          "[PROBE:HEALTH] Waiting for container health probe telemetry...",
        ];

  return (
    <div className="space-y-4">
      {/* Sandbox Header & Metrics */}
      <div className="rounded-xl border border-[#24262f] bg-[#111216] p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
              <Server className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[15px] font-semibold text-zinc-100">
                  Sandbox Tester
                </h2>
                <span className="rounded-full border border-blue-500/30 bg-blue-500/10 px-2.5 py-0.5 font-mono text-[11px] text-blue-300">
                  512 MB Cgroup Enclave
                </span>
                <span className="rounded-full border border-[#24262f] bg-[#09090b] px-2.5 py-0.5 font-mono text-[11px] text-zinc-300 tabular-nums">
                  Port {result.port || activePort}
                </span>
                <span className="rounded border border-zinc-800/80 bg-zinc-900/70 px-2 py-0.5 font-mono text-[11px] text-zinc-400">
                  {effectiveSandboxId}
                </span>
              </div>
              <p className="mt-1 text-xs text-zinc-400">
                {result.test_suite ||
                  "Builds your container and verifies real HTTP health probes before allowing production traffic."}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onRerunTests && (
              <button
                type="button"
                onClick={onRerunTests}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-800 hover:text-white"
              >
                <RotateCw className="h-3.5 w-3.5" />
                <span>Rerun Test Suite</span>
              </button>
            )}
          </div>
        </div>

        {/* Verification Checkpoints */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {/* Health Probe Monitor */}
          <div className="rounded-md border border-[#24262f] bg-[#09090b] p-3.5">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>HTTP Health Probe</span>
              <Activity
                className={`h-3.5 w-3.5 ${probeHealthy ? "text-emerald-500" : "text-indigo-500"
                  }`}
              />
            </div>
            <div className="mt-1.5 flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <span
                className={`h-2 w-2 rounded-full ${probeHealthy ? "bg-emerald-500" : "bg-indigo-500"
                  }`}
              />
              <span>{probeStatusLabel}</span>
            </div>
            <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-zinc-500">
              <span>Target: {probeTargetLabel}</span>
              <span
                className={probeHealthy ? "text-emerald-400" : "text-indigo-400"}
              >
                {probeLatencyLabel}
              </span>
            </div>
          </div>

          {/* Port Binding Check */}
          <div className="rounded-md border border-[#24262f] bg-[#09090b] p-3.5">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Socket Ingress</span>
              <Zap className="h-3.5 w-3.5 text-blue-400" />
            </div>
            <div className="mt-1.5 font-mono text-sm font-semibold text-zinc-100">
              {bindAddressLabel}
            </div>
            <div
              className={`mt-1 text-[11px] ${result.passed ? "text-emerald-400" : "text-zinc-400"
                }`}
            >
              {result.passed
                ? "Bound to all container interfaces"
                : "Verifying container interface binding"}
            </div>
          </div>

          {/* Test Suite Outcome */}
          <div className="rounded-md border border-[#24262f] bg-[#09090b] p-3.5">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Smoke Test Result</span>
              {result.passed ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              ) : isFailedState ? (
                <XCircle className="h-3.5 w-3.5 text-red-500" />
              ) : (
                <span className="h-2.5 w-2.5 rounded-full bg-indigo-400 animate-pulse" />
              )}
            </div>
            <div
              className={`mt-1.5 text-sm font-semibold ${
                result.passed
                  ? "text-emerald-400"
                  : isFailedState
                  ? "text-red-400"
                  : "text-indigo-300"
              }`}
            >
              {result.passed
                ? "Passed All Checks"
                : isFailedState
                ? "Verification Failed"
                : `Verifying (${pipelineState})`}
            </div>
            <div className="mt-1 font-mono text-[11px] text-zinc-500">
              Execution duration: {(result.duration_ms / 1000).toFixed(1)}s
            </div>
          </div>
        </div>

        {/* Diagnostic Alert Banner if Failed */}
        {!result.passed && result.error_summary && (
          <div className="mt-4 flex items-start gap-3 rounded-md border border-red-500/30 bg-red-950/20 p-3.5 text-xs text-red-300">
            <ShieldAlert className="h-4 w-4 shrink-0 text-red-400" />
            <div>
              <div className="font-semibold text-red-200">
                Defect Detected in Ephemeral Sandbox
              </div>
              <div className="mt-1 font-mono text-red-300/90">
                {result.error_summary}
              </div>
              <div className="mt-1.5 text-[11px] text-red-400">
                Context handed to Remediation Agent ({deploymentId}) to synthesize patch attempt.
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Live Telemetry Charts & Security (rendered only when real sandbox telemetry exists) */}
      {liveSamples.length > 0 ? (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <LiveMetricChart
              title="CPU Utilization"
              unit="%"
              color="#10b981"
              samples={liveSamples}
              accessor={(s) => s.cpu}
              yMax={100}
              subtitle="1.0 vCPU quota enforced"
            />
            <LiveMetricChart
              title="Memory RSS"
              unit=" MB"
              color="#818cf8"
              samples={liveSamples}
              accessor={(s) => s.mem_mb}
              yMax={512}
              subtitle="512 MB cgroup hard cap"
            />
            <LiveMetricChart
              title="Active Processes"
              unit=" pids"
              color="#60a5fa"
              samples={liveSamples}
              accessor={(s) => s.pids}
              yMax={24}
              subtitle="64 PID fork-bomb ceiling"
            />
          </div>

          <div className="rounded-lg border border-zinc-800 bg-[#121215] p-5">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-mono uppercase tracking-wider text-zinc-400">
                Sandbox Verification Lifecycle
              </span>
              <span className="text-xs font-mono text-emerald-400">
                State: {pipelineState}
              </span>
            </div>
            <LifecycleRibbon
              samples={liveSamples}
              currentState={pipelineState}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <IsolationShieldCard controls={liveSecurity} />
            <ProcessBubblesCard processes={liveProcesses} />
          </div>
        </>
      ) : (
        <div className="grid grid-cols-1 items-center gap-4 rounded-xl border border-zinc-800 bg-[#121215] p-4 sm:grid-cols-12 sm:p-5">
          <div className="sm:col-span-5">
            <div className="rounded-lg border border-zinc-800/80 bg-[#09090b] px-2 py-1">
              <SandboxEnclaveGraphic />
            </div>
          </div>
          <div className="space-y-1.5 sm:col-span-7">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-[#09090b] px-2.5 py-0.5 font-mono text-[11px] text-zinc-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span>Ephemeral Enclave Lifecycle</span>
            </div>
            <h3 className="text-sm font-semibold text-zinc-100">
              {["CLONING", "INSTALLING", "SCANNING", "REMEDIATING", "BUILDING", "TESTING"].includes(
                pipelineState
              )
                ? "Streaming live container build & health probe telemetry"
                : "Sandbox verified & automatically cleaned up"}
            </h3>
            <p className="text-xs leading-relaxed text-zinc-400">
              {["CLONING", "INSTALLING", "SCANNING", "REMEDIATING", "BUILDING", "TESTING"].includes(
                pipelineState
              )
                ? "Your repository builds inside a dedicated cgroup container capped at 512 MB RAM and 64 PIDs. Live output streams in the console below."
                : "Once verification completes, temporary build sandboxes are torn down automatically while your verified image runs cleanly in production."}
            </p>
          </div>
        </div>
      )}

      {/* Real-time ANSI Terminal */}
      <AnsiTerminal
        title="Build & Verification Console"
        logs={terminalLogs}
      />
    </div>
  );
}
