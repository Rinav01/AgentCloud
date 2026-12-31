import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { authApi } from "../../lib/api/authApi";
import { API_BASE_URL } from "../../lib/api/client";

describe("Auth API (authApi.ts)", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    localStorage.clear();
    document.cookie = "agentcloud_csrf=test-csrf-token; path=/";
    vi.restoreAllMocks();
  });

  afterEach(() => {
    authApi.logout({ notifyBackend: false });
    global.fetch = originalFetch;
  });

  it("login() sends credentials with credentials: include and does not store tokens in localStorage", async () => {
    const mockUser = {
      id: "user-123",
      email: "developer@example.com",
      username: "developer",
      is_active: true,
      role: "user",
      created_at: "2026-11-03T10:00:00Z",
    };

    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ access_token: "opaque-session-xyz", token_type: "bearer" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => mockUser,
      });

    await authApi.login({ email: "developer@example.com", password: "securepassword123" });

    expect(global.fetch).toHaveBeenNthCalledWith(
      1,
      `${API_BASE_URL}/api/auth/login`,
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        body: JSON.stringify({ email: "developer@example.com", password: "securepassword123" }),
      })
    );
    expect(localStorage.getItem("agentcloud_session_token")).toBeNull();
    expect(localStorage.getItem("agentcloud_user_profile")).toBeNull();
    expect(authApi.isAuthenticated()).toBe(true);
    expect(authApi.getCachedUser()?.email).toBe("developer@example.com");
  });

  it("register() sends payload to /api/auth/register and hydrates session via getMe()", async () => {
    const mockUser = {
      id: "user-123",
      email: "newuser@example.com",
      username: "newuser",
      is_active: true,
      role: "user",
      created_at: "2026-11-03T10:00:00Z",
    };

    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => mockUser,
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ access_token: "opaque-auto-login", token_type: "bearer" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => mockUser,
      });

    const res = await authApi.register({
      email: "newuser@example.com",
      username: "newuser",
      password: "securepassword123",
    });

    expect(res.email).toBe("newuser@example.com");
    expect(localStorage.getItem("agentcloud_session_token")).toBeNull();
    expect(authApi.isAuthenticated()).toBe(true);
  });

  it("requestPasswordReset() reports a failure instead of claiming an email was sent", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      headers: new Headers({ "content-type": "application/json" }),
      json: async () => ({ detail: "Password reset by email isn't available on this server." }),
      text: async () => JSON.stringify({ detail: "Password reset by email isn't available on this server." }),
    });

    await expect(authApi.requestPasswordReset("user@example.com")).rejects.toThrow(/isn't available/);
  });

  it("requestPasswordReset() sends email to /api/auth/forgot-password", async () => {
    const mockResponse = {
      message: "If an account is associated with user@example.com, password reset instructions have been sent.",
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockResponse,
    });

    const res = await authApi.requestPasswordReset("user@example.com");

    expect(global.fetch).toHaveBeenCalledWith(
      `${API_BASE_URL}/api/auth/forgot-password`,
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        body: JSON.stringify({ email: "user@example.com" }),
      })
    );
    expect(res.message).toContain("user@example.com");
  });

  it("resetPassword() sends token and new password to /api/auth/reset-password", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ message: "Password updated successfully" }),
    });

    const res = await authApi.resetPassword("reset-jwt-token-abc", "NewSecurePassword789!");

    expect(global.fetch).toHaveBeenCalledWith(
      `${API_BASE_URL}/api/auth/reset-password`,
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        body: JSON.stringify({
          token: "reset-jwt-token-abc",
          new_password: "NewSecurePassword789!",
        }),
      })
    );
    expect(res.message).toBe("Password updated successfully");
  });

  it("logout() notifies backend with CSRF header and clears in-memory session state", async () => {
    const mockUser = {
      id: "user-123",
      email: "developer@example.com",
      username: "developer",
      is_active: true,
      role: "user",
      created_at: "2026-11-03T10:00:00Z",
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockUser,
    });

    await authApi.getMe();
    expect(authApi.isAuthenticated()).toBe(true);

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: "logged_out" }),
    });

    authApi.logout({ notifyBackend: true });
    await vi.waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        `${API_BASE_URL}/api/auth/logout`,
        expect.objectContaining({
          method: "POST",
          credentials: "include",
          headers: expect.objectContaining({
            "X-CSRF-Token": "test-csrf-token",
          }),
        })
      );
    });
    expect(authApi.isAuthenticated()).toBe(false);
  });
});
