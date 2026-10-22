import type { AgentCloudApi } from "../client";
import { emitTrace, STATE_NODE, type NodeId } from "../trace";
import type {
  Analysis,
  ChangeManifest,
  Deployment,
  DeploymentState,
  LifecycleEvent,
  LogEvent,
  ProcessInfo,
  RemediationJobStatus,
  RemediationResult,
  SandboxMetrics,
  SandboxSnapshot,
  SandboxStreamEvent,
  SecurityState,
} from "../types";
import { buildManifest } from "../../lib/diff";
import before from "./analysis-before.json";
import after from "./analysis-after.json";
import { DEMO_DIFF } from "./diff";
import {
  DEMO_LOGS,
  DEMO_PROCESSES,
  DEMO_REPOS,
  DEMO_SANDBOX,
  DEMO_TOOL_CALLS,
  DEMO_USER_ACTIONS,
} from "./fixtures";

/**
 * Demo client: a believable, deterministic AgentCloud run with no backend.
 * The sample analysis and diff are real output from the repo-scanner, run on a
 * small React + FastAPI + Postgres repo. Timing is compressed for a live talk.
 */

const ANALYSIS_BEFORE = before as unknown as Analysis;
const ANALYSIS_AFTER = after as unknown as Analysis;

/** Seconds from deployment creation to each state. */
const DEPLOY_SCHEDULE: [number, DeploymentState][] = [
  [0, "REPOSITORIES_UPLOADED"],
  [1.2, "SCANNING"],
  [5, "CONFIGURATION_READY"],
  [6, "TESTING"],
  [17, "PASSED"],
  [18, "DEPLOYING"],
  [22, "RUNNING"],
];

/** Seconds from sandbox creation to each lifecycle state. */
const SANDBOX_SCHEDULE: [number, string][] = [
  [0, "CREATED"],
  [0.3, "PREPARING"],
  [2, "BUILDING"],
  [6, "STARTING"],
  [7, "HEALTH_CHECK"],
  [8.5, "FUNCTIONAL_TEST"],
  [10.5, "COLLECTING"],
  [11, "RUNNING"],
];

const SECURITY: SecurityState = {
  network_isolated: "restricted",
  privileged: "disabled",
  docker_socket_available: "unavailable",
  resource_limits_active: "enabled",
  filesystem_restricted: "enabled",
  timeout_active: "enabled",
};

const MEM_LIMIT = 1024 * 1024 * 1024;
const now = () => performance.now() / 1000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const iso = (t: number) => new Date(Date.now() - (now() - t) * 1000).toISOString();

/** Deterministic pseudo-noise so charts look organic but replay identically. */
function noise(x: number): number {
  const s = Math.sin(x * 12.9898) * 43758.5453;
  return s - Math.floor(s);
}

function phaseAt<T>(schedule: [number, T][], elapsed: number): { value: T; index: number; since: number } {
  let index = 0;
  for (let i = 0; i < schedule.length; i++) if (elapsed >= schedule[i][0]) index = i;
  return { value: schedule[index][1], index, since: schedule[index][0] };
}

