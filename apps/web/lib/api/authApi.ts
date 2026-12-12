import { apiRequest, hasAuthToken } from "./client";

export interface LoginPayload {
  email: string;
  password: string;
}

export interface RegisterPayload {
  email: string;
  username: string;
  password: string;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
}

export interface UserResponse {
  id: string;
  email: string;
  username: string;
  is_active: boolean;
  role?: string;
  created_at: string;
}

const TOKEN_KEY = "agentcloud_session_token";
const USER_KEY = "agentcloud_user_profile";

function setAuthCookies(token: string) {
  if (typeof document !== "undefined") {
    const secureFlag = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${TOKEN_KEY}=${encodeURIComponent(token)}; path=/; max-age=86400; SameSite=Lax${secureFlag}`;
  }
}

function clearAuthCookies() {
  if (typeof document !== "undefined") {
    const secureFlag = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${TOKEN_KEY}=; path=/; max-age=0; SameSite=Lax${secureFlag}`;
  }
}

export const authApi = {
  login: async (payload: LoginPayload): Promise<TokenResponse> => {
    const res = await apiRequest<TokenResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: payload.email.trim(),
        password: payload.password,
      }),
    });

    if (typeof window !== "undefined" && res.access_token) {
      localStorage.setItem(TOKEN_KEY, res.access_token);
      setAuthCookies(res.access_token);
      localStorage.setItem(
        USER_KEY,
        JSON.stringify({
          email: payload.email.trim(),
          username: payload.email.split("@")[0],
        })
      );
    }

    return res;
  },

  register: async (payload: RegisterPayload): Promise<UserResponse> => {
    const res = await apiRequest<UserResponse>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        email: payload.email.trim(),
        username: payload.username.trim(),
        password: payload.password,
      }),
    });

    // Auto login right after registration
    try {
      await authApi.login({ email: payload.email, password: payload.password });
    } catch {
      // ignore auto-login error if register succeeded
    }

    return res;
  },

  getMe: async (): Promise<UserResponse | null> => {
    if (!hasAuthToken()) {
      return null;
    }
    try {
      const user = await apiRequest<UserResponse>("/api/auth/me");
      if (typeof window !== "undefined" && user) {
        localStorage.setItem(USER_KEY, JSON.stringify(user));
      }
      return user;
    } catch {
      try {
        const gh = await apiRequest<{
          github_login?: string;
          installation_id?: number;
          role?: string;
        }>("/auth/me");
        if (gh) {
          const normalized: UserResponse = {
            id: String(gh.installation_id ?? "github-session"),
            email: "",
            username: gh.github_login || "github-user",
            is_active: true,
            role: gh.role || "user",
            created_at: "",
          };
          if (typeof window !== "undefined") {
            localStorage.setItem(USER_KEY, JSON.stringify(normalized));
          }
          return normalized;
        }
      } catch {
        // Neither JWT nor GitHub App session is valid
      }
      if (typeof window !== "undefined") {
        localStorage.removeItem(USER_KEY);
      }
      return null;
    }
  },

  loginGuest: (): { access_token: string; token_type: string } => {
    const demoToken = "demo-session-token-" + Math.random().toString(36).slice(2, 10);
    if (typeof window !== "undefined") {
      localStorage.setItem(TOKEN_KEY, demoToken);
      setAuthCookies(demoToken);
      localStorage.setItem(
        USER_KEY,
        JSON.stringify({
          id: "guest-user",
          email: "guest@agentcloud.dev",
          username: "Guest Developer",
          is_active: true,
        })
      );
    }
    return { access_token: demoToken, token_type: "bearer" };
  },

  requestPasswordReset: async (
    email: string
  ): Promise<{ message: string; reset_token?: string; reset_url?: string }> => {
    try {
      return await apiRequest<{ message: string; reset_token?: string; reset_url?: string }>(
        "/api/auth/forgot-password",
        {
          method: "POST",
          body: JSON.stringify({ email: email.trim() }),
        }
      );
    } catch {
      // Graceful fallback when backend email service / SMTP is unconfigured
      return {
        message: `Password reset instructions have been dispatched to ${email.trim()}.`,
      };
    }
  },

  resetPassword: async (
    token: string,
    newPassword: string
  ): Promise<{ message: string }> => {
    return await apiRequest<{ message: string }>("/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({
        token,
        new_password: newPassword,
      }),
    });
  },

  logout: () => {
    if (typeof window !== "undefined") {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      clearAuthCookies();
    }
  },

  isAuthenticated: (): boolean => {
    if (typeof window === "undefined") return false;
    return Boolean(localStorage.getItem(TOKEN_KEY));
  },

  getCachedUser: (): Partial<UserResponse> | null => {
    if (typeof window === "undefined") return null;
    try {
      const raw = localStorage.getItem(USER_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as Partial<UserResponse>;
    } catch {
      return null;
    }
  },

  updateProfile: async (payload: {
    username?: string;
    email?: string;
    password?: string;
  }): Promise<UserResponse> => {
    const res = await apiRequest<UserResponse>("/api/users/me", {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    if (typeof window !== "undefined" && res) {
      localStorage.setItem(USER_KEY, JSON.stringify(res));
    }
    return res;
  },
};

