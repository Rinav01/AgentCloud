import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useDeploymentStream } from "../../lib/hooks/useDeploymentStream";
import { resolveEffectiveDeploymentState } from "../../lib/deployment/deploymentStateModel";
import type { DeploymentState } from "../../lib/api/types";

class SilentEventSource {
  static latest: SilentEventSource;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    SilentEventSource.latest = this;
  }
  close() {}
}

describe("saved final state arriving before the stream's", () => {
  const original = global.EventSource;
  beforeEach(() => {
    global.EventSource = SilentEventSource as unknown as typeof EventSource;
  });
  afterEach(() => {
    global.EventSource = original;
    vi.restoreAllMocks();
  });

  it.each(["LIVE", "FAILED"] as const)("shows %s instead of the last streamed step", async (final) => {
    const { result, rerender } = renderHook(
      ({ saved }: { saved: DeploymentState }) => ({
        saved,
        ...useDeploymentStream(`dep-settled-${final}`, saved),
      }),
      { initialProps: { saved: "BUILDING" as DeploymentState } }
    );
    await act(async () => {});
    act(() => {
      SilentEventSource.latest.onopen?.();
      SilentEventSource.latest.onmessage?.({
        data: JSON.stringify({ event: "STATE_CHANGED", data: { state: "HEALTH_CHECKING" } }),
      });
    });

    // The poll reports the final state; the stream never delivers it.
    rerender({ saved: final });
    await act(async () => {});

    expect(
      resolveEffectiveDeploymentState({
        queryState: result.current.saved,
        streamState: result.current.state,
        streamConnected: result.current.connectionStatus === "connected",
      })
    ).toBe(final);
  });
});
