"use client";

import { useEffect, useState } from "react";
import type { DeploymentSteps, StepId } from "@/lib/deployment/deploymentSteps";

/** How long a finished step stays on screen with its tick before the next one arrives. */
export const STEP_HOLD_MS = 600;

/**
 * Follows the deployment from step to step. The first step seen opens at once;
 * later ones arrive after a short hold. A finished step can be reopened until the
 * deployment moves on.
 */
export function useStepFlow(flow: DeploymentSteps | null) {
  const current = flow?.current ?? null;
  const [shown, setShown] = useState<StepId | null>(current);
  const [reopened, setReopened] = useState<StepId | null>(null);

  // First sight of the deployment: no hold, no animation.
  if (shown === null && current !== null) setShown(current);

  useEffect(() => {
    if (current === null) return;
    const timer = setTimeout(() => {
      setShown(current);
      setReopened(null);
    }, STEP_HOLD_MS);
    return () => clearTimeout(timer);
  }, [current]);

  const steps = flow?.steps ?? [];
  const active = shown ?? current;
  return {
    /** The step the deployment is on, as far as the screen has caught up. */
    active,
    /** The step being looked at. */
    viewed: reopened ?? active,
    /** True while the finished step still shows its tick. */
    advancing: Boolean(active && current && steps.indexOf(current) > steps.indexOf(active)),
    open: (id: StepId) => setReopened(id === active ? null : id),
  };
}
