import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import PipelineStageStepper from "@/components/deployment/PipelineStageStepper";
import ProjectWorkspaceHeader from "@/components/deployment/ProjectWorkspaceHeader";
import RemediationAgentView from "@/components/remediation/RemediationAgentView";
import StatusBadge from "@/components/ui/StatusBadge";
import {
  getActiveRunStartMs,
  getDeploymentPhaseSummary,
  normalizeDeploymentState,
  resolveEffectiveDeploymentState,
} from "@/lib/deployment/deploymentStateModel";
import { MotionEngineProvider } from "@/lib/motion-engine";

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

describe("Canonical deploymentStateModel & Workspace Status Consistency", () => {
  it("normalizes legacy and uppercase deployment states", () => {
    expect(normalizeDeploymentState("PROJECT_CREATED")).toBe("QUEUED");
    expect(normalizeDeploymentState("repositories_uploaded")).toBe(
      "REPOSITORIES_UPLOADED"
    );
    expect(normalizeDeploymentState("deployed")).toBe("LIVE");
    expect(normalizeDeploymentState(null)).toBe("QUEUED");
  });

  it("resolveEffectiveDeploymentState prefers live connected stream over stale query", () => {
    expect(
      resolveEffectiveDeploymentState({
        queryState: "FAILED",
        streamState: "BUILDING",
        streamConnected: true,
      })
    ).toBe("BUILDING");

    expect(
      resolveEffectiveDeploymentState({
        queryState: "REMEDIATING",
        streamState: "QUEUED",
        streamConnected: true,
      })
    ).toBe("REMEDIATING");
  });

  it("keeps Stage 3 pending during initial BUILDING/TESTING and says No fixes required when 0 fixes ran", () => {
    const building = getDeploymentPhaseSummary("BUILDING");
    expect(building.stages[2].status).toBe("active");
    expect(building.stages[3].status).toBe("pending");
    expect(building.showSignOffGate).toBe(false);
    expect(building.activityPill?.label).toBe("Pipeline active");

    const runningZeroFixes = getDeploymentPhaseSummary("RUNNING", {
      remediationAttempts: 0,
    });
    expect(runningZeroFixes.stages[3].status).toBe("completed");
    expect(runningZeroFixes.stages[3].subtext).toBe("No fixes required");

    const runningManyFixes = getDeploymentPhaseSummary("RUNNING", {
      remediationAttempts: 4,
      maxAttempts: 3,
    });
    expect(runningManyFixes.stages[3].subtext).toBe("Verified (4 attempts)");
  });

  it("only shows Sign-Off Gate on AWAITING_APPROVAL / BLOCKED, never during REMEDIATING or PASSED", () => {
    expect(getDeploymentPhaseSummary("REMEDIATING").showSignOffGate).toBe(
      false
    );
    expect(getDeploymentPhaseSummary("PASSED").showSignOffGate).toBe(false);
    expect(getDeploymentPhaseSummary("AWAITING_APPROVAL").showSignOffGate).toBe(
      true
    );
    expect(getDeploymentPhaseSummary("BLOCKED").showSignOffGate).toBe(true);
  });

  it("renders workspace activity pill and Prev version live pill during REMEDIATING with live_container_running", () => {
    render(
      <MotionEngineProvider>
        <ProjectWorkspaceHeader
          projectId="dep-wt"
          activeTab="fixes"
          overrideState="REMEDIATING"
          deployment={{
            id: "dep-wt",
            repository: { full_name: "org/youth-watchtower-pact", name: "youth-watchtower-pact" },
            state: "REMEDIATING",
            version: 1,
            live_container_running: true,
            live_url: "https://youth-watchtower-pact-6043d1.kiitroboticsociety.in",
            remediation_timeline: [
              {
                attempt: 1,
                failed_stage: "build",
                failure_class: "LOCKFILE_ERROR",
                action: "Patched Dockerfile",
                files_changed: ["Dockerfile"],
                result: "completed",
              },
            ],
          }}
        />
      </MotionEngineProvider>
    );

    expect(screen.getByTestId("status-badge")).toHaveTextContent("REMEDIATING");
    expect(screen.getByTestId("workspace-activity-pill")).toHaveTextContent(
      "AI Agent working"
    );
    expect(screen.getByTestId("prev-live-pill")).toHaveAttribute(
      "href",
      "https://youth-watchtower-pact-6043d1.kiitroboticsociety.in"
    );
    expect(screen.queryByText("Sign-Off Gate")).not.toBeInTheDocument();
  });

  it("renders PipelineStageStepper without 4/3 overflow and keeps Stage 3 pending during BUILDING", () => {
    const { rerender } = render(
      <MotionEngineProvider>
        <PipelineStageStepper currentState="BUILDING" remediationAttempt={0} />
      </MotionEngineProvider>
    );
    expect(screen.getByText("Runs if build/test fails")).toBeInTheDocument();

    rerender(
      <MotionEngineProvider>
        <PipelineStageStepper currentState="RUNNING" remediationAttempt={4} maxAttempts={3} />
      </MotionEngineProvider>
    );
    expect(screen.getByText("Verified (4 attempts)")).toBeInTheDocument();
    expect(screen.queryByText("Verified (4/3)")).not.toBeInTheDocument();
  });

  it("StatusBadge covers STOPPED, CANCELLING, CANCELLED, and REPOSITORIES_UPLOADED", () => {
    const { rerender } = render(
      <MotionEngineProvider>
        <StatusBadge state="REPOSITORIES_UPLOADED" />
      </MotionEngineProvider>
    );
    expect(screen.getByTestId("status-badge")).toHaveTextContent("UPLOADED");

    rerender(
      <MotionEngineProvider>
        <StatusBadge state="STOPPED" />
      </MotionEngineProvider>
    );
    expect(screen.getByTestId("status-badge")).toHaveTextContent("STOPPED");

    rerender(
      <MotionEngineProvider>
        <StatusBadge state="CANCELLED" />
      </MotionEngineProvider>
    );
    expect(screen.getByTestId("status-badge")).toHaveTextContent("CANCELLED");
  });

  it("RemediationAgentView shows All checks passed when RUNNING instead of stale failure_class", () => {
    render(
      <MotionEngineProvider>
        <RemediationAgentView
          deploymentId="dep-clean"
          pipelineState="RUNNING"
          remediationTimeline={[
            {
              attempt: 1,
              failed_stage: "build",
              failure_class: "DOCKERFILE_ERROR",
              short_root_cause: "No Dockerfile at 'Dockerfile'.",
              action: "Regenerated Dockerfile",
              files_changed: ["Dockerfile"],
              result: "completed",
            },
          ]}
        />
      </MotionEngineProvider>
    );

    expect(screen.getByText("All checks passed")).toBeInTheDocument();
    expect(screen.getByText("Deployment verified live")).toBeInTheDocument();
  });

  it("getActiveRunStartMs uses latest redeploy event instead of days-old created_at", () => {
    const startMs = getActiveRunStartMs({
      id: "dep-timer",
      repository: { full_name: "org/app" },
      state: "REMEDIATING",
      version: 1,
      created_at: "2026-12-12T17:23:15.036671+00:00",
      updated_at: "2026-12-18T11:37:29.265817+00:00",
      events: [
        { state: "FAILED", at: "2026-12-18T11:30:29.641050+00:00" },
        { state: "REPOSITORIES_UPLOADED", at: "2026-12-18T11:34:33.013751+00:00" },
        { state: "CLONING", at: "2026-12-18T11:34:33.042415+00:00" },
        { state: "REMEDIATING", at: "2026-12-18T11:37:29.265817+00:00" },
      ],
    });

    expect(startMs).toBe(Date.parse("2026-12-18T11:34:33.042415+00:00"));
  });
});
