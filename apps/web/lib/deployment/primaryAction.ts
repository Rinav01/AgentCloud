import type { DeploymentRecord, DeploymentState } from "@/lib/api/types";
import { describeDeploymentState, type DeploymentStateDescriptor } from "@/lib/deployment/stateCopy";

export type PrimaryAction = NonNullable<DeploymentStateDescriptor["primaryAction"]>;

/**
 * The one primary action for a deployment's state.
 * A BLOCKED deployment is approvable only when it waits for sign-off; any other block
 * (security finding, failed tests, missing build) can only be fixed and re-run.
 */
export function resolvePrimaryAction(
  state: DeploymentState,
  blockReason?: DeploymentRecord["block_reason"]
): PrimaryAction | undefined {
  if (state === "BLOCKED") {
    return blockReason === "awaiting_signoff"
      ? { kind: "review-gate", label: "Review & Approve Deploy" }
      : { kind: "retry", label: "Re-run pipeline" };
  }
  return describeDeploymentState(state).primaryAction;
}

/**
 * True when the sticky next-action bar is showing, and so owns the primary action:
 * the state card below it then shows no second copy of the same button.
 */
export function actionBarOwnsAction(state: DeploymentState): boolean {
  const desc = describeDeploymentState(state);
  return desc.isActionRequired || state === "FAILED" || state === "BLOCKED";
}
