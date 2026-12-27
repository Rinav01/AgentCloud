import { describe, expect, it } from "vitest";
import { cpuLabel, healthLabel, memoryLabel } from "@/lib/deployment/runtimeStats";

describe("healthLabel", () => {
  it("is healthy from the runtime status or a 2xx check", () => {
    expect(healthLabel({ handleStatus: "HEALTHY", isLive: false }).tone).toBe("good");
    expect(healthLabel({ probeStatus: "200 OK", isLive: false })).toEqual({
      tone: "good",
      title: "Healthy",
      detail: "Last health check: 200 OK",
    });
  });

  it("is unhealthy when the runtime or the check says so, even while live", () => {
    expect(healthLabel({ handleStatus: "UNHEALTHY", isLive: true }).tone).toBe("bad");
    expect(healthLabel({ probeStatus: "503 Service Unavailable", isLive: true })).toEqual({
      tone: "bad",
      title: "Unhealthy",
      detail: "Last health check: 503 Service Unavailable",
    });
  });

  it("counts going live as a passed check when nothing else is reported", () => {
    expect(healthLabel({ isLive: true })).toEqual({
      tone: "good",
      title: "Healthy",
      detail: "Passed its health check when it went live",
    });
  });

  it("says not checked yet, not healthy, without any evidence", () => {
    expect(healthLabel({ handleStatus: "UNKNOWN", probeStatus: null, isLive: false }).tone).toBe("unknown");
  });
});

describe("usage labels", () => {
  it("say no data yet instead of 0% with a reassuring caption", () => {
    expect(cpuLabel(null)).toEqual({ value: "No data yet", caption: "Usage isn't reported for this app yet" });
    expect(memoryLabel(null).value).toBe("No data yet");
  });

  it("derive the caption from the reading", () => {
    expect(cpuLabel(12.34)).toEqual({ value: "12.3% / 1.0 vCPU", caption: "Latest reading" });
    expect(cpuLabel(91).caption).toBe("High load");
    expect(memoryLabel(100)).toEqual({ value: "100.0 MB / 512 MB", caption: "Latest reading" });
    expect(memoryLabel(470).caption).toBe("Close to the memory limit");
  });

  it("treats a real zero reading as data", () => {
    expect(cpuLabel(0).value).toBe("0.0% / 1.0 vCPU");
  });
});
