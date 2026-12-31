import type { DeploymentRecord } from "@/lib/api/types";

type RevisionSource = Pick<DeploymentRecord, "initial_commit_sha" | "repository"> & {
  scan_report?: { commit_sha?: string | null } | null;
};

const PLACEHOLDER_REFS = new Set(["", "head", "latest"]);
const SHA_RE = /^[0-9a-f]{7,40}$/i;

/** Label shown when the wizard didn't name a branch, so the repo's default was cloned. */
export const DEFAULT_BRANCH_LABEL = "Default branch";

function isPlaceholder(ref: string | null | undefined): boolean {
  return PLACEHOLDER_REFS.has((ref ?? "").trim().toLowerCase());
}

/**
 * The branch this deployment was built from.
 *
 * `initial_commit_sha` holds the branch picked in the wizard (the backend stores
 * `target_revision` there). The repo's default branch is used only when no
 * branch was picked. Returns null when neither is known; never guesses "main".
 */
export function deployedBranch(deployment: RevisionSource | null | undefined): string | null {
  if (!deployment) return null;
  const picked = deployment.initial_commit_sha?.trim();
  if (picked && !isPlaceholder(picked) && !(picked.length === 40 && SHA_RE.test(picked))) {
    return picked;
  }
  const fallback = deployment.repository?.default_branch?.trim();
  return fallback || null;
}

/** The branch for display: the deployed branch, or "Default branch" when unknown. */
export function deployedBranchLabel(deployment: RevisionSource | null | undefined): string {
  return deployedBranch(deployment) ?? DEFAULT_BRANCH_LABEL;
}

/**
 * The commit that was actually cloned, as reported by the scan. Returns null
 * until the scan reports a real SHA, so a branch name is never shown as a commit.
 */
export function deployedCommit(deployment: RevisionSource | null | undefined): string | null {
  const scanned = deployment?.scan_report?.commit_sha?.trim();
  if (scanned && SHA_RE.test(scanned)) return scanned;
  // Only a full SHA counts here: a short hex string could be a branch name.
  const initial = deployment?.initial_commit_sha?.trim();
  if (initial && initial.length === 40 && SHA_RE.test(initial)) return initial;
  return null;
}

/** A commit SHA shortened for display. */
export function shortCommit(sha: string | null | undefined): string | null {
  return sha ? sha.slice(0, 7) : null;
}
