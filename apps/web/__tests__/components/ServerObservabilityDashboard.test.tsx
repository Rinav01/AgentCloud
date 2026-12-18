import type { ReactElement } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { TestQueryProvider } from "../testUtils";
import ServerObservabilityDashboard from "../../components/observability/ServerObservabilityDashboard";

const render = (ui: ReactElement) => rtlRender(ui, { wrapper: TestQueryProvider });
import { observabilityApi } from "../../lib/api/observabilityApi";

describe("ServerObservabilityDashboard Component", () => {
  const mockServerMetrics = {
    timestamp: "2026-11-05T12:00:00Z",
    host_history: [
      {
        timestamp: "2026-11-05T12:00:00Z",
        cpu_percent: 12.4,
        cpu_cores: 16,
        memory_used_mb: 8192,
        memory_total_mb: 32768,
        memory_percent: 25.0,
        disk_used_gb: 120,
        disk_total_gb: 512,
        disk_percent: 23.4,
        load_1m: 0.45,
        load_5m: 0.32,
        load_15m: 0.28,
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
          cpu_percent: 1.8,
          memory_mb: 145.2,
          memory_limit_mb: 32768,
          pids: 8,
          net_rx_kb: 240,
          net_tx_kb: 180,
        },
      ],
      "app-archnet-frontend": [
        {
          id: "app-archnet-frontend",
          name: "app-archnet-frontend",
          role: "deployed_app",
          status: "RUNNING",
          timestamp: "2026-11-05T12:00:00Z",
          cpu_percent: 0.6,
          memory_mb: 85.0,
          memory_limit_mb: 32768,
          pids: 12,
          net_rx_kb: 320,
          net_tx_kb: 410,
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
        cpu_percent: 1.8,
        memory_mb: 145.2,
        memory_limit_mb: 32768,
        pids: 8,
        net_rx_kb: 240,
        net_tx_kb: 180,
      },
      "app-archnet-frontend": {
        id: "app-archnet-frontend",
        name: "app-archnet-frontend",
        role: "deployed_app",
        status: "RUNNING",
        timestamp: "2026-11-05T12:00:00Z",
        cpu_percent: 0.6,
        memory_mb: 85.0,
        memory_limit_mb: 32768,
        pids: 12,
        net_rx_kb: 320,
        net_tx_kb: 410,
      },
    },
  };

  const mockProcesses = {
    name: "app-archnet-backend",
    processes: [
      {
        pid: 24501,
        command: "python -m uvicorn app.main:app",
        cpu_percent: 1.5,
        status: "Running",
      },
    ],
  };

  beforeEach(() => {
    vi.spyOn(observabilityApi, "getServerMetrics").mockResolvedValue(mockServerMetrics);
    vi.spyOn(observabilityApi, "getComponentProcesses").mockResolvedValue(mockProcesses);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders host allocation KPI cards with correct metrics", async () => {
    render(<ServerObservabilityDashboard />);

    await waitFor(() => {
      expect(screen.getByText("Host CPU Usage")).toBeInTheDocument();
      expect(screen.getAllByText("12.4%").length).toBeGreaterThan(0);
      expect(screen.getByText("16 Cores")).toBeInTheDocument();
      expect(screen.getByText("Host Memory (RAM)")).toBeInTheDocument();
      expect(screen.getByText("25.0%")).toBeInTheDocument();
    });
  });

  it("renders active components inventory cards and allows inspecting processes", async () => {
    render(<ServerObservabilityDashboard />);

    await waitFor(() => {
      expect(screen.getByText("Active Deployment Components Inventory")).toBeInTheDocument();
      expect(screen.getAllByText("app-archnet-backend").length).toBeGreaterThan(0);
      expect(screen.getAllByText("app-archnet-frontend").length).toBeGreaterThan(0);
    });

    // Check process inspector section
    expect(screen.getByText("Component Process Telemetry Drill-Down")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("python -m uvicorn app.main:app")).toBeInTheDocument();
      expect(screen.getByText("24501")).toBeInTheDocument();
    });
  });

  it("switches metric type between CPU and Memory", async () => {
    render(<ServerObservabilityDashboard />);

    await waitFor(() => {
      expect(screen.getByText("Real-Time Resource Telemetry Curves")).toBeInTheDocument();
    });

    const memButton = screen.getByRole("button", { name: /Memory Usage \(MB\)/i });
    await act(async () => {
      fireEvent.click(memButton);
    });

    // Verify switch
    expect(memButton).toHaveClass("text-indigo-300");
  });

  it("switches between Server Telemetry and Sandbox Security tabs", async () => {
    render(<ServerObservabilityDashboard />);

    await waitFor(() => {
      expect(screen.getByText("Server & Multi-Component Telemetry")).toBeInTheDocument();
    });

    const sandboxTab = screen.getByRole("button", { name: /Sandbox Security Posture/i });
    await act(async () => {
      fireEvent.click(sandboxTab);
    });

    expect(screen.getByText("100% Hermetic")).toBeInTheDocument();
    expect(screen.getByText("512 MB Hard Cap")).toBeInTheDocument();
    expect(screen.getByText("1.0 vCPU")).toBeInTheDocument();
    expect(screen.getByText("UID 1001 Non-Root")).toBeInTheDocument();
  });
});