export function createDemoApi(): AgentCloudApi {
  const deployments = new Map<string, { t0: number; repoId: number }>();
  const sandboxes = new Map<string, number>(); // sandbox id -> t0
  const remediations = new Map<string, number>(); // sandbox id -> t0

  function sandboxT0(id: string): number {
    if (!sandboxes.has(id)) sandboxes.set(id, now());
    return sandboxes.get(id)!;
  }

  function metricsAt(id: string, elapsed: number): SandboxMetrics {
    const { value: phase } = phaseAt(SANDBOX_SCHEDULE, elapsed);
    const n = noise(elapsed * 3.1);
    const cpuBase: Record<string, [number, number]> = {
      CREATED: [2, 2],
      PREPARING: [18, 12],
      BUILDING: [74, 22],
      STARTING: [41, 10],
      HEALTH_CHECK: [19, 8],
      FUNCTIONAL_TEST: [46, 18],
      COLLECTING: [12, 4],
      RUNNING: [7, 6],
    };
    const memBase: Record<string, number> = {
      CREATED: 18,
      PREPARING: 62,
      BUILDING: 380 + Math.min(1, (elapsed - 2) / 4) * 260,
      STARTING: 240,
      HEALTH_CHECK: 205,
      FUNCTIONAL_TEST: 260,
      COLLECTING: 220,
      RUNNING: 182,
    };
    const [c, spread] = cpuBase[phase] ?? [5, 4];
    const memMb = (memBase[phase] ?? 150) + n * 24;
    const pids = { CREATED: 2, PREPARING: 5, BUILDING: 23, STARTING: 9, HEALTH_CHECK: 8, FUNCTIONAL_TEST: 14 }[phase] ?? 7;
    const rx = Math.round(Math.min(elapsed, 6) * 9.5e6 + elapsed * 4e4);
    return {
      sandbox_id: id,
      timestamp: iso(sandboxT0(id) + elapsed),
      cpu: { percent: Math.max(0, +(c + (n - 0.5) * spread).toFixed(1)), limit: 1 },
      memory: { used_bytes: Math.round(memMb * 1048576), limit_bytes: MEM_LIMIT, percent: +((memMb / 1024) * 100).toFixed(1) },
      processes: { count: pids + Math.round(n * 2), limit: 100 },
      network: { rx_bytes: rx, tx_bytes: Math.round(rx * 0.06) },
      runtime: { elapsed_seconds: +elapsed.toFixed(1), timeout_seconds: 900, remaining_seconds: Math.max(0, 900 - elapsed) },
    };
  }

  function lifecycle(id: string): LifecycleEvent[] {
    const t0 = sandboxT0(id);
    const elapsed = now() - t0;
    return SANDBOX_SCHEDULE.filter(([t]) => t <= elapsed).map(([t, state], i, arr) => ({
      sandbox_id: id,
      state,
      timestamp: iso(t0 + t),
      duration: i === 0 ? null : +(t - arr[i - 1][0]).toFixed(2),
      message: null,
      error: null,
    }));
  }

  function logs(id: string): LogEvent[] {
    const t0 = sandboxT0(id);
    const elapsed = now() - t0;
    const out: LogEvent[] = [];
    SANDBOX_SCHEDULE.forEach(([t, state], i) => {
      const lines = DEMO_LOGS[state] ?? [];
      const span = (SANDBOX_SCHEDULE[i + 1]?.[0] ?? t + 3) - t;
      lines.forEach((message, j) => {
        const at = t + (span * j) / Math.max(lines.length, 1);
        if (at <= elapsed)
          out.push({
            sandbox_id: id,
            service: state === "BUILDING" ? "builder" : "main",
            stream: message.startsWith("WARN") ? "stderr" : "stdout",
            level: message.startsWith("WARN") ? "WARN" : "INFO",
            timestamp: iso(t0 + at),
            message,
          });
      });
    });
    return out;
  }

  function snapshot(id: string): SandboxSnapshot {
    const t0 = sandboxT0(id);
    const elapsed = now() - t0;
    const m = metricsAt(id, elapsed);
    const { value: state } = phaseAt(SANDBOX_SCHEDULE, elapsed);
    return {
      sandbox_id: id,
      state,
      created_at: iso(t0),
      started_at: iso(t0 + 0.3),
      runtime: m.runtime,
      resources: { cpu_percent: m.cpu.percent, memory_percent: m.memory.percent, process_count: m.processes.count },
      health: {
        overall: elapsed > 8 ? "healthy" : "unknown",
        services: [{ service: "main", status: "running", health: elapsed > 8 ? "healthy" : "unknown", restart_count: 0 }],
      },
      network: { isolated: true, rx_bytes: m.network.rx_bytes, tx_bytes: m.network.tx_bytes },
      security: SECURITY,
    };
  }

  function deploymentAt(id: string): Deployment {
    const d = deployments.get(id);
    if (!d) throw new Error("Deployment not found");
    const elapsed = now() - d.t0;
    const { index } = phaseAt(DEPLOY_SCHEDULE, elapsed);
    const reached = DEPLOY_SCHEDULE.slice(0, index + 1);
    const state = reached[reached.length - 1][1];
    const repository = DEMO_REPOS.find((r) => r.id === d.repoId) ?? DEMO_REPOS[0];
    const at = (t: number) => iso(d.t0 + t);
    return {
      id,
      repository,
      state,
      created_at: at(0),
      updated_at: at(reached[reached.length - 1][0]),
      error: null,
      analysis: index >= 2 ? ANALYSIS_AFTER : null,
      test_result: index >= 4 ? { passed: true, sandbox_id: DEMO_SANDBOX, logs: "3 checks, 2 passed, 1 skipped" } : null,
      deployment_result:
        index >= 6
          ? { status: "running", sandbox_id: DEMO_SANDBOX, url: `https://${repository.name}.apps.agentcloud.dev` }
          : null,
      events: reached.map(([t, s]) => ({ state: s, at: at(t), error: null })),
      sandbox_id: index >= 3 ? DEMO_SANDBOX : null,
    };
  }

  /** Emit trace hops one by one so the system map animates a request path. */
  async function walk(route: NodeId[], label: string, totalMs: number): Promise<void> {
    emitTrace(route, "start", label);
    await sleep(totalMs);
    emitTrace(route, "end", label);
  }

  function remediationStatusAt(id: string): RemediationJobStatus {
    const t0 = remediations.get(id);
    if (t0 === undefined) throw new Error(`No remediation job found for sandbox '${id}'.`);
    const elapsed = now() - t0;
    const perCall = 0.9;
    const count = Math.min(DEMO_TOOL_CALLS.length, Math.floor(elapsed / perCall));
    const done = count >= DEMO_TOOL_CALLS.length;
    return {
      sandbox_id: id,
      status: done ? "completed" : "running",
      attempt: 1,
      issues_resolved: done ? ["DOCKERFILE_MISSING", "COMPOSE_MISSING_FULLSTACK", "ENV_EXAMPLE_MISSING"] : [],
      issues_skipped: done ? ["DATABASE_URL_MISSING"] : [],
      files_changed: done ? buildManifest(DEMO_DIFF).changes.map((c) => c.file_path) : [],
      tool_calls_count: count,
      error: null,
      result_available: done,
    };
  }

  // Live ticker so the system map pulses while background jobs run.
  const announced = new Set<string>();
  const label = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");
  setInterval(() => {
    for (const [id] of deployments) {
      const s = deploymentAt(id).state;
      if (s !== "RUNNING") emitTrace(["api", STATE_NODE[s] ?? "api"], "start", label(s));
      else if (!announced.has(id)) {
        announced.add(id);
        emitTrace(["api", "tester", "runtime"], "start", "App is live");
      }
    }
    for (const [id] of remediations) {
      if (remediationStatusAt(id).status === "running") {
        emitTrace(["agent", "llm"], "start", "Gemini turn");
        emitTrace(["agent", "sandbox"], "start", "Tool call");
      }
    }
  }, 1400);

  return {
    mode: "demo",
    health: async () => ({ service: "AgentCloud Backend (demo)", status: "running" }),
    githubInstallUrl: () => "#/repositories?github_connected=true&session_id=demo-session-7c1f",

    async listRepositories() {
      await walk(["web", "api", "github"], "List repositories", 700);
      return DEMO_REPOS;
    },
    async tokenInfo() {
      return { expires_at: new Date(Date.now() + 3600e3).toISOString(), token_generated: true };
    },
    async analyze(_sid, repositoryId) {
      const repo = DEMO_REPOS.find((r) => r.id === repositoryId) ?? DEMO_REPOS[0];
      emitTrace(["web", "api"], "start", "Analyze request");
      await sleep(500);
      await walk(["api", "github"], "Mint installation token", 700);
      await walk(["api", "sandbox"], "docker run analyzer sandbox", 900);
      await walk(["sandbox", "github"], "git clone --depth 1", 1200);
      await walk(["sandbox", "analyzer"], "Run readiness analyzer", 2200);
      emitTrace(["web", "api"], "end", "Analyze request");
      return { ...ANALYSIS_BEFORE, repository_name: repo.name };
    },

    async createDeployment(_sid, repositoryId) {
      await walk(["web", "api", "github"], "Start deployment", 500);
      const id = `dep-${Math.random().toString(16).slice(2, 10)}`;
      deployments.set(id, { t0: now(), repoId: repositoryId });
      sandboxes.set(DEMO_SANDBOX, now() + 6); // the test sandbox boots when TESTING starts
      return deploymentAt(id);
    },
    async getDeployment(id) {
      return deploymentAt(id);
    },

    async startRemediation(sandboxId) {
      await walk(["web", "api", "agent"], "Start AI remediation", 400);
      remediations.set(sandboxId, now());
      return { ...remediationStatusAt(sandboxId), status: "pending" };
    },
    async remediationStatus(id) {
      return remediationStatusAt(id);
    },
    async remediationResult(id): Promise<RemediationResult> {
      const st = remediationStatusAt(id);
      return {
        sandbox_id: id,
        status: st.status === "completed" ? "completed" : "running",
        attempt: 1,
        issues_resolved: st.issues_resolved,
        issues_skipped: st.issues_skipped,
        user_actions: DEMO_USER_ACTIONS,
        tool_calls: DEMO_TOOL_CALLS,
        files_changed: st.files_changed,
        git_diff: DEMO_DIFF,
        post_analysis: ANALYSIS_AFTER.readiness,
        error: null,
      };
    },
    async remediationChanges(id): Promise<ChangeManifest> {
      return { ...buildManifest(DEMO_DIFF), sandbox_id: id, user_actions: DEMO_USER_ACTIONS };
    },

    async sandboxSnapshot(id) {
      return snapshot(id);
    },
    async sandboxMetricsHistory(id, limit = 120) {
      const t0 = sandboxT0(id);
      const elapsed = now() - t0;
      const out: SandboxMetrics[] = [];
      for (let s = Math.max(0, elapsed - limit); s <= elapsed; s += 1) out.push(metricsAt(id, s));
      return out;
    },
    async sandboxProcesses(id): Promise<ProcessInfo[]> {
      const elapsed = now() - sandboxT0(id);
      const { value: phase } = phaseAt(SANDBOX_SCHEDULE, elapsed);
      const visible = DEMO_PROCESSES.filter((_, i) => {
        if (i < 2) return true;
        if (i === 3) return phase === "BUILDING";
        if (i === 4) return phase === "PREPARING";
        if (i === 5) return phase === "PREPARING" || phase === "CREATED";
        return elapsed > 6;
      });
      return visible.map((p, i) => ({
        pid: [1, 7, 31, 58, 12, 19][DEMO_PROCESSES.indexOf(p)] ?? i + 2,
        command: p.command,
        cpu_percent: +(p.base * (0.8 + noise(elapsed + i) * 0.4)).toFixed(1),
        memory_bytes: Math.round(p.mem * 1048576 * (0.9 + noise(elapsed * 2 + i) * 0.2)),
        status: p.base > 1 ? "running" : "sleeping",
      }));
    },
    async sandboxLogs(id) {
      return logs(id);
    },
    async sandboxTimeline(id) {
      return lifecycle(id);
    },
    async sandboxSecurity() {
      return SECURITY;
    },
    streamSandbox(id, onEvent: (e: SandboxStreamEvent) => void) {
      let lastState = "";
      let lastLogCount = 0;
      const tick = () => {
        const elapsed = now() - sandboxT0(id);
        onEvent({ event: "metrics", data: metricsAt(id, elapsed) });
        const tl = lifecycle(id);
        const latest = tl[tl.length - 1];
        if (latest && latest.state !== lastState) {
          lastState = latest.state;
          onEvent({ event: "state_change", data: latest });
        }
        const l = logs(id);
        l.slice(lastLogCount).forEach((e) => onEvent({ event: "log", data: e }));
        lastLogCount = l.length;
      };
      onEvent({ event: "snapshot", data: snapshot(id) });
      tick();
      const h = setInterval(tick, 1000);
      return () => clearInterval(h);
    },
  };
}
