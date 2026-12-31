export type DeploymentState =
  | "QUEUED"
  | "REPOSITORIES_UPLOADED"
  | "CLONING"
  | "INSTALLING"
  | "SCANNING"
  | "SCAN_COMPLETED"
  | "CONFIGURATION_READY"
  | "SANDBOX_PROVISIONING"
  | "TESTING"
  | "REMEDIATION_REQUIRED"
  | "REMEDIATING"
  | "RE_TESTING"
  | "AWAITING_APPROVAL"
  | "AWAITING_SECRETS"
  | "BUILDING"
  | "PASSED"
  | "BLOCKED"
  | "DEPLOYING"
  | "HEALTH_CHECKING"
  | "RUNNING"
  | "LIVE"
  | "STOPPED"
  | "FAILED"
  | "ERROR"
  | "CANCELLING"
  | "CANCELLED";

export interface ReadinessChecklistItem {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail";
  explanation: string;
  action_type: "none" | "fix_automatically" | "how_to_fix" | "configure_secrets";
  action_label?: string | null;
  how_to_fix?: string;
}

export interface SecretItemMeta {
  key: string;
  masked_value: string;
  /** Saved, but the server can't decrypt it. It has to be entered again. */
  unreadable?: boolean;
  updated_at?: string | null;
  description?: string;
  where_to_get?: string;
}

export interface RemediationAttemptSummary {
  attempt: number;
  failed_stage: string;
  failure_class?: string | null;
  short_root_cause?: string | null;
  action?: string | null;
  failure_reason?: string | null;
  diagnosis?: string | null;
  files_changed: string[];
  git_diff?: string;
  result: string;
  outcome?: string | null;
  duration_sec?: number;
  timestamp?: string | null;
}

export type IssueSeverity = "error" | "warning" | "info";

export interface ReadinessIssue {
  id: string;
  category?: string;
  severity: IssueSeverity;
  deployment_blocking: boolean;
  component: string;
  message: string;
  remediable_by_agent: boolean;
  target_path?: string | null;
  line_number?: number | null;
  actions?: string[];
}

export interface ComponentClassification {
  name: string;
  type: string;
  framework?: string;
  language?: string;
  port?: number;
  entry_point?: string;
  root?: string;
  start_command?: string | null;
  dockerfile_present?: boolean;
}

export interface ScanReport {
  repository_name: string;
  commit_sha: string;
  deployment_ready: boolean;
  blocking_count: number;
  warning_count: number;
  issues: ReadinessIssue[];
  raw_analysis?: {
    components?: ComponentClassification[];
    database?: {
      detected: boolean;
      type?: string;
    };
    environment?: {
      required_variables?: string[];
      missing_variables?: string[];
      missing_secrets?: string[];
      auto_generated_secrets?: string[];
    };
    readiness?: {
      deployment_ready?: boolean;
      status?: string;
      blocking_count?: number;
      warning_count?: number;
      checklist?: ReadinessChecklistItem[];
    };
  };
  scanned_at?: string;
}

export interface RemediationChangeFile {
  file_path: string;
  change_type: "added" | "modified" | "deleted";
  insertions: number;
  deletions: number;
  diff: string;
}

export interface RemediationChangesSummary {
  files_added: number;
  files_modified: number;
  files_deleted: number;
  total_insertions: number;
  total_deletions: number;
}

export interface RemediationChangesResponse {
  deployment_id: string;
  state: DeploymentState;
  summary: RemediationChangesSummary;
  changes: RemediationChangeFile[];
  full_diff?: string;
  /** Fingerprint of exactly these changes; send it back when approving them. */
  fingerprint?: string;
}

export interface ToolCallRecord {
  tool: string;
  arguments: Record<string, unknown>;
  output?: string;
  timestamp?: string;
}

export interface RemediationJobResult {
  status: "SUCCESS" | "PARTIAL" | "FAILED" | string;
  attempt: number;
  files_changed: string[];
  git_diff: string;
  tool_calls: ToolCallRecord[];
  issues_resolved: string[];
  issues_skipped: string[];
  diagnosis?: string;
  attempts?: RemediationAttemptSummary[];
  error?: string | null;
  user_actions?: Array<{
    type: string;
    instruction: string;
    key?: string;
  }>;
}

export interface RemediationJobStatus {
  deployment_id: string;
  status: string;
  attempt: number;
  issues_resolved: string[];
  issues_skipped: string[];
  files_changed: string[];
  tool_calls_count: number;
  error?: string | null;
  result_available: boolean;
}

