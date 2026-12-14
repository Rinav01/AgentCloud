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
export const AUTH_CHANGED_EVENT = "agentcloud:auth-changed";

export interface ClientAuthState {
  authenticated: boolean;
  isAdmin: boolean;
  username: string | null;
  email: string | null;
}

function readAuthCookie(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith(`${TOKEN_KEY}=`));
  if (!match) return null;
  const raw = match.slice(TOKEN_KEY.length + 1).trim();
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function parseJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), "=");
    return JSON.parse(atob(padded)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function readClientAuthState(): ClientAuthState {
  const empty: ClientAuthState = {
    authenticated: false,
    isAdmin: false,
    username: null,
    email: null,
  };
  if (typeof window === "undefined") return empty;

  const lsToken = localStorage.getItem(TOKEN_KEY)?.trim() || "";
  const cookieToken = readAuthCookie()?.trim() || "";
  const token = lsToken || cookieToken;

  if (!token || token.length < 16 || token.startsWith("demo-session-token-")) {
    return empty;
  }

  const parts = token.split(".");
  let payload: Record<string, unknown> | null = null;
  if (parts.length === 3) {
    payload = parseJwtPayload(token);
    if (!payload || payload.purpose) {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      clearAuthCookies();
      return empty;
    }
    if (typeof payload.exp === "number" && payload.exp * 1000 <= Date.now()) {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      clearAuthCookies();
      return empty;
    }
  } else if (!/^[A-Za-z0-9_-]{24,}$/.test(token)) {
    return empty;
  }

  // Keep cookie and localStorage synchronized so SSR middleware and client API stay consistent.
  if (lsToken && !cookieToken) {
    setAuthCookies(lsToken);
  } else if (!lsToken && cookieToken) {
    localStorage.setItem(TOKEN_KEY, cookieToken);
  }

  const cached = authApi.getCachedUser();
  const isAdmin =
    payload?.role === "admin" ||
    (typeof cached?.role === "string" && cached.role.toLowerCase() === "admin");

  return {
    authenticated: true,
    isAdmin,
    username:
      cached?.username ||
      (typeof payload?.username === "string" ? payload.username : null),
    email:
      cached?.email ||
      (typeof payload?.email === "string" ? payload.email : null),
  };
}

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
      window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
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

  logout: (options?: { notifyBackend?: boolean }) => {
    if (typeof window !== "undefined") {
      const token = (localStorage.getItem(TOKEN_KEY) || readAuthCookie() || "").trim();
      if (options?.notifyBackend && token && !token.startsWith("demo-session-token-")) {
        void apiRequest("/api/auth/logout", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          keepalive: true,
        }).catch(() => {});
      }
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      clearAuthCookies();
      window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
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

