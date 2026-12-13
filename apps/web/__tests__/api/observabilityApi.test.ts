import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import {
  observabilityApi,
  COMPONENT_COLORS,
  getComponentColor,
} from "../../lib/api/observabilityApi";
import { API_BASE_URL } from "../../lib/api/client";

describe("Observability API (observabilityApi.ts)", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("should fetch server metrics with default history and limit", async () => {
    const mockData = {
      timestamp: "2026-11-05T12:00:00Z",
      host_history: [
        {
          timestamp: "2026-11-05T12:00:00Z",
          cpu_percent: 1.5,
          cpu_cores: 8,
          memory_used_mb: 4000,
          memory_total_mb: 16000,
          memory_percent: 25.0,
          disk_used_gb: 50,
          disk_total_gb: 500,
          disk_percent: 10.0,
          load_1m: 0.1,
          load_5m: 0.15,
          load_15m: 0.2,
        },
      ],
      components_history: {
        "app-archnet-backend": [
          {
            id: "app-archnet-backend",
            name: "app-archnet-backend",
            role: "deployed_app",
            status: "RUNNING",
            timestamp: "2026-11-05T12:00:00Z",
            cpu_percent: 0.5,
            memory_mb: 120,
            memory_limit_mb: 16000,
            pids: 5,
            net_rx_kb: 100,
            net_tx_kb: 50,
          },
        ],
      },
      latest_components: {
        "app-archnet-backend": {
          id: "app-archnet-backend",
          name: "app-archnet-backend",
          role: "deployed_app",
          status: "RUNNING",
          timestamp: "2026-11-05T12:00:00Z",
          cpu_percent: 0.5,
          memory_mb: 120,
          memory_limit_mb: 16000,
          pids: 5,
          net_rx_kb: 100,
          net_tx_kb: 50,
        },
      },
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockData,
    });

    const result = await observabilityApi.getServerMetrics();

    expect(global.fetch).toHaveBeenCalledWith(
      `${API_BASE_URL}/observability/server?history=true&limit=60`,
      expect.objectContaining({
        headers: expect.objectContaining({
          "Content-Type": "application/json",
        }),
      })
    );
    expect(result).toEqual(mockData);
  });

  it("should fetch server metrics with custom options", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ timestamp: "now" }),
    });

    await observabilityApi.getServerMetrics({ history: false, limit: 30 });

    expect(global.fetch).toHaveBeenCalledWith(
      `${API_BASE_URL}/observability/server?history=false&limit=30`,
      expect.any(Object)
    );
  });

  it("should fetch component processes by container name", async () => {
    const mockProcData = {
      name: "app-archnet-backend",
      processes: [
        {
          pid: 1024,
          command: "uvicorn app.main:app",
          cpu_percent: 1.2,
          status: "R",
        },
      ],
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockProcData,
    });

    const result = await observabilityApi.getComponentProcesses("app-archnet-backend");

    expect(global.fetch).toHaveBeenCalledWith(
      `${API_BASE_URL}/observability/components/app-archnet-backend/processes`,
      expect.any(Object)
    );
    expect(result).toEqual(mockProcData);
  });

  it("should resolve designated and fallback component colors", () => {
    expect(getComponentColor("app-archnet-frontend")).toBe(COMPONENT_COLORS["app-archnet-frontend"]);
    expect(getComponentColor("agentcloud-postgres-1")).toBe(COMPONENT_COLORS["agentcloud-postgres-1"]);
    expect(getComponentColor("HOST_SYSTEM")).toBe(COMPONENT_COLORS["HOST_SYSTEM"]);

    // Prefix/substring matching
    expect(getComponentColor("custom-app-archnet-backend-worker")).toBe(COMPONENT_COLORS["app-archnet-backend"]);

    // Fallback deterministic color
    const customColor = getComponentColor("unknown-random-container");
    expect(typeof customColor).toBe("string");
    expect(customColor.startsWith("#")).toBe(true);
  });
});

