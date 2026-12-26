"use client";

import { useEffect, useState } from "react";
import type { DeploymentRecord } from "@/lib/api/types";
import { getActiveRunStartMs } from "@/lib/deployment/deploymentStateModel";

/** Seconds since the current run started, ticking while the run is active (paused while the tab is hidden). */
export function useElapsedSeconds(
  deployment: DeploymentRecord | null,
  terminalStates: readonly string[]
): number {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  useEffect(() => {
    if (!deployment || terminalStates.includes(deployment.state)) {
      return;
    }
    const startMs = getActiveRunStartMs(deployment) ?? Date.now();
    const tick = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    };
    const initTick = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(initTick);
      clearInterval(timer);
    };
    // Restart only when the run itself changes, not on every poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deployment?.id, deployment?.state, deployment?.updated_at, deployment?.created_at]);
  return elapsedSeconds;
}
