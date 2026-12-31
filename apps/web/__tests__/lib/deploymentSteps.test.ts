import { describe, it, expect, vi, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { getDeploymentSteps, type DeploymentSteps } from "../../lib/deployment/deploymentSteps";
import { stepFacts } from "../../lib/deployment/stepFacts";
import { STEP_HOLD_MS, useStepFlow } from "../../lib/deployment/useStepFlow";
import type { DeploymentRecord, DeploymentState } from "../../lib/api/types";

const dep = (patch: Partial<DeploymentRecord> = {}) => patch as DeploymentRecord;
const current = (state: DeploymentState, patch?: Partial<DeploymentRecord>) =>
  getDeploymentSteps(dep(patch), state).current;

describe("which step a deployment is on", () => {
  it.each([
    ["QUEUED", "code"],
    ["CLONING", "code"],
    ["SCANNING", "scan"],
    ["AWAITING_SECRETS", "secrets"],
    ["BUILDING", "build"],
    ["REMEDIATING", "repair"],
    ["AWAITING_APPROVAL", "approve"],
    ["HEALTH_CHECKING", "live"],
    ["LIVE", "live"],
    ["STOPPED", "live"],
  ] as const)("%s is %s", (state, step) => expect(current(state)).toBe(step));

  it("keeps a failure on the step that failed", () => {
    const report = { blocking_count: 0 } as DeploymentRecord["scan_report"];
    expect(current("FAILED")).toBe("code");
    expect(current("FAILED", { scan_report: report })).toBe("build");
    expect(current("FAILED", { scan_report: { blocking_count: 2 } as never })).toBe("scan");
    expect(current("FAILED", { last_test_result: { passed: true } as never })).toBe("live");
    expect(current("ERROR", { remediation_timeline: [{ attempt: 1 } as never] })).toBe("repair");
  });

  it("only a sign-off block is an approval", () => {
    expect(current("BLOCKED", { block_reason: "awaiting_signoff" })).toBe("approve");
    expect(current("BLOCKED", { block_reason: "tests_failed" })).toBe("build");
  });

  it("names the AI fix and the approval only when they apply", () => {
    expect(getDeploymentSteps(dep(), "BUILDING").steps).toEqual(["code", "scan", "secrets", "build", "live"]);
    const both = dep({ requires_manual_approval: true, remediation_timeline: [{ attempt: 1 } as never] });
    expect(getDeploymentSteps(both, "LIVE").steps).toEqual([
      "code", "scan", "secrets", "build", "repair", "approve", "live",
    ]);
  });
});

describe("the facts shown for a step", () => {
  it("shows only what the run reported", () => {
    const run = dep({ repository: { full_name: "org/app" } as never, initial_commit_sha: "main" });
    expect(stepFacts("code", run)).toEqual([
      { label: "Repository", value: "org/app" },
      { label: "Branch", value: "main" },
    ]);
    expect(stepFacts("scan", run)).toEqual([]);
    expect(stepFacts("secrets", run, { keys: ["API_KEY"], missing: ["A", "B"] })).toEqual([
      { label: "Saved", value: "API_KEY" },
      { label: "Still needed", value: "2" },
    ]);
  });

  it("does not show an old test result while a new build runs", () => {
    const run = dep({ last_test_result: { passed: false, duration_ms: 4200 } as never });
    expect(stepFacts("build", run, undefined, "BUILDING")).toEqual([{ label: "Tests", value: "Waiting" }]);
    expect(stepFacts("build", run, undefined, "FAILED")).toContainEqual({ label: "Tests", value: "Failed" });
  });
});

describe("moving between steps", () => {
  afterEach(() => vi.useRealTimers());
  const flow = (step: DeploymentSteps["current"]): DeploymentSteps => ({
    current: step,
    steps: ["code", "scan", "secrets", "build", "live"],
  });

  it("opens the first step at once and holds a finished one before moving on", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ value }) => useStepFlow(value), {
      initialProps: { value: null as DeploymentSteps | null },
    });
    rerender({ value: flow("scan") });
    expect(result.current.viewed).toBe("scan");

    rerender({ value: flow("build") });
    expect(result.current.viewed).toBe("scan");
    expect(result.current.advancing).toBe(true);

    act(() => vi.advanceTimersByTime(STEP_HOLD_MS));
    expect(result.current.viewed).toBe("build");
    expect(result.current.advancing).toBe(false);
  });

  it("reopens a finished step until the deployment moves on", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ value }) => useStepFlow(value), {
      initialProps: { value: flow("build") },
    });
    act(() => result.current.open("code"));
    expect(result.current.viewed).toBe("code");
    expect(result.current.active).toBe("build");

    rerender({ value: flow("live") });
    act(() => vi.advanceTimersByTime(STEP_HOLD_MS));
    expect(result.current.viewed).toBe("live");
  });
});
