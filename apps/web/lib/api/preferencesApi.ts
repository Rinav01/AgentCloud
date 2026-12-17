import { apiRequest, hasAuthToken } from "./client";

export interface UserPreferences {
  onboarding_dismissed: boolean;
  projects_sort: "updated" | "name" | "status" | string;
  projects_filter: string;
  dismissed_tips: string[];
  [key: string]: unknown;
}

export interface InAppNotification {
  id: string;
  user_id: string;
  kind: "info" | "success" | "warning" | "error" | string;
  title: string;
  body: string;
  href: string | null;
  read: boolean;
  created_at: string | null;
}

export interface NotificationListResponse {
  notifications: InAppNotification[];
  unread_count: number;
}

const DEFAULT_PREFS: UserPreferences = {
  onboarding_dismissed: false,
  projects_sort: "updated",
  projects_filter: "All",
  dismissed_tips: [],
};

export const preferencesApi = {
  getPreferences: async (): Promise<UserPreferences> => {
    try {
      return await apiRequest<UserPreferences>("/api/users/me/preferences");
    } catch {
      return { ...DEFAULT_PREFS };
    }
  },

  updatePreferences: async (
    patch: Partial<UserPreferences>
  ): Promise<UserPreferences> => {
    return apiRequest<UserPreferences>("/api/users/me/preferences", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  listNotifications: async (limit = 30, signal?: AbortSignal): Promise<NotificationListResponse> => {
    try {
      return await apiRequest<NotificationListResponse>(
        `/api/users/me/notifications?limit=${limit}`,
        { signal }
      );
    } catch (err) {
      if ((err instanceof DOMException || err instanceof Error) && err.name === "AbortError") {
        throw err;
      }
      return { notifications: [], unread_count: 0 };
    }
  },

  markNotificationRead: async (id: string): Promise<{ marked_read: number }> => {
    return apiRequest<{ marked_read: number }>(
      `/api/users/me/notifications/${encodeURIComponent(id)}/read`,
      { method: "POST" }
    );
  },

  markAllNotificationsRead: async (): Promise<{ marked_read: number }> => {
    return apiRequest<{ marked_read: number }>(
      "/api/users/me/notifications/read-all",
      { method: "POST" }
    );
  },
};
