import { apiRequest } from "./client";

export interface SecurityAuditEvent {
  id: string;
  correlation_id: string;
  user_id: string | null;
  project_id: string | null;
  action: string;
  policy_decision: "ALLOW" | "BLOCK" | "REQUIRE_APPROVAL" | string;
  details: Record<string, unknown>;
  prev_hash: string;
  entry_hash: string;
  timestamp_utc: string | null;
}

export interface SecurityAuditListResponse {
  events: SecurityAuditEvent[];
  total: number;
}

export interface SecurityAuditVerifyResponse {
  intact: boolean;
  checked_count: number;
  error: string | null;
}

export interface AdminOverviewCounts {
  users: number;
  active_users: number;
  projects: number;
  running_apps: number;
  failed_last_24h: number;
  active_containers: number;
}

export interface AdminServiceHealth {
  name: string;
  status: "healthy" | "degraded" | "offline" | string;
  detail: string;
}

export interface AdminAttentionItem {
  id: string;
  severity: "error" | "warning" | "info" | string;
  category: string;
  title: string;
  detail: string;
  href: string;
  action_label: string;
}

export interface AdminOverviewResponse {
  counts: AdminOverviewCounts;
  services: AdminServiceHealth[];
  needs_attention: AdminAttentionItem[];
}

export interface ImpersonateStartResponse {
  target_user: {
    id: string;
    username: string;
    email: string;
  };
  read_only: boolean;
  expires_at: string;
}

export interface ImpersonateUserProjectsResponse {
  user: {
    id: string;
    username: string;
    email: string;
  };
  read_only: boolean;
  projects: Array<{
    id: string;
    name: string;
    slug: string;
    status: string;
    deployment_id: string | null;
    deployment_state: string | null;
    url: string | null;
    repo_full_name: string | null;
    updated_at: string | null;
  }>;
}

export const adminApi = {
  getOverview: async (): Promise<AdminOverviewResponse> => {
    return apiRequest<AdminOverviewResponse>("/api/admin/overview");
  },

  unlinkUserGithub: async (userId: string): Promise<{ unlinked: boolean; removed_connections: number }> => {
    return apiRequest<{ unlinked: boolean; removed_connections: number }>(
      `/api/admin/users/${encodeURIComponent(userId)}/github`,
      { method: "DELETE" }
    );
  },

  startImpersonation: async (userId: string, reason?: string): Promise<ImpersonateStartResponse> => {
    return apiRequest<ImpersonateStartResponse>("/api/admin/impersonate/start", {
      method: "POST",
      body: JSON.stringify({ user_id: userId, reason }),
    });
  },

  stopImpersonation: async (userId: string): Promise<{ stopped: boolean }> => {
    return apiRequest<{ stopped: boolean }>("/api/admin/impersonate/stop", {
      method: "POST",
      body: JSON.stringify({ user_id: userId }),
    });
  },

  getUserProjects: async (userId: string): Promise<ImpersonateUserProjectsResponse> => {
    return apiRequest<ImpersonateUserProjectsResponse>(
      `/api/admin/users/${encodeURIComponent(userId)}/projects`
    );
  },

  listSecurityAuditEvents: async (params?: {
    limit?: number;
    decision?: string;
    action?: string;
  }): Promise<SecurityAuditListResponse> => {
    const qs = new URLSearchParams();
    if (params?.limit) qs.set("limit", String(params.limit));
    if (params?.decision) qs.set("decision", params.decision);
    if (params?.action) qs.set("action", params.action);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiRequest<SecurityAuditListResponse>(`/api/admin/security-audit${suffix}`);
  },

  verifySecurityAuditChain: async (): Promise<SecurityAuditVerifyResponse> => {
    return apiRequest<SecurityAuditVerifyResponse>("/api/admin/security-audit/verify");
  },
};
