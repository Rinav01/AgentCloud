"use client";

import { useEffect, useState } from "react";

const STORAGE_PREFIX = "agentcloud:celebrated:";
const CELEBRATION_MS = 4500;

function alreadyCelebrated(deploymentId: string): boolean {
  try {
    return window.localStorage.getItem(STORAGE_PREFIX + deploymentId) === "1";
  } catch {
    // Storage blocked (private mode, quota): skip the celebration rather than repeat it.
    return true;
  }
}

function markCelebrated(deploymentId: string): void {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + deploymentId, "1");
  } catch {
    // Nothing to do: alreadyCelebrated() treats unreadable storage as "seen".
  }
}

/**
 * True for a few seconds the first time this browser sees `deploymentId` live,
 * and never again for that deployment, whichever page or tab shows it first.
 */
export function useCelebrateOnce(deploymentId: string | null | undefined, isLive: boolean): boolean {
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (!deploymentId || !isLive || alreadyCelebrated(deploymentId)) return;
    // Mark inside the timer so a StrictMode double-run (mount, cleanup, mount) still celebrates once.
    const start = setTimeout(() => {
      markCelebrated(deploymentId);
      setActive(true);
    }, 0);
    const stop = setTimeout(() => setActive(false), CELEBRATION_MS);
    return () => {
      clearTimeout(start);
      clearTimeout(stop);
    };
  }, [deploymentId, isLive]);

  return active;
}
