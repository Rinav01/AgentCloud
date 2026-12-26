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
    // Connecting is tracked in connectionStatus; it no longer writes a line into the build log.
    expect(result.current.logs.map((l) => l.message).join("\n")).not.toMatch(/Connected to real-time/);
    expect(result.current.rawLogs.join("\n")).not.toMatch(/Connected to real-time/);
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

  it("should close EventSource when receiving COMPLETED or ERROR", async () => {
    const { result: res1 } = renderHook(() => useDeploymentStream("dep-done"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const es1 = MockEventSource.instances[0];
    act(() => {
      es1.emitMessage({ event: "COMPLETED", data: { state: "LIVE" } });
    });
    expect(es1.closed).toBe(true);
    expect(res1.current.connectionStatus).toBe("disconnected");

    const { result: res2 } = renderHook(() => useDeploymentStream("dep-err"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const es2 = MockEventSource.instances[1];
    act(() => {
      es2.emitMessage({ event: "ERROR", data: { error: "Boom" } });
    });
    expect(es2.closed).toBe(true);
    expect(res2.current.connectionStatus).toBe("disconnected");
    expect(res2.current.error).toBe("Boom");
  });

  it("should close reconnected EventSource on unmount without leaking", async () => {
    const { unmount } = renderHook(() => useDeploymentStream("dep-reconnect"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    const first = MockEventSource.instances[0];
    act(() => {
      first.emitError();
    });
    expect(first.closed).toBe(true);

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1100));
    });

    expect(MockEventSource.instances.length).toBe(2);
    const second = MockEventSource.instances[1];
    expect(second.closed).toBe(false);

    unmount();
    expect(second.closed).toBe(true);
  });

  it("should reset state and logs when deploymentId changes and deduplicate identical logs", async () => {
    const { result, rerender } = renderHook(
      ({ id }) => useDeploymentStream(id),
      { initialProps: { id: "dep-a" } }
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const esA = MockEventSource.instances[0];
    act(() => {
      esA.emitMessage({
        event: "LOG",
        data: { message: "dup-line", timestamp: "12:00:00", level: "INFO" },
      });
      esA.emitMessage({
        event: "LOG",
        data: { message: "dup-line", timestamp: "12:00:00", level: "INFO" },
      });
    });
    expect(result.current.rawLogs.filter((l) => l.includes("dup-line")).length).toBe(1);

    rerender({ id: "dep-b" });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    expect(esA.closed).toBe(true);
    expect(result.current.rawLogs.some((l) => l.includes("dup-line"))).toBe(false);
  });

  it("should skip opening EventSource when initialState is already terminal", async () => {
    const { result } = renderHook(() => useDeploymentStream("dep-live", "LIVE"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(MockEventSource.instances.length).toBe(0);
    expect(result.current.connectionStatus).toBe("disconnected");
  });

  it("first render matches the server's status, before any effect runs (audit T1)", () => {
    // renderHook's result after mount includes effects; read the very first render instead.
    const seen: string[] = [];
    renderHook(() => {
      const r = useDeploymentStream("dep-first-render", "TESTING");
      seen.push(r.connectionStatus);
      return r;
    });
    expect(seen[0]).toBe("connecting");
  });
});
