/**
 * Labels for the live app's health and usage cards. Each label comes from data
 * the runtime reported; with no data the card says so instead of sounding fine.
 */

export type HealthTone = "good" | "bad" | "unknown";

export interface HealthLabel {
  tone: HealthTone;
  title: string;
  detail: string;
}

/**
 * Health from the runtime's own status when it has one, else the last health check.
 * `probeStatus` is the check's HTTP status without the "HTTP " prefix, e.g. "200 OK".
 * `isLive`: the backend only marks a deployment live after its health check passes
 * (orchestrator.py, verify_health), so being live is itself a passed check.
 */
export function healthLabel({
  handleStatus,
  probeStatus,
  isLive,
}: {
  handleStatus?: "HEALTHY" | "UNHEALTHY" | "UNKNOWN" | null;
  probeStatus?: string | null;
  isLive: boolean;
}): HealthLabel {
  const probeOk = probeStatus ? /^2\d\d\b/.test(probeStatus.trim()) : null;

  if (handleStatus === "UNHEALTHY" || probeOk === false) {
    return {
      tone: "bad",
      title: "Unhealthy",
      detail: probeStatus ? `Last health check: ${probeStatus}` : "The runtime reports the app as unhealthy",
    };
  }
  if (handleStatus === "HEALTHY" || probeOk === true) {
    return {
      tone: "good",
      title: "Healthy",
      detail: probeStatus ? `Last health check: ${probeStatus}` : "The runtime reports the app as healthy",
    };
  }
  if (isLive) {
    return { tone: "good", title: "Healthy", detail: "Passed its health check when it went live" };
  }
  return { tone: "unknown", title: "Not checked yet", detail: "No health check result yet" };
}

export interface UsageLabel {
  value: string;
  caption: string;
}

/** CPU usage against the container's limit, or "No data yet". */
export function cpuLabel(cpuPercent: number | null, limitVcpu = 1): UsageLabel {
  if (cpuPercent === null) {
    return { value: "No data yet", caption: "Usage isn't reported for this app yet" };
  }
  return {
    value: `${cpuPercent.toFixed(1)}% / ${limitVcpu.toFixed(1)} vCPU`,
    caption: cpuPercent >= 80 ? "High load" : "Latest reading",
  };
}

/** Memory usage against the container's limit, or "No data yet". */
export function memoryLabel(memMb: number | null, limitMb = 512): UsageLabel {
  if (memMb === null) {
    return { value: "No data yet", caption: "Usage isn't reported for this app yet" };
  }
  return {
    value: `${memMb.toFixed(1)} MB / ${limitMb} MB`,
    caption: memMb / limitMb >= 0.85 ? "Close to the memory limit" : "Latest reading",
  };
}
