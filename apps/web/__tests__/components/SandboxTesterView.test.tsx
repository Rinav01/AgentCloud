import type { ReactElement } from "react";
import { describe, it, expect, vi } from "vitest";
import { render as rtlRender, screen, fireEvent } from "@testing-library/react";
import { TestQueryProvider } from "../testUtils";
import SandboxTesterView from "../../components/sandbox/SandboxTesterView";

const render = (ui: ReactElement) => rtlRender(ui, { wrapper: TestQueryProvider });
import { TestResult } from "../../lib/api/types";

describe("SandboxTesterView Component", () => {
  const mockTestResult: TestResult = {
    passed: true,
    exit_code: 0,
    stdout: "All smoke tests passed",
    stderr: "",
    duration_ms: 3500,
    port: 8000,
    error_summary: null,
  };

  const customLogs = [
    "[SANDBOX:INIT] Spawning isolated ephemeral container sandbox...",
    "[PROBE:HEALTH] Received HTTP 200 OK - Health probe succeeded.",
    "[DOCKER:BUILD] Successfully built image",
  ];

  it("renders sandbox ID, port, and health probe check", () => {
    render(
      <SandboxTesterView
        deploymentId="dep-1"
        sandboxId="sbx-custom-99"
        pipelineState="TESTING"
        testResult={mockTestResult}
        logs={customLogs}
      />
    );

    expect(screen.getByText("Sandbox Tester")).toBeInTheDocument();
    expect(screen.getByText("sbx-custom-99")).toBeInTheDocument();
    expect(screen.getByText("Port 8000")).toBeInTheDocument();
    // The result reports no HTTP status, so none is invented.
    expect(screen.getByText("Checks passed (no HTTP status reported)")).toBeInTheDocument();
    expect(screen.queryByText("HTTP 200 OK")).not.toBeInTheDocument();
    expect(screen.getByText("0.0.0.0:8000")).toBeInTheDocument();
    expect(screen.getByText("Passed All Checks")).toBeInTheDocument();
  });

  it("shows the HTTP status the probe actually reported", () => {
    render(
      <SandboxTesterView
        deploymentId="dep-1"
        sandboxId="sbx-custom-99"
        pipelineState="TESTING"
        testResult={{ ...mockTestResult, probe_status: "HTTP 204 No Content", probe_status_code: 204 }}
        logs={customLogs}
      />
    );
    expect(screen.getByText("HTTP 204 No Content")).toBeInTheDocument();
  });

  it("never claims a port or passing checks when nothing was reported", () => {
    render(<SandboxTesterView deploymentId="dep-1" pipelineState="RUNNING" logs={[]} />);
    expect(screen.getByText("Port not reported")).toBeInTheDocument();
    expect(screen.queryByText("HTTP 200 OK")).not.toBeInTheDocument();
    expect(screen.queryByText(/Health probes succeeded/)).not.toBeInTheDocument();
  });

  it("renders terminal logs and filters by search text", () => {
    render(
      <SandboxTesterView
        deploymentId="dep-1"
        sandboxId="sbx-custom-99"
        logs={customLogs}
      />
    );

    expect(screen.getByText(/Spawning isolated ephemeral container/)).toBeInTheDocument();
    expect(screen.getByText(/Received HTTP 200 OK/)).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText("Filter logs...");
    fireEvent.change(searchInput, { target: { value: "PROBE" } });

    expect(screen.getByText(/Received HTTP 200 OK/)).toBeInTheDocument();
    expect(screen.queryByText(/Spawning isolated ephemeral container/)).not.toBeInTheDocument();
  });

  it("toggles auto-scroll button state", () => {
    render(
      <SandboxTesterView
        deploymentId="dep-1"
        sandboxId="sbx-custom-99"
      />
    );

    const autoScrollBtn = screen.getByRole("button", { name: /Auto-Scroll: ON/i });
    expect(autoScrollBtn).toBeInTheDocument();

    fireEvent.click(autoScrollBtn);
    expect(screen.getByRole("button", { name: /Auto-Scroll: OFF/i })).toBeInTheDocument();
  });

  it("displays defect alert card when tests fail", () => {
    const failedResult: TestResult = {
      passed: false,
      exit_code: 1,
      stdout: "",
      stderr: "Timeout",
      duration_ms: 30000,
      port: 8000,
      error_summary: "Container health check timed out after 30 seconds on port 8000",
    };

    render(
      <SandboxTesterView
        deploymentId="dep-1"
        sandboxId="sbx-fail"
        pipelineState="FAILED"
        testResult={failedResult}
      />
    );

    expect(screen.getByText("Defect Detected in Ephemeral Sandbox")).toBeInTheDocument();
    expect(
      screen.getByText("Container health check timed out after 30 seconds on port 8000")
    ).toBeInTheDocument();
    expect(screen.getByText("Verification Failed")).toBeInTheDocument();
  });

  it("triggers onRerunTests callback when button is clicked", () => {
    const onRerun = vi.fn();
    render(
      <SandboxTesterView
        deploymentId="dep-1"
        onRerunTests={onRerun}
      />
    );

    const rerunBtn = screen.getByRole("button", { name: /Rerun Test Suite/i });
    fireEvent.click(rerunBtn);

    expect(onRerun).toHaveBeenCalledTimes(1);
  });
});

