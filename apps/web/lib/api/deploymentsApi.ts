import { apiRequest } from "./client";

export interface ApprovalProof {
  artifactHash?: string | null;
  repairsFingerprint?: string | null;
}
import {
  SecretItemMeta,
  DeploymentRecord,
  RemediationChangesResponse,
  RemediationJobResult,
  RemediationJobStatus,
  ScanReport,
} from "./types";

export interface OrchestrateRepository {
  id?: number;
  full_name: string;
  name?: string;
}

export interface OrchestrateOptions {
  repository: OrchestrateRepository;
  access_token?: string;
  target_revision?: string;
  require_manual_approval?: boolean;
  architecture?: "monorepo" | "dual_repo";
  backend_dir?: string;
  frontend_dir?: string;
  frontend_repository?: OrchestrateRepository;
  frontend_revision?: string;
  db_mode?: "provisioned" | "external" | "none";
}

export interface OrchestrationResponse {
  deployment_id: string;
  state: string;
  version: number;
  stream_url: string;
}

export interface PreviewPreflightResult {
  deployment_id: string;
  url: string;
  final_url: string | null;
  status: "allowed" | "blocked" | "unknown";
  embeddable: boolean;
  reason: string;
  detail: string;
  http_status: number | null;
  x_frame_options: string | null;
  frame_ancestors: string | null;
  checked_at: string;
  cached?: boolean;
}

export interface IdlePolicy {
  /** False until the app has a container. */
  available: boolean;
  sleep_when_idle: boolean;
  sleeping: boolean;
}

