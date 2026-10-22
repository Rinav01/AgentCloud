/**
 * TypeScript mirrors of the backend's Pydantic models.
 *
 * Source of truth:
 *  - services/repo-scanner/analyzer/models.py        (DeploymentReadinessAnalysis)
 *  - services/repo-scanner/agent/models.py           (RemediationResult)
 *  - services/docker-tester/src/sandbox/observability/models.py
 *  - apps/backend/deployment.py                      (Deployment, DeploymentState)
 *  - apps/backend/remediation_routes.py              (RemediationJobStatus, change manifest)
 *
 * When a backend model changes, update it here first. The compiler then points
 * at every screen that needs to follow.
 */

// ---------------------------------------------------------------- GitHub
export interface Repository {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  html_url: string;
  clone_url: string;
  default_branch: string | null;
}

export interface TokenInfo {
  expires_at: string;
  token_generated: boolean;
}

// ---------------------------------------------------------------- Analyzer
export interface Evidence {
  signal: "dependency" | "config_file" | "directory_pattern" | "source_extension" | "script" | "source_pattern" | string;
  value: string;
  weight: number;
  source: string;
}

export interface ComponentInfo {
  type: "frontend" | "backend" | "worker" | "cli" | string;
  root: string;
  framework: string | null;
  language: string | null;
  package_manager: string | null;
  build_command: string | null;
  start_command: string | null;
  port: number | null;
  confidence: number;
  score: number;
  evidence: Evidence[];
}

export interface DockerfileInfo {
  path: string;
  base_image: string | null;
  stages: number;
  exposed_ports: number[];
  build_args: string[];
  has_healthcheck: boolean;
}

export interface ComposeServiceInfo {
  name: string;
  image: string | null;
  build_context: string | null;
  ports: string[];
  volumes: string[];
  depends_on: string[];
  environment_keys: string[];
}

export interface ComposeInfo {
  path: string;
  services: ComposeServiceInfo[];
  named_volumes: string[];
  networks: string[];
}

export interface InfrastructureOutput {
  dockerfile_detected: boolean;
  dockerfile_status: string;
  dockerfile_required: boolean;
  dockerfiles: DockerfileInfo[];
  compose_detected: boolean;
  compose_status: string;
  compose_required: boolean;
  compose_files: ComposeInfo[];
  nginx_detected: boolean;
  nginx_ports: number[];
  procfile_detected: boolean;
  procfile_dyno_types: string[];
}

export interface DatabaseInfo {
  detected: boolean;
  engine: string | null;
  engine_display: string | null;
  orm: string | null;
  orm_display: string | null;
  migrations: { detected: boolean; tool: string | null; tool_display: string | null; path: string | null };
  schema_source: string | null;
  evidence: string[];
}

export interface EnvVariableInfo {
  key: string;
  category: string;
  secret: boolean;
  provided: boolean;
  default: string | null;
  sources: string[];
}

export interface EnvironmentOutput {
  files: string[];
  has_example: boolean;
  required_variables: EnvVariableInfo[];
  missing_secrets: string[];
}

export type Severity = "error" | "warning" | "info";

export interface ReadinessIssue {
  id: string;
  severity: Severity | string;
  deployment_blocking: boolean;
  component: string;
  message: string;
  resolution: {
    type: string;
    agent_allowed: boolean;
    target_path: string | null;
    actions: string[];
    description: string | null;
  };
}

export interface ReadinessOutput {
  deployment_ready: boolean;
  status: "ready" | "blocked" | "warnings_only" | string;
  blocking_count: number;
  warning_count: number;
  issues: ReadinessIssue[];
}

export interface Analysis {
  repository_name: string;
  repository_type: "single_project" | "monorepo" | string;
  application_type: "frontend" | "backend" | "full_stack" | "unknown" | string;
  languages: string[];
  components: ComponentInfo[];
  database: DatabaseInfo;
  infrastructure: InfrastructureOutput;
  environment: EnvironmentOutput;
  readiness: ReadinessOutput;
}

// ---------------------------------------------------------------- Deployments
export const DEPLOYMENT_STATES = [
  "PROJECT_CREATED",
  "REPOSITORIES_UPLOADED",
  "SCANNING",
  "CONFIGURATION_READY",
  "TESTING",
  "PASSED",
  "DEPLOYING",
  "RUNNING",
] as const;
export type DeploymentState = (typeof DEPLOYMENT_STATES)[number] | "FAILED" | "ERROR";

export interface DeploymentEvent {
  state: DeploymentState;
  at: string;
  error: string | null;
}

export interface Deployment {
  id: string;
  repository: Repository;
  state: DeploymentState;
  created_at: string;
  updated_at: string;
  error: string | null;
  analysis: Analysis | null;
  test_result: { passed: boolean; sandbox_id?: string; logs?: string; error?: string } | null;
  deployment_result: { status?: string; sandbox_id?: string; url?: string } | null;
  events: DeploymentEvent[];
  sandbox_id: string | null;
}

