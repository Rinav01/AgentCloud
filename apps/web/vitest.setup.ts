import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

function createDefaultFetchMock() {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/api/auth/me") || url.endsWith("/auth/me")) {
      return {
        ok: false,
        status: 401,
        json: async () => ({ detail: "Not authenticated" }),
        text: async () => "Not authenticated",
      } as unknown as Response;
    }
    if (url.includes("/logs")) {
      return {
        ok: true,
        status: 200,
        json: async () => "",
        text: async () => "",
      } as unknown as Response;
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({}),
      text: async () => "{}",
    } as unknown as Response;
  });
}

global.fetch = createDefaultFetchMock() as unknown as typeof fetch;

beforeEach(() => {
  global.fetch = createDefaultFetchMock() as unknown as typeof fetch;
});

// Mock alert and confirm
window.alert = vi.fn();
window.confirm = vi.fn().mockReturnValue(true);

// Mock clipboard
Object.defineProperty(navigator, "clipboard", {
  value: {
    writeText: vi.fn().mockResolvedValue(undefined),
    readText: vi.fn().mockResolvedValue(""),
  },
  writable: true,
  configurable: true,
});

// Mock window.matchMedia
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

// Mock ResizeObserver
global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// Mock scrollTo
window.scrollTo = vi.fn();
Element.prototype.scrollTo = vi.fn();

// Suppress animation cancel AbortError emitted by happy-dom when motion unmounts
window.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
  const reason = event.reason as { name?: string; message?: string } | undefined;
  if (
    reason &&
    (reason.name === "AbortError" ||
      reason.message?.includes("animation was canceled"))
  ) {
    event.preventDefault();
  }
});

process.on("unhandledRejection", (reason: unknown) => {
  const err = reason as { name?: string; message?: string } | undefined;
  if (
    err &&
    (err.name === "AbortError" ||
      err.message?.includes("animation was canceled"))
  ) {
    return;
  }
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
