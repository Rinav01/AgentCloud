import React from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import RemediationAgentView from "@/components/remediation/RemediationAgentView";
import RedeployProgressTracker from "@/components/remediation/RedeployProgressTracker";
import RemediationProgressTracker from "@/components/remediation/RemediationProgressTracker";
import { parseRemediationProgress } from "@/lib/deployment/remediationProgress";
import { parseRedeployProgress } from "@/lib/deployment/redeployProgress";
import { MotionEngineProvider } from "@/lib/motion-engine";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import type { LogLine } from "@/lib/hooks/useDeploymentStream";

vi.mock("@/lib/api/deploymentsApi", () => ({
  deploymentsApi: {
    approve: vi.fn(),
    reject: vi.fn(),
    rerunRemediation: vi.fn(),
    redeploy: vi.fn(),
    openPr: vi.fn(),
    retryFromLastGoodImage: vi.fn(),
  },
}));

function makeLog(id: string, message: string, timestamp = "16:15:01"): LogLine {
  return { id, timestamp, level: "INFO", message };
}

describe("RemediationProgressTracker & Live Progress Parser", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("parseRemediationProgress stays idle when FAILED has no active remediation", () => {
    const res = parseRemediationProgress({
      pipelineState: "FAILED",
      liveLogs: [],
    });

    expect(res.isActive).toBe(false);
    expect(res.isCompleted).toBe(false);
    expect(res.progressPct).toBe(0);
    expect(res.liveToolEvents).toHaveLength(0);
  });

  it("parseRemediationProgress advances phases 0 -> 4 across backend SSE logs and extracts files", () => {
    const logs: LogLine[] = [
      makeLog("1", "[REMEDIATE] Attempt 2/3 in sbx-1 (stage=build, class=DOCKER)..."),
      makeLog("2", "[MEMORY] Recalled 2 past memory item(s) from Hindsight (14ms)"),
      makeLog("3", "[REMEDIATE:THINK] Diagnosing failure & planning patch (attempt 2)..."),
      makeLog("4", "[REMEDIATE:TOOL:START] read_file (Dockerfile)"),
      makeLog("5", "[REMEDIATE:TOOL:START] write_file (Dockerfile)"),
      makeLog("6", "[REMEDIATE:TOOL] write_file -> Wrote Dockerfile"),
      makeLog("7", "[REMEDIATE:VERIFY] Patch synthesized (1 file(s)) — validating changes in sandbox..."),
    ];

    const activeRes = parseRemediationProgress({
      pipelineState: "REMEDIATING",
      liveLogs: logs,
    });

    expect(activeRes.isActive).toBe(true);
    expect(activeRes.attempt).toBe(2);
    expect(activeRes.maxAttempts).toBe(3);
    expect(activeRes.activePhase).toBe("verify");
    expect(activeRes.activePhaseIndex).toBe(3);
    expect(activeRes.progressPct).toBeGreaterThanOrEqual(80);
    expect(activeRes.progressPct).toBeLessThanOrEqual(96);
    expect(activeRes.filesTouched).toContain("Dockerfile");
    expect(activeRes.toolCallCount).toBe(2);
    expect(activeRes.currentActionLabel).toContain("validating changes in sandbox");

    const completedRes = parseRemediationProgress({
      pipelineState: "AWAITING_APPROVAL",
      liveLogs: [...logs, makeLog("8", "[REMEDIATE] Finished with status=completed")],
    });

    expect(completedRes.isActive).toBe(false);
    expect(completedRes.isCompleted).toBe(true);
    expect(completedRes.progressPct).toBe(100);
    expect(completedRes.activePhase).toBe("complete");
  });

  it("renders live animated progressive tracker, ticker, and live audit stream during REMEDIATING", () => {
    const liveLogs: LogLine[] = [
      makeLog("1", "[REMEDIATE:THINK] Diagnosing port binding mismatch...", "16:15:02"),
      makeLog("2", "[REMEDIATE:TOOL:START] modify_file (main.py)", "16:15:04"),
      makeLog("3", "[REMEDIATE:TOOL] modify_file -> Modified main.py", "16:15:05"),
    ];

    render(
      <MotionEngineProvider>
        <RemediationAgentView
          deploymentId="dep-live-1"
          pipelineState="REMEDIATING"
          liveLogs={liveLogs}
          streamConnectionStatus="connected"
        />
      </MotionEngineProvider>
    );

    expect(screen.getByTestId("remediation-progress-tracker")).toBeInTheDocument();
    expect(screen.getByText("Remediation Loop Active")).toBeInTheDocument();
    expect(screen.getByText("LIVE STREAM")).toBeInTheDocument();
    expect(screen.getByTestId("remediation-live-ticker")).toHaveTextContent(
      "modify_file -> Modified main.py"
    );
    expect(screen.getByText("main.py")).toBeInTheDocument();
    expect(screen.getByText("3 Live Events")).toBeInTheDocument();
  });

  it("immediately activates the progressive tracker when clicking Run remediation", async () => {
    vi.mocked(deploymentsApi.rerunRemediation).mockResolvedValue({
      deployment_id: "dep-rerun",
      status: "running",
      attempt: 1,
      issues_resolved: [],
      issues_skipped: [],
      files_changed: [],
      tool_calls_count: 0,
      result_available: false,
    });

    const onTriggered = vi.fn();
    render(
      <MotionEngineProvider>
        <RemediationAgentView
          deploymentId="dep-rerun"
          pipelineState="FAILED"
          onRemediationTriggered={onTriggered}
        />
      </MotionEngineProvider>
    );

    expect(
      screen.queryByTestId("remediation-progress-tracker")
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Run remediation/i }));

    await waitFor(() => {
      expect(deploymentsApi.rerunRemediation).toHaveBeenCalledWith("dep-rerun");
      expect(onTriggered).toHaveBeenCalled();
      expect(
        screen.getByTestId("remediation-progress-tracker")
      ).toBeInTheDocument();
    });
  });

  it("renders compact completed summary when pipelineState is AWAITING_APPROVAL after remediation", () => {
    const progress = parseRemediationProgress({
      pipelineState: "AWAITING_APPROVAL",
      liveLogs: [
        makeLog("1", "[REMEDIATE:TOOL] write_file -> Wrote Dockerfile"),
        makeLog("2", "[REMEDIATE] Finished with status=completed"),
      ],
    });

    render(
      <MotionEngineProvider>
        <RemediationProgressTracker
          deploymentId="dep-done"
          progress={progress}
          completedDurationSec={18}
          filesChangedCount={1}
          actionsCount={4}
        />
      </MotionEngineProvider>
    );

    const summary = screen.getByTestId("remediation-completed-summary");
    expect(summary).toHaveTextContent("Remediation complete");
    expect(summary).toHaveTextContent("in 18s");
    expect(summary).toHaveTextContent("4 actions");
    expect(summary).toHaveTextContent("1 file patched");
  });

  it("hydrates RemediationProgressTracker with zero mismatch when prefers-reduced-motion is enabled", async () => {
    const originalMatchMedia = window.matchMedia;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const progress = parseRemediationProgress({
      pipelineState: "REMEDIATING",
      liveLogs: [
        makeLog("1", "[REMEDIATE:THINK] Planning patch..."),
        makeLog("2", "[REMEDIATE:TOOL:START] read_file (Dockerfile)"),
      ],
    });

    const tree = (
      <MotionEngineProvider>
        <RemediationProgressTracker
          deploymentId="dep-ssr"
          progress={progress}
          connectionStatus="connected"
        />
      </MotionEngineProvider>
    );

    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const ssrHtml = renderToString(tree);

    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    const container = document.createElement("div");
    container.innerHTML = ssrHtml;
    document.body.appendChild(container);

    let root: ReturnType<typeof hydrateRoot> | null = null;
    try {
      await act(async () => {
        root = hydrateRoot(container, tree);
      });
      const hydrationErrors = errorSpy.mock.calls
        .map((args) => args.map(String).join(" "))
        .filter((msg) => msg.toLowerCase().includes("hydration"));
      expect(hydrationErrors).toHaveLength(0);
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
      window.matchMedia = originalMatchMedia;
      errorSpy.mockRestore();
    }
  });

  it("strips ANSI escape codes and aggregates unique modified file count across remediation attempts", () => {
    render(
      <MotionEngineProvider>
        <RemediationAgentView
          deploymentId="dep-ansi"
          pipelineState="FAILED"
          errorMessage="Stopped remediation: identical failure recurred"
          remediationTimeline={[
            {
              attempt: 1,
              failed_stage: "build",
              failure_class: "LOCKFILE_ERROR",
              short_root_cause: "\u001b[91merror: lockfile had changes, but lockfile is frozen",
              action: "Applied minimal patch",
              files_changed: [".dockerignore", "Dockerfile"],
              result: "completed",
              outcome: "succeeded",
            },
            {
              attempt: 2,
              failed_stage: "test",
              failure_class: "APP_RUNTIME_ERROR",
              short_root_cause: "[91merror: ReferenceError: Bun is not defined",
              action: "Applied minimal patch",
              files_changed: ["Dockerfile"],
              result: "completed",
              outcome: "succeeded",
            },
          ]}
        />
      </MotionEngineProvider>
    );

    expect(
      screen.getByText("Root cause: error: lockfile had changes, but lockfile is frozen")
    ).toBeInTheDocument();
    expect(
      screen.getByText("Root cause: error: ReferenceError: Bun is not defined")
    ).toBeInTheDocument();
    expect(screen.getByText("2 files modified")).toBeInTheDocument();
    expect(screen.getByText("Attempt 2 of 3")).toBeInTheDocument();
  });

  it("parseRemediationProgress exposes isFailed and failedPhaseIndex for FAILED runs with attempts", () => {
    const progress = parseRemediationProgress({
      pipelineState: "FAILED",
      attempts: [
        {
          attempt: 1,
          failed_stage: "build",
          failure_class: "DOCKERFILE_ERROR",
          short_root_cause: "No Dockerfile at 'Dockerfile'.",
          action: "Stopped on duplicate failure signature",
          files_changed: ["Dockerfile"],
          result: "failed",
          outcome: "failed",
        },
      ],
    });

    expect(progress.isActive).toBe(false);
    expect(progress.isCompleted).toBe(false);
    expect(progress.isFailed).toBe(true);
    expect(progress.failedPhaseIndex).toBe(3);
    expect(progress.progressPct).toBe(80);
    expect(progress.currentActionLabel).toBe("No Dockerfile at 'Dockerfile'.");
  });

  it("renders halted 5-step tracker on FAILED with timeline and transitions to active tracker on Run remediation", async () => {
    vi.mocked(deploymentsApi.rerunRemediation).mockResolvedValueOnce({
      deployment_id: "dep-halted",
      status: "REMEDIATING",
      message: "Started",
    } as never);

    render(
      <MotionEngineProvider>
        <RemediationAgentView
          deploymentId="dep-halted"
          pipelineState="FAILED"
          errorMessage="Stopped remediation: identical failure recurred"
          remediationTimeline={[
            {
              attempt: 1,
              failed_stage: "build",
              failure_class: "DOCKERFILE_ERROR",
              short_root_cause: "No Dockerfile at 'Dockerfile'.",
              action: "Stopped on duplicate failure signature",
              files_changed: [],
              result: "failed",
              outcome: "failed",
            },
          ]}
        />
      </MotionEngineProvider>
    );

    expect(screen.getByTestId("remediation-failed-tracker")).toBeInTheDocument();
    expect(screen.getByText("Remediation Halted")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /run remediation/i }));

    await waitFor(() => {
      expect(
        screen.getByTestId("remediation-progress-tracker")
      ).toBeInTheDocument();
    });
    expect(screen.getByText("Remediation Loop Active")).toBeInTheDocument();
  });

  it("aggregates insertions and deletions from attempt git_diff when remediationChanges is absent", () => {
    render(
      <MotionEngineProvider>
        <RemediationAgentView
          deploymentId="dep-diff-stats"
          pipelineState="FAILED"
          remediationTimeline={[
            {
              attempt: 1,
              failed_stage: "build",
              failure_class: "LOCKFILE_ERROR",
              short_root_cause: "frozen lockfile",
              action: "Applied minimal patch",
              files_changed: ["Dockerfile"],
              git_diff: [
                "--- a/Dockerfile",
                "+++ b/Dockerfile",
                "@@ -1,3 +1,4 @@",
                "-RUN bun install --frozen-lockfile",
                "+RUN bun install",
                "+ENV NODE_ENV=production",
              ].join("\n"),
              result: "completed",
              outcome: "succeeded",
            },
          ]}
        />
      </MotionEngineProvider>
    );

    expect(screen.getByText("2 insertions, 1 deletions")).toBeInTheDocument();
    expect(screen.getByText("+2 / -1 lines")).toBeInTheDocument();
  });

  it("triggers full redeploy and mounts live progress bar when clicking Retry Deployment in What to do next card", async () => {
    vi.mocked(deploymentsApi.redeploy).mockResolvedValueOnce({
      id: "dep-redeploy",
      state: "REPOSITORIES_UPLOADED",
    } as never);
    const onActionComplete = vi.fn();
    const onRedeployTriggered = vi.fn();

    render(
      <MotionEngineProvider>
        <RemediationAgentView
          deploymentId="dep-redeploy"
          pipelineState="FAILED"
          failureClass="DOCKERFILE_ERROR"
          errorMessage="Stopped remediation: identical failure recurred (No Dockerfile at 'Dockerfile'.)"
          remediationTimeline={[
            {
              attempt: 1,
              failed_stage: "build",
              failure_class: "DOCKERFILE_ERROR",
              short_root_cause: "No Dockerfile at 'Dockerfile'.",
              action: "Stopped on duplicate failure signature",
              files_changed: [],
              result: "failed",
              outcome: "failed",
            },
          ]}
          onActionComplete={onActionComplete}
          onRedeployTriggered={onRedeployTriggered}
        />
      </MotionEngineProvider>
    );

    expect(screen.getByTestId("remediation-failed-tracker")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("action-retry-deployment"));

    await waitFor(() => {
      expect(deploymentsApi.redeploy).toHaveBeenCalledWith("dep-redeploy");
      expect(screen.getByTestId("redeploy-progress-tracker")).toBeInTheDocument();
      expect(
        screen.queryByTestId("remediation-failed-tracker")
      ).not.toBeInTheDocument();
      expect(screen.getByTestId("redeploy-live-ticker")).toHaveTextContent(
        "Full redeployment queued — re-cloning repository and regenerating container configuration."
      );
      expect(onRedeployTriggered).toHaveBeenCalled();
      expect(onActionComplete).toHaveBeenCalled();
    });
  });

  it("parseRedeployProgress advances through pipeline stages and yields to active remediation", () => {
    const building = parseRedeployProgress({
      pipelineState: "BUILDING",
      liveLogs: [makeLog("1", "\u001b[32mStep 4/8 : RUN npm run build")],
    });
    expect(building.isActive).toBe(true);
    expect(building.activePhaseIndex).toBe(2);
    expect(building.progressPct).toBe(64);
    expect(building.currentActionLabel).toBe("Step 4/8 : RUN npm run build");

    const yielding = parseRedeployProgress({
      pipelineState: "REMEDIATING",
      remediationActive: true,
    });
    expect(yielding.isActive).toBe(false);
    expect(yielding.isCompleted).toBe(false);

    const completed = parseRedeployProgress({
      pipelineState: "RUNNING",
      wasTriggeredInSession: true,
    });
    expect(completed.isActive).toBe(false);
    expect(completed.isCompleted).toBe(true);
    expect(completed.progressPct).toBe(100);
  });

  it("progresses redeploy tracker through BUILDING -> DEPLOYING -> RUNNING and settles into completion summary", async () => {
    vi.mocked(deploymentsApi.redeploy).mockResolvedValueOnce({
      id: "dep-flow",
      state: "REPOSITORIES_UPLOADED",
    } as never);

    const { rerender } = render(
      <MotionEngineProvider>
        <RemediationAgentView
          deploymentId="dep-flow"
          pipelineState="FAILED"
          failureClass="DOCKERFILE_ERROR"
        />
      </MotionEngineProvider>
    );

    fireEvent.click(screen.getByTestId("action-retry-deployment"));

    await waitFor(() => {
      expect(screen.getByTestId("redeploy-progress-tracker")).toBeInTheDocument();
    });

    rerender(
      <MotionEngineProvider>
        <RemediationAgentView
          deploymentId="dep-flow"
          pipelineState="BUILDING"
          liveLogs={[makeLog("b1", "Compiling Next.js production bundle")]}
        />
      </MotionEngineProvider>
    );
    expect(screen.getByTestId("redeploy-live-ticker")).toHaveTextContent(
      "Compiling Next.js production bundle"
    );

    rerender(
      <MotionEngineProvider>
        <RemediationAgentView
          deploymentId="dep-flow"
          pipelineState="RUNNING"
        />
      </MotionEngineProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("redeploy-completed-summary")).toBeInTheDocument();
      expect(screen.getByText("Open Live App")).toBeInTheDocument();
      expect(
        screen.queryByTestId("redeploy-progress-tracker")
      ).not.toBeInTheDocument();
    });
  });

  it("hydrates RedeployProgressTracker with zero mismatch when prefers-reduced-motion is enabled", () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const progress = parseRedeployProgress({
        pipelineState: "BUILDING",
        liveLogs: [makeLog("ssr-1", "Building container image")],
      });
      const tree = (
        <MotionEngineProvider>
          <RedeployProgressTracker
            deploymentId="dep-ssr-redeploy"
            progress={progress}
            connectionStatus="connected"
            startedAtMs={Date.now() - 3000}
          />
        </MotionEngineProvider>
      );

      const ssrHtml = renderToString(tree);
      const container = document.createElement("div");
      container.innerHTML = ssrHtml;
      document.body.appendChild(container);

      let root: ReturnType<typeof hydrateRoot> | null = null;
      act(() => {
        root = hydrateRoot(container, tree);
      });

      expect(consoleErrorSpy).not.toHaveBeenCalled();
      expect(
        container.querySelector('[data-testid="redeploy-progress-tracker"]')
      ).not.toBeNull();

      act(() => {
        root?.unmount();
      });
      container.remove();
    } finally {
      consoleErrorSpy.mockRestore();
      window.matchMedia = origMatchMedia;
    }
  });
});
