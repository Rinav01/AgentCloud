import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useDeploymentStream } from "../../lib/hooks/useDeploymentStream";

// Mock EventSource
class MockEventSource {
  static instances: MockEventSource[] = [];
  url: string;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
    setTimeout(() => {
      if (this.onopen) this.onopen();
    }, 10);
  }

  close() {
    this.closed = true;
  }

  emitMessage(data: Record<string, unknown> | string) {
    if (this.onmessage) {
      this.onmessage({
        data: typeof data === "string" ? data : JSON.stringify(data),
      });
    }
  }

  emitError() {
    if (this.onerror) {
      this.onerror();
    }
  }
}

describe("useDeploymentStream Hook (useDeploymentStream.ts)", () => {
  const originalEventSource = global.EventSource;

  beforeEach(() => {
    MockEventSource.instances = [];
    global.EventSource = MockEventSource as unknown as typeof EventSource;
  });

  afterEach(() => {
    global.EventSource = originalEventSource;
  });

  it("should initialize with default queued state and connecting status", async () => {
    const { result } = renderHook(() => useDeploymentStream("dep-123", "QUEUED"));

    expect(result.current.state).toBe("QUEUED");
    expect(result.current.connectionStatus).toBe("connecting");
  });

  it("should update connectionStatus to connected when onopen fires", async () => {
    const { result } = renderHook(() => useDeploymentStream("dep-123"));

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(result.current.connectionStatus).toBe("connected");
    expect(result.current.logs.length).toBeGreaterThan(0);
  });

  it("should update state on STATE_CHANGED event", async () => {
    const { result } = renderHook(() => useDeploymentStream("dep-123"));

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    const es = MockEventSource.instances[0];

    act(() => {
      es.emitMessage({
        event: "STATE_CHANGED",
        data: { state: "BUILDING" },
      });
    });

    expect(result.current.state).toBe("BUILDING");
  });

  it("should accumulate log lines on LOG event", async () => {
    const { result } = renderHook(() => useDeploymentStream("dep-123"));

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    const es = MockEventSource.instances[0];

    act(() => {
      es.emitMessage({
        event: "LOG",
        data: { message: "Compiling docker build context...", level: "INFO" },
      });
    });

    expect(result.current.rawLogs).toContain("Compiling docker build context...");
  });

  it("should update artifactHash on COMPLETED event", async () => {
    const { result } = renderHook(() => useDeploymentStream("dep-123"));

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    const es = MockEventSource.instances[0];

    act(() => {
      es.emitMessage({
        event: "COMPLETED",
        data: { state: "RUNNING", artifact_hash: "sha256-abcdef123" },
      });
    });

    expect(result.current.state).toBe("RUNNING");
    expect(result.current.artifactHash).toBe("sha256-abcdef123");
  });

  it("should close EventSource connection on unmount", async () => {
    const { unmount } = renderHook(() => useDeploymentStream("dep-123"));

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    const es = MockEventSource.instances[0];
    expect(es.closed).toBe(false);

    unmount();
    expect(es.closed).toBe(true);
  });
});

