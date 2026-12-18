import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import {
  apiRequest,
  ApiError,
  API_BASE_URL,
  AUTH_UNAUTHORIZED_EVENT,
} from "../../lib/api/client";

describe("API Client (client.ts)", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("should make a GET request and parse JSON response", async () => {
    const mockData = { message: "success", status: 200 };
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockData,
    });

    const result = await apiRequest<{ message: string; status: number }>("/test-endpoint");

    expect(global.fetch).toHaveBeenCalledWith(
      `${API_BASE_URL}/test-endpoint`,
      expect.objectContaining({
        headers: {
          "Content-Type": "application/json",
        },
      })
    );
    expect(result).toEqual(mockData);
  });

  it("should send credentials: include and X-CSRF-Token on mutations without localStorage Bearer headers", async () => {
    localStorage.setItem("agentcloud_session_token", "ignored-legacy-token");
    document.cookie = "agentcloud_csrf=csrf-abc-123; path=/";

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
    });

    await apiRequest("/secure-endpoint", { method: "POST", body: JSON.stringify({ a: 1 }) });

    expect(global.fetch).toHaveBeenCalledWith(
      `${API_BASE_URL}/secure-endpoint`,
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": "csrf-abc-123",
        },
      })
    );
  });

  it("should handle 204 No Content response", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 204,
    });

    const result = await apiRequest<void>("/no-content-endpoint");
    expect(result).toEqual({});
  });

  it("should throw ApiError with detail message on HTTP failure", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ detail: "Deployment resource not found" }),
    });

    await expect(apiRequest("/deployments/non-existent")).rejects.toThrow("Deployment resource not found");
  });

  it("should throw ApiError with status 0 on network disconnect", async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error("Network connection dropped"));

    await expect(apiRequest("/unreachable")).rejects.toThrow("Network connection dropped");
  });

  it("should rethrow AbortError when caller AbortSignal aborts", async () => {
    const controller = new AbortController();
    global.fetch = vi.fn((_url, init?: RequestInit) => {
      return new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    }) as unknown as typeof fetch;

    const promise = apiRequest("/slow-endpoint", { signal: controller.signal });
    controller.abort();

    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
  });

  it("should throw ApiError 408 when request exceeds timeoutMs", async () => {
    vi.useFakeTimers();
    try {
      global.fetch = vi.fn((_url, init?: RequestInit) => {
        return new Promise((_, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      }) as unknown as typeof fetch;

      const promise = apiRequest("/timeout-endpoint", { timeoutMs: 250 });
      const expectation = expect(promise).rejects.toMatchObject({
        status: 408,
        message: "Request timed out",
      });
      await vi.advanceTimersByTimeAsync(300);
      await expectation;
    } finally {
      vi.useRealTimers();
    }
  });

  it("should dispatch AUTH_UNAUTHORIZED_EVENT on 401 for protected endpoints", async () => {
    const onUnauthorized = vi.fn();
    window.addEventListener(AUTH_UNAUTHORIZED_EVENT, onUnauthorized);
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ detail: "Session expired" }),
    });

    await expect(apiRequest("/api/projects")).rejects.toThrow("Session expired");
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    window.removeEventListener(AUTH_UNAUTHORIZED_EVENT, onUnauthorized);
  });
});

