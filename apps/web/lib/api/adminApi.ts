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

export const adminApi = {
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
