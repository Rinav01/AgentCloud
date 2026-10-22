import { ApiError, type AgentCloudApi } from "./client";
import { traced, type NodeId } from "./trace";
import type { SandboxStreamEvent } from "./types";

/**
 * Live client for apps/backend.
 *
 * The backend has no CORS middleware, so the browser calls a same-origin
 * prefix (default "/api") that is proxied to FastAPI: by Vite in development
 * (vite.config.ts) and by nginx in the container (nginx.conf).
 */
export function createHttpApi(base: string, installUrl: string): AgentCloudApi {
  const root = base.replace(/\/$/, "");

  async function request<T>(route: NodeId[], label: string, path: string, init?: RequestInit): Promise<T> {
    return traced(route, label, async () => {
      const res = await fetch(`${root}${path}`, {
        ...init,
        headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
      });
      const text = await res.text();
      const body = text ? safeJson(text) : null;
      if (!res.ok) {
        const detail = (body && typeof body === "object" && "detail" in body ? String(body.detail) : text) || res.statusText;
        throw new ApiError(res.status, detail);
      }
      return body as T;
    });
  }

  const q = encodeURIComponent;

  return {
    mode: "live",

    health: () => request(["web", "api"], "Health check", "/"),
    githubInstallUrl: () => installUrl,

    listRepositories: async (sid) =>
      (await request<{ repositories: never[] }>(["web", "api", "github"], "List repositories", `/github/repositories?session_id=${q(sid)}`))
        .repositories,
    tokenInfo: (sid) => request(["web", "api", "github"], "Mint installation token", `/github/token?session_id=${q(sid)}`),
    analyze: (sid, repositoryId) =>
      request(["web", "api", "github", "sandbox", "analyzer"], "Clone and analyze in sandbox", "/github/analyze", {
        method: "POST",
        body: JSON.stringify({ session_id: sid, repository_id: repositoryId }),
      }),

    createDeployment: (sid, repositoryId) =>
      request(["web", "api", "github"], "Start deployment", "/deployments", {
        method: "POST",
        body: JSON.stringify({ session_id: sid, repository_id: repositoryId }),
      }),
    getDeployment: (id) => request(["web", "api"], "Poll deployment", `/deployments/${q(id)}`),

    startRemediation: (sandboxId, issues, analysis) =>
      request(["web", "api", "agent", "llm"], "Start AI remediation", `/remediate/${q(sandboxId)}`, {
        method: "POST",
        body: JSON.stringify({ sandbox_id: sandboxId, issues, analysis }),
      }),
    remediationStatus: (id) => request(["web", "api", "agent"], "Poll remediation", `/remediate/${q(id)}/status`),
    remediationResult: (id) => request(["web", "api", "agent"], "Fetch remediation result", `/remediate/${q(id)}/result`),
    remediationChanges: (id) => request(["web", "api", "sandbox"], "Fetch sandbox diff", `/remediate/${q(id)}/changes`),

    sandboxSnapshot: (id) => request(["web", "api", "sandbox"], "Sandbox snapshot", `/sandboxes/${q(id)}`),
    sandboxMetricsHistory: (id, limit = 120) =>
      request(["web", "api", "sandbox"], "Metrics history", `/sandboxes/${q(id)}/metrics?history=true&limit=${limit}`),
    sandboxProcesses: (id) => request(["web", "api", "sandbox"], "Processes", `/sandboxes/${q(id)}/processes`),
    sandboxLogs: (id, limit = 200) => request(["web", "api", "sandbox"], "Logs", `/sandboxes/${q(id)}/logs?limit=${limit}`),
    sandboxTimeline: (id) => request(["web", "api", "sandbox"], "Lifecycle timeline", `/sandboxes/${q(id)}/timeline`),
    sandboxSecurity: (id) => request(["web", "api", "sandbox"], "Security posture", `/sandboxes/${q(id)}/security`),

    streamSandbox(id, onEvent) {
      const es = new EventSource(`${root}/sandboxes/${q(id)}/events`);
      const names: SandboxStreamEvent["event"][] = [
        "snapshot",
        "metrics",
        "log",
        "state_change",
        "security",
        "resource_warning",
        "terminal",
      ];
      for (const name of names) {
        es.addEventListener(name, (msg) => {
          const data = safeJson((msg as MessageEvent).data);
          if (data) onEvent({ event: name, data } as SandboxStreamEvent);
          if (name === "terminal") es.close();
        });
      }
      return () => es.close();
    },
  };
}

function safeJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