export const deploymentsApi = {
  getIdlePolicy(id: string): Promise<IdlePolicy> {
    return apiRequest<IdlePolicy>(`/deployments/${id}/idle-policy`);
  },

  setIdlePolicy(id: string, sleepWhenIdle: boolean): Promise<IdlePolicy> {
    return apiRequest<IdlePolicy>(`/deployments/${id}/idle-policy`, {
      method: "PUT",
      body: JSON.stringify({ sleep_when_idle: sleepWhenIdle }),
    });
  },

  // Trigger deployment orchestration
  orchestrate: (options: OrchestrateOptions) =>
    apiRequest<OrchestrationResponse>("/deployments/orchestrate", {
      method: "POST",
      body: JSON.stringify({
        repository: options.repository,
        access_token: options.access_token || "dummy-token",
        target_revision: options.target_revision,
        require_manual_approval: options.require_manual_approval ?? true,
        ...(options.architecture ? { architecture: options.architecture } : {}),
        ...(options.backend_dir ? { backend_dir: options.backend_dir } : {}),
        ...(options.frontend_dir ? { frontend_dir: options.frontend_dir } : {}),
        ...(options.frontend_repository
          ? { frontend_repository: options.frontend_repository }
          : {}),
        ...(options.frontend_revision
          ? { frontend_revision: options.frontend_revision }
          : {}),
        ...(options.db_mode ? { db_mode: options.db_mode } : {}),
      }),
    }),

  // Get single deployment
  getDeployment: (id: string, signal?: AbortSignal) =>
    apiRequest<DeploymentRecord>(`/deployments/${id}`, { signal }),

  // List all deployments
  listDeployments: (signal?: AbortSignal) =>
    apiRequest<{ deployments: DeploymentRecord[] }>("/deployments", { signal }),

  // Get status
  getStatus: (id: string) =>
    apiRequest<{
      id: string;
      state: string;
      version: number;
      approved_artifact_hash?: string;
      sandbox_id?: string;
      error?: string;
      remediation_attempts_count: number;
      events: Array<Record<string, unknown>>;
    }>(`/deployments/${id}/status`),

  // Approve remediation fixes
  // Send proof of what the user reviewed: the build digest (release approval)
  // and/or the repairs fingerprint (repair approval). The server refuses the
  // approval if what it holds no longer matches.
  approve: (id: string, approver: string = "User", proof: ApprovalProof = {}) =>
    apiRequest<{ deployment_id: string; state: string }>(
      `/deployments/${id}/approve`,
      {
        method: "POST",
        body: JSON.stringify({
          approver,
          ...(proof.artifactHash ? { artifact_hash: proof.artifactHash } : {}),
          ...(proof.repairsFingerprint
            ? { repairs_fingerprint: proof.repairsFingerprint }
            : {}),
        }),
      }
    ),

  // Reject remediation fixes
  reject: (id: string) =>
    apiRequest<{ deployment_id: string; state: string }>(
      `/deployments/${id}/reject`,
      {
        method: "POST",
      }
    ),

  // Open Pull Request on GitHub
  openPr: (id: string) =>
    apiRequest<Record<string, unknown>>(`/deployments/${id}/open-pr`, {
      method: "POST",
    }),

  // Secrets management
  getSecrets: (id: string, signal?: AbortSignal) =>
    apiRequest<{
      keys: string[];
      missing: string[];
      items?: SecretItemMeta[];
      missing_details?: Array<{ key: string; description: string; where_to_get: string }>;
      auto_generated_keys?: string[];
      warnings?: Array<{ id: string; key: string; message: string; masked_url: string }>;
      db_mode?: "provisioned" | "external" | "none" | string | null;
      db_config?: Record<string, unknown> | null;
    }>(`/deployments/${id}/secrets`, { signal }),

  submitSecrets: (id: string, values: Record<string, string>) =>
    apiRequest<{
      keys: string[];
      missing: string[];
      state: string;
      blocking_count?: number;
      scan_report?: ScanReport | null;
      warnings?: Array<{ id: string; key: string; message: string; masked_url: string }>;
    }>(
      `/deployments/${id}/secrets`,
      {
        method: "POST",
        body: JSON.stringify({ values }),
      }
    ),

  configureDatabase: (
    id: string,
    mode: "provisioned" | "external" | "none",
    databaseUrl?: string
  ) =>
    apiRequest<{
      deployment_id: string;
      db_mode: string;
      state: string;
      blocking_count?: number;
      scan_report?: ScanReport | null;
    }>(`/deployments/${id}/database`, {
      method: "POST",
      body: JSON.stringify({
        mode,
        ...(databaseUrl ? { database_url: databaseUrl } : {}),
      }),
    }),

  retryFromLastGoodImage: (id: string) =>
    apiRequest<{ deployment_id: string; state: string; reused_image?: string }>(
      `/deployments/${id}/retry-test`,
      { method: "POST" }
    ),

  deleteSecret: (id: string, key: string) =>
    apiRequest<{ deleted: boolean; keys: string[]; missing: string[] }>(
      `/deployments/${id}/secrets/${encodeURIComponent(key)}`,
      {
        method: "DELETE",
      }
    ),

  startFreshSession: async () => {
    const res = await apiRequest<{
      session_id?: string;
      closed_deployments?: string[];
      cancelled_tasks?: number;
    }>("/api/sessions/new", { method: "POST" });
    if (typeof window !== "undefined") {
      // Clear transient UI state/keys so no stale state leaks across sessions
      localStorage.removeItem("agentcloud_selected_repo");
      localStorage.removeItem("agentcloud_wizard_draft");
        sessionStorage.removeItem("agentcloud_wizard_draft");
      localStorage.removeItem("agentcloud_active_logs");
    }
    return res;
  },

  // Operational Lifecycle Controls
  start: (id: string) =>
    apiRequest<DeploymentRecord>(`/deployments/${id}/start`, {
      method: "POST",
    }),

  stop: (id: string) =>
    apiRequest<DeploymentRecord>(`/deployments/${id}/stop`, {
      method: "POST",
    }),

  redeploy: (id: string) =>
    apiRequest<DeploymentRecord>(`/deployments/${id}/redeploy`, {
      method: "POST",
    }),

  cancel: (id: string) =>
    apiRequest<{ deployment_id: string; state: string }>(
      `/deployments/${id}/cancel`,
      {
        method: "POST",
      }
    ),

  delete: (id: string) =>
    apiRequest<void>(`/deployments/${id}`, {
      method: "DELETE",
    }),

  // Logs
  getLogs: (id: string, tail: number = 200, signal?: AbortSignal) =>
    apiRequest<string>(`/deployments/${id}/logs?tail=${tail}`, { signal }),

  // Live homepage preview embedding preflight
  getPreviewPreflight: (id: string, options?: { refresh?: boolean }) =>
    apiRequest<PreviewPreflightResult>(
      `/deployments/${id}/preview-preflight${options?.refresh ? "?refresh=true" : ""}`
    ),

  // Remediation Agent specific endpoints
  getRemediationStatus: (deploymentId: string, signal?: AbortSignal) =>
    apiRequest<RemediationJobStatus>(`/remediate/${deploymentId}/status`, { signal }),

  getRemediationResult: (deploymentId: string, signal?: AbortSignal) =>
    apiRequest<RemediationJobResult>(`/remediate/${deploymentId}/result`, { signal }),

  getRemediationChanges: (deploymentId: string, signal?: AbortSignal) =>
    apiRequest<RemediationChangesResponse>(
      `/remediate/${deploymentId}/changes`,
      { signal }
    ),

  rerunRemediation: (deploymentId: string) =>
    apiRequest<RemediationJobStatus>(`/remediate/${deploymentId}`, {
      method: "POST",
    }),
};

