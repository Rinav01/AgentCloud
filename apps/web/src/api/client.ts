import type {
  Analysis,
  ChangeManifest,
  Deployment,
  LifecycleEvent,
  LogEvent,
  ProcessInfo,
  ReadinessIssue,
  RemediationJobStatus,
  RemediationResult,
  Repository,
  SandboxMetrics,
  SandboxSnapshot,
  SandboxStreamEvent,
  SecurityState,
  TokenInfo,
} from "./types";

/**
 * Everything the UI can ask the platform for. Two implementations:
 *  - createHttpApi()  talks to apps/backend (FastAPI)
 *  - createDemoApi()  replays a scripted, realistic run for presentations
 *
 * Screens only ever depend on this interface, so new backend features mean
 * adding a method here, then implementing it in both clients.
 */
export interface AgentCloudApi {
  readonly mode: "live" | "demo";

  // System
  health(): Promise<{ service: string; status: string }>;
  githubInstallUrl(): string;

  // GitHub (apps/backend/main.py)
  listRepositories(sessionId: string): Promise<Repository[]>;
  tokenInfo(sessionId: string): Promise<TokenInfo>;
  analyze(sessionId: string, repositoryId: number): Promise<Analysis>;

  // Deployments (apps/backend/main.py + deployment.py)
  createDeployment(sessionId: string, repositoryId: number): Promise<Deployment>;
  getDeployment(deploymentId: string): Promise<Deployment>;

  // AI remediation (apps/backend/remediation_routes.py)
  startRemediation(sandboxId: string, issues: ReadinessIssue[], analysis: Analysis): Promise<RemediationJobStatus>;
  remediationStatus(sandboxId: string): Promise<RemediationJobStatus>;
  remediationResult(sandboxId: string): Promise<RemediationResult>;
  remediationChanges(sandboxId: string): Promise<ChangeManifest>;

  // Sandbox observability (apps/backend/sandbox_routes.py)
  sandboxSnapshot(sandboxId: string): Promise<SandboxSnapshot>;
  sandboxMetricsHistory(sandboxId: string, limit?: number): Promise<SandboxMetrics[]>;
  sandboxProcesses(sandboxId: string): Promise<ProcessInfo[]>;
  sandboxLogs(sandboxId: string, limit?: number): Promise<LogEvent[]>;
  sandboxTimeline(sandboxId: string): Promise<LifecycleEvent[]>;
  sandboxSecurity(sandboxId: string): Promise<SecurityState>;
  /** Server-Sent Events from /sandboxes/{id}/events. Returns an unsubscribe function. */
  streamSandbox(sandboxId: string, onEvent: (e: SandboxStreamEvent) => void): () => void;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