// ---------------------------------------------------------------- Remediation
export type RemediationStatus = "pending" | "running" | "completed" | "failed" | "blocked_by_user";

export interface ToolCallLog {
  sequence: number;
  tool_name: string;
  arguments: Record<string, unknown>;
  result_summary: string;
  success: boolean;
}

export interface UserActionRequest {
  issue_id: string;
  message: string;
  actions: string[];
  description: string | null;
}

export interface RemediationJobStatus {
  sandbox_id: string;
  status: RemediationStatus | string;
  attempt: number;
  issues_resolved: string[];
  issues_skipped: string[];
  files_changed: string[];
  tool_calls_count: number;
  error: string | null;
  result_available: boolean;
}

export interface RemediationResult {
  sandbox_id: string;
  status: RemediationStatus;
  attempt: number;
  issues_resolved: string[];
  issues_skipped: string[];
  user_actions: UserActionRequest[];
  tool_calls: ToolCallLog[];
  files_changed: string[];
  git_diff: string;
  post_analysis: Partial<Analysis> | ReadinessOutput | null;
  error: string | null;
}

export interface FileChange {
  file_path: string;
  change_type: "added" | "modified" | "deleted";
  insertions: number;
  deletions: number;
  diff: string;
}

export interface ChangeManifest {
  sandbox_id: string;
  summary: {
    files_added: number;
    files_modified: number;
    files_deleted: number;
    total_insertions: number;
    total_deletions: number;
  };
  changes: FileChange[];
  full_diff: string;
  user_actions: UserActionRequest[];
}

// ---------------------------------------------------------------- Sandbox observability
export type ControlStatus = "enabled" | "disabled" | "restricted" | "unavailable" | "unknown";

export interface SecurityState {
  network_isolated: ControlStatus;
  privileged: ControlStatus;
  docker_socket_available: ControlStatus;
  resource_limits_active: ControlStatus;
  filesystem_restricted: ControlStatus;
  timeout_active: ControlStatus;
}

export interface SandboxMetrics {
  sandbox_id: string;
  timestamp: string;
  cpu: { percent: number | null; limit: number | null };
  memory: { used_bytes: number | null; limit_bytes: number | null; percent: number | null };
  processes: { count: number | null; limit: number | null };
  network: { rx_bytes: number | null; tx_bytes: number | null };
  runtime: { elapsed_seconds: number | null; timeout_seconds: number | null; remaining_seconds: number | null };
}

export interface ProcessInfo {
  pid: number;
  command: string;
  cpu_percent: number | null;
  memory_bytes: number | null;
  status: string | null;
}

export interface LogEvent {
  sandbox_id: string;
  service: string;
  stream: "stdout" | "stderr";
  level: "DEBUG" | "INFO" | "WARN" | "WARNING" | "ERROR" | "CRITICAL" | "UNKNOWN";
  timestamp: string;
  message: string;
}

export interface LifecycleEvent {
  sandbox_id: string;
  state: string;
  timestamp: string;
  duration: number | null;
  message: string | null;
  error: string | null;
}

export interface SandboxSnapshot {
  sandbox_id: string;
  state: string;
  created_at: string;
  started_at: string | null;
  runtime: { elapsed_seconds: number | null; timeout_seconds: number | null; remaining_seconds: number | null };
  resources: { cpu_percent: number | null; memory_percent: number | null; process_count: number | null };
  health: {
    overall: "healthy" | "unhealthy" | "degraded" | "unknown";
    services: { service: string; status: string; health: string; restart_count: number }[];
  };
  network: { isolated: boolean | null; rx_bytes: number | null; tx_bytes: number | null };
  security: SecurityState;
}

export type SandboxStreamEvent =
  | { event: "snapshot"; data: SandboxSnapshot }
  | { event: "metrics"; data: SandboxMetrics }
  | { event: "log"; data: LogEvent }
  | { event: "state_change"; data: LifecycleEvent }
  | { event: "security"; data: SecurityState }
  | { event: "resource_warning"; data: { resource: string; current: number; limit: number; message: string } }
  | { event: "terminal"; data: { sandbox_id: string; state: string } };

/** Sandbox lifecycle states from services/docker-tester/src/sandbox/lifecycle.py */
export const SANDBOX_STATES = [
  "CREATED",
  "PREPARING",
  "ANALYZING",
  "PLANNING",
  "BUILDING",
  "STARTING",
  "HEALTH_CHECK",
  "RUNNING",
  "FUNCTIONAL_TEST",
  "LOAD_TEST",
  "SCALING_TEST",
  "COLLECTING",
  "COMPLETED",
  "TIMEOUT",
  "FAILED",
  "CLEANING",
  "DESTROYED",
] as const;