export interface TestResult {
  passed: boolean;
  exit_code: number;
  stdout: string;
  stderr: string;
  duration_ms: number;
  test_suite?: string | null;
  error_summary?: string | null;
  port?: number | null;
  probe_status?: string | null;
  probe_status_code?: number | null;
  probe_latency_ms?: number | null;
  probe_target?: string | null;
  bind_address?: string | null;
}

export interface DeploymentHandle {
  deployment_id: string;
  artifact_hash: string;
  container_id?: string | null;
  container_name?: string | null;
  port?: number | null;
  url?: string | null;
  health_status: "HEALTHY" | "UNHEALTHY" | "UNKNOWN";
  metadata?: Record<string, unknown>;
}

export interface DeploymentRecord {
  id: string;
  repository: {
    id?: number;
    full_name: string;
    name?: string;
    owner?: string;
    default_branch?: string;
  };
  state: DeploymentState;
  version: number;
  slug?: string;
  initial_commit_sha?: string | null;
  approved_artifact_hash?: string | null;
  /** Why a BLOCKED deployment is blocked. Only "awaiting_signoff" can be approved. */
  block_reason?:
    | "security_finding"
    | "tests_failed"
    | "missing_digest"
    | "awaiting_signoff"
    | "unknown"
    | null;
  scan_report?: ScanReport | null;
  last_test_result?: TestResult | null;
  deployment_handle?: DeploymentHandle | null;
  remediation_history?: Array<{
    attempt_number: number;
    git_diff: string;
    files_modified: string[];
    timestamp: string;
  }>;
  sandbox_id?: string | null;
  error?: string | null;
  failure_class?: string | null;
  has_good_image?: boolean;
  db_mode?: "provisioned" | "external" | "none" | string | null;
  db_config?: {
    container_name?: string;
    network_name?: string;
    volume_name?: string;
    masked_url?: string;
  } | null;
  remediation_timeline?: RemediationAttemptSummary[];
  warnings?: Array<{ code: string; message: string }>;
  url?: string | null;
  live_container_running?: boolean;
  live_url?: string | null;
  requires_manual_approval?: boolean;
  approved_by?: string | null;
  events?: Array<{
    state?: string;
    at?: string;
    stage?: string;
    status?: string;
    message?: string;
    timestamp?: string;
  }>;
  created_at?: string;
  updated_at?: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  status: "Deployed" | "Stopped" | "Processing" | "Failed" | "Pending";
  updated: string;
  repo: string;
  deployment_id?: string;
  url?: string | null;
  state?: DeploymentState;
  issues_count?: number;
  fixed_count?: number;
  /** Who started it. Only administrators get this. */
  owner?: { name: string; isMe: boolean };
}

export interface RepositoryOption {
  id: number;
  full_name: string;
  private: boolean;
  default_branch: string;
  description?: string;
}

export interface SSEDeploymentEvent {
  event: "STATE_CHANGED" | "LOG" | "STAGE_UPDATE" | "COMPLETED" | "ERROR" | "PING";
  data: {
    deployment_id?: string;
    state?: DeploymentState;
    message?: string;
    stage?: string;
    level?: "INFO" | "WARN" | "ERROR";
    timestamp?: string;
    error?: string;
    artifact_hash?: string;
    [key: string]: unknown;
  };
}

// -- Server & Multi-Component Deployment Observability Types -----------------

export interface HostMetricPoint {
  timestamp: string;
  cpu_percent: number;
  cpu_cores: number;
  memory_used_mb: number;
  memory_total_mb: number;
  memory_percent: number;
  disk_used_gb: number;
  disk_total_gb: number;
  disk_percent: number;
  load_1m: number;
  load_5m: number;
  load_15m: number;
}

export interface ComponentMetricPoint {
  id: string;
  name: string;
  role: string;
  status: string;
  timestamp: string;
  cpu_percent: number;
  memory_mb: number;
  memory_limit_mb: number;
  pids: number;
  net_rx_kb: number;
  net_tx_kb: number;
}

export interface ServerObservabilityResponse {
  timestamp: string;
  host_history: HostMetricPoint[];
  components_history: Record<string, ComponentMetricPoint[]>;
  latest_components: Record<string, ComponentMetricPoint>;
}

export interface ComponentProcess {
  pid: number;
  command: string;
  cpu_percent?: number | null;
  status?: string | null;
}

export interface ComponentProcessesResponse {
  name: string;
  processes: ComponentProcess[];
}


