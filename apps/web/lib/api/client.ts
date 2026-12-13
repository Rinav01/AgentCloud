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
    // Avoid mixed-content / unreachable localhost requests when the UI is opened via a public or LAN domain;
    // Next.js rewrites proxy /api/* and /deployments/* to BACKEND_INTERNAL_URL on the same origin.
    if (isLocalHostname(parsed.hostname) && !isLocalHostname(window.location.hostname)) {
      return "";
    }
  } catch {
    // Keep configured value if relative or non-URL
  }
  return CONFIGURED_BASE_URL;
}

const BASE_URL = resolveBaseUrl();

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

function readCookieSessionToken(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith("agentcloud_session_token="));
  if (!match) return null;
  const val = match.slice("agentcloud_session_token=".length).trim();
  return val ? decodeURIComponent(val) : null;
}

function getSessionToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("agentcloud_session_token") || readCookieSessionToken();
}

function getAuthHeader(): Record<string, string> {
  const token = getSessionToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function apiRequest<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const cleanEndpoint = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
  const url = BASE_URL
    ? `${BASE_URL.replace(/\/$/, "")}${cleanEndpoint}`
    : cleanEndpoint;

  const activeImpersonation = getActiveImpersonation();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...getAuthHeader(),
    ...(activeImpersonation ? { "X-AgentCloud-Impersonate-ReadOnly": "1" } : {}),
    ...((options.headers as Record<string, string>) || {}),
  };

  try {
    const res = await fetch(url, {
      ...options,
      headers,
    });

    if (!res.ok) {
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
    throw new ApiError(
      err instanceof Error ? err.message : "Network error connecting to backend",
      0
    );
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

export function hasAuthToken(): boolean {
  return Boolean(getSessionToken());
}

export const API_BASE_URL = BASE_URL;

