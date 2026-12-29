import { apiRequest } from "./client";

export interface AccountApp {
  id: string;
  name: string;
  state: string;
  url: string | null;
  has_database: boolean;
}

export interface DeletionPreview {
  apps: AccountApp[];
  shared_apps: AccountApp[];
  blocked_reason: string | null;
  confirm_with: "password" | "username";
}

export const ABUSE_REASONS = {
  phishing: "Phishing or a fake sign-in page",
  malware: "Malware or an attack on others",
  illegal: "Illegal content",
  copyright: "Copyright",
  privacy: "Shares private information",
  other: "Something else",
} as const;

export interface AbuseReport {
  app: string;
  reason: keyof typeof ABUSE_REASONS;
  details: string;
  contact?: string;
  request_id?: string;
}

// Every app is stopped and removed before the answer comes, which can take minutes.
const DELETE_TIMEOUT_MS = 10 * 60_000;

export const accountApi = {
  exportData: () => apiRequest<unknown>("/api/users/me/export"),

  // Not preferencesApi: that answers with defaults when the request fails, which would show "off" wrongly.
  aiMemoryEnabled: async () =>
    (await apiRequest<{ ai_memory?: unknown }>("/api/users/me/preferences")).ai_memory === true,

  setAiMemory: (enabled: boolean) =>
    apiRequest<unknown>("/api/users/me/preferences", {
      method: "PATCH",
      body: JSON.stringify({ ai_memory: enabled }),
    }),

  deleteAiMemory: () => apiRequest<unknown>("/api/users/me/ai-memory", { method: "DELETE" }),

  deletionPreview: () => apiRequest<DeletionPreview>("/api/users/me/deletion-preview"),

  deleteAccount: (payload: { password?: string; username?: string; app_ids: string[] }) =>
    apiRequest<{ deleted: boolean; apps_removed: number }>("/api/users/me/delete", {
      method: "POST",
      body: JSON.stringify(payload),
      timeoutMs: DELETE_TIMEOUT_MS,
    }),

  reportAbuse: (report: AbuseReport) =>
    apiRequest<{ received: boolean }>("/api/abuse-reports", {
      method: "POST",
      body: JSON.stringify(report),
    }),
};
