import { apiRequest, setVerifiedSessionHint } from "./client";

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
  access_token?: string;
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

export const AUTH_CHANGED_EVENT = "agentcloud:auth-changed";

export interface ClientAuthState {
  authenticated: boolean;
  isAdmin: boolean;
  username: string | null;
  email: string | null;
}

let _inMemoryUser: UserResponse | null = null;

function setInMemoryUser(user: UserResponse | null): void {
  _inMemoryUser = user;
  setVerifiedSessionHint(Boolean(user));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
  }
}

export function readClientAuthState(): ClientAuthState {
  if (!_inMemoryUser) {
    return {
      authenticated: false,
      isAdmin: false,
      username: null,
      email: null,
    };
  }
  return {
    authenticated: true,
    isAdmin: (_inMemoryUser.role || "").toLowerCase() === "admin",
    username: _inMemoryUser.username || null,
    email: _inMemoryUser.email || null,
  };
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

    await authApi.getMe().catch(() => null);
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

    try {
      await authApi.login({ email: payload.email, password: payload.password });
    } catch {
      // ignore auto-login error if register succeeded
    }

    return res;
  },

  getMe: async (): Promise<UserResponse | null> => {
    try {
      const user = await apiRequest<UserResponse>("/api/auth/me");
      if (user) {
        setInMemoryUser(user);
        return user;
      }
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
          setInMemoryUser(normalized);
          return normalized;
        }
      } catch {
        // Neither user session nor GitHub App session is valid
      }
    }
    setInMemoryUser(null);
    return null;
  },

  /** Whether the backend has a GitHub OAuth App configured for "Sign in with GitHub". */
  getGithubLoginConfig: (): Promise<{ enabled: boolean }> =>
    apiRequest<{ enabled: boolean }>("/api/auth/github/config"),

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
      if (options?.notifyBackend) {
        void apiRequest("/api/auth/logout", {
          method: "POST",
          keepalive: true,
        }).catch(() => {});
      }
      setInMemoryUser(null);
    }
  },

  isAuthenticated: (): boolean => {
    return Boolean(_inMemoryUser);
  },

  getCachedUser: (): Partial<UserResponse> | null => {
    return _inMemoryUser;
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
    if (res) {
      setInMemoryUser(res);
    }
    return res;
  },
};
