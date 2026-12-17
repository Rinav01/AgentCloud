import { getActiveImpersonation } from "@/lib/impersonate";

const CONFIGURED_BASE_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "";

function isLocalHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

function resolveBaseUrl(): string {
  if (typeof window === "undefined") {
    return CONFIGURED_BASE_URL || "http://localhost:8000";
  }
  if (!CONFIGURED_BASE_URL) {
    return "";
  }
  try {
    const parsed = new URL(CONFIGURED_BASE_URL);
    if (isLocalHostname(parsed.hostname) && !isLocalHostname(window.location.hostname)) {
      return "";
    }
  } catch {
    // Keep configured value if relative or non-URL
  }
  return CONFIGURED_BASE_URL;
}

const BASE_URL = resolveBaseUrl();
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const CSRF_EXEMPT_ENDPOINTS = new Set([
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/forgot-password",
  "/api/auth/reset-password",
  "/auth/session",
]);
const UNAUTH_SILENT_ENDPOINTS = new Set([
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/me",
  "/auth/me",
]);

export const AUTH_UNAUTHORIZED_EVENT = "agentcloud:unauthorized";

let _verifiedSessionActive = false;

export function setVerifiedSessionHint(active: boolean): void {
  _verifiedSessionActive = active;
}

export function hasAuthToken(): boolean {
  return _verifiedSessionActive;
}

export class ApiError extends Error {
  status: number;
  data: unknown;

  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.data = data;
  }
}

function buildUrl(endpoint: string): string {
  const cleanEndpoint = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
  return BASE_URL ? `${BASE_URL.replace(/\/$/, "")}${cleanEndpoint}` : cleanEndpoint;
}

export function readCsrfCookie(): string | null {
  if (typeof document === "undefined") return null;
  for (const name of ["__Host-agentcloud_csrf", "agentcloud_csrf"]) {
    const match = document.cookie
      .split("; ")
      .find((row) => row.startsWith(`${name}=`));
    if (match) {
      const val = match.slice(name.length + 1).trim();
      if (val) {
        try {
          return decodeURIComponent(val);
        } catch {
          return val;
        }
      }
    }
  }
  return null;
}

async function ensureCsrfToken(): Promise<string | null> {
  const existing = readCsrfCookie();
  if (existing) return existing;
  if (typeof window === "undefined") return null;
  try {
    const res = await fetch(buildUrl("/auth/csrf"), {
      method: "GET",
      credentials: "include",
    });
    if (res.ok) {
      const data = (await res.json()) as { csrf_token?: string };
      return data?.csrf_token || readCsrfCookie();
    }
  } catch {
    // Ignore CSRF bootstrap failure; backend will enforce if required
  }
  return readCsrfCookie();
}

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
let _lastUnauthorizedDispatchAt = 0;

export async function apiRequest<T>(
  endpoint: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, signal: callerSignal, ...fetchOptions } = options;
  const cleanEndpoint = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
  const url = buildUrl(cleanEndpoint);
  const method = (fetchOptions.method || "GET").toUpperCase();

  let csrfHeader: Record<string, string> = {};
  if (MUTATING_METHODS.has(method) && !CSRF_EXEMPT_ENDPOINTS.has(cleanEndpoint)) {
    const csrfToken = await ensureCsrfToken();
    if (csrfToken) {
      csrfHeader = { "X-CSRF-Token": csrfToken };
    }
  }

  const activeImpersonation = getActiveImpersonation();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...csrfHeader,
    ...(activeImpersonation ? { "X-AgentCloud-Impersonate-ReadOnly": "1" } : {}),
    ...((fetchOptions.headers as Record<string, string>) || {}),
  };

  const controller = new AbortController();
  let timedOut = false;
  let abortedByCaller = false;

  const onCallerAbort = () => {
    abortedByCaller = true;
    controller.abort(callerSignal?.reason);
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      abortedByCaller = true;
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }

  const timeoutHandle =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    const res = await fetch(url, {
      ...fetchOptions,
      method,
      credentials: "include",
      headers,
      signal: controller.signal,
    });

    if (!res.ok) {
      if (
        res.status === 401 &&
        typeof window !== "undefined" &&
        !UNAUTH_SILENT_ENDPOINTS.has(cleanEndpoint)
      ) {
        setVerifiedSessionHint(false);
        const now = Date.now();
        if (now - _lastUnauthorizedDispatchAt > 500) {
          _lastUnauthorizedDispatchAt = now;
          window.dispatchEvent(new Event(AUTH_UNAUTHORIZED_EVENT));
        }
      }

      let errorBody: unknown;
      try {
        errorBody = await res.json();
      } catch {
        errorBody = await res.text();
      }

      const message =
        typeof errorBody === "object" && errorBody !== null && "detail" in errorBody
          ? String((errorBody as { detail: unknown }).detail)
          : `Request failed with status ${res.status}`;

      throw new ApiError(message, res.status, errorBody);
    }

    if (res.status === 204) {
      return {} as T;
    }

    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof ApiError) {
      throw err;
    }
    if (abortedByCaller) {
      throw err instanceof Error ? err : new DOMException("The operation was aborted.", "AbortError");
    }
    if (timedOut) {
      throw new ApiError("Request timed out", 408);
    }
    throw new ApiError(
      err instanceof Error ? err.message : "Network error connecting to backend",
      0
    );
  } finally {
    if (timeoutHandle !== null) {
      clearTimeout(timeoutHandle);
    }
    if (callerSignal) {
      callerSignal.removeEventListener("abort", onCallerAbort);
    }
  }
}

export const backendApi = {
  get: <T>(endpoint: string, options: RequestInit = {}): Promise<T> =>
    apiRequest<T>(endpoint, { ...options, method: "GET" }),
  post: <T>(endpoint: string, body?: unknown, options: RequestInit = {}): Promise<T> =>
    apiRequest<T>(endpoint, {
      ...options,
      method: "POST",
      body: body !== undefined ? JSON.stringify(body) : options.body,
    }),
  put: <T>(endpoint: string, body?: unknown, options: RequestInit = {}): Promise<T> =>
    apiRequest<T>(endpoint, {
      ...options,
      method: "PUT",
      body: body !== undefined ? JSON.stringify(body) : options.body,
    }),
  patch: <T>(endpoint: string, body?: unknown, options: RequestInit = {}): Promise<T> =>
    apiRequest<T>(endpoint, {
      ...options,
      method: "PATCH",
      body: body !== undefined ? JSON.stringify(body) : options.body,
    }),
  delete: <T>(endpoint: string, options: RequestInit = {}): Promise<T> =>
    apiRequest<T>(endpoint, { ...options, method: "DELETE" }),
};

export const API_BASE_URL = BASE_URL;
