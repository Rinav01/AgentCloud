import { ApiError } from "@/lib/api/client";

export interface FriendlyError {
  title: string;
  message: string;
  hint?: string;
  actionLabel?: string;
}

/**
 * Translates raw ApiError / network / backend exceptions into plain-language
 * explanations and clear next steps for students, developers, and admins.
 */
export function toFriendlyError(err: unknown): FriendlyError {
  if (typeof err === "string") {
    return toFriendlyError(new Error(err));
  }

  const status = err instanceof ApiError ? err.status : 0;
  const rawMessage = err instanceof Error ? err.message : "Unexpected error";
  const lower = rawMessage.toLowerCase();

  if (lower.includes("github_already_linked") || lower.includes("already linked")) {
    return {
      title: "GitHub account linked elsewhere",
      message:
        "This GitHub account is currently attached to another AgentCloud user.",
      hint: "Use Transfer GitHub to move it safely to your active account.",
      actionLabel: "Transfer GitHub",
    };
  }

  if (
    status === 0 &&
    (lower.includes("failed to fetch") ||
      lower.includes("network") ||
      lower.includes("load failed"))
  ) {
    return {
      title: "Can't reach the AgentCloud API",
      message:
        "The backend service didn't respond. Check your internet connection or verify the API server is running.",
      hint: "Once connected, click Retry — no deployment data was lost.",
      actionLabel: "Retry",
    };
  }

  if (status === 401 || lower.includes("session has been revoked") || lower.includes("not authenticated")) {
    return {
      title: "Your session expired",
      message: "Please sign in again to keep working on your workspace.",
      actionLabel: "Sign in",
    };
  }

  if (status === 403 && lower.includes("read-only support view")) {
    return {
      title: "Read-only support view is active",
      message: "Changes are disabled while viewing another user's workspace.",
      hint: "Click 'Exit support view' in the top banner to make edits again.",
    };
  }

  if (status === 403) {
    return {
      title: "Permission denied",
      message: rawMessage || "You don't have permission to perform this action.",
    };
  }

  if (status === 404) {
    return {
      title: "Item not found",
      message:
        rawMessage || "This project or deployment may have already been deleted.",
    };
  }

  if (status === 409) {
    return {
      title: "Action conflict",
      message:
        rawMessage ||
        "This resource is busy right now (for example, a build is still finishing).",
      hint: "Wait a few seconds for the current step to settle, then try again.",
    };
  }

  if (status === 429) {
    return {
      title: "Slow down for a moment",
      message: "Too many requests were sent in a short window.",
      hint: "Wait ~15 seconds before trying again.",
    };
  }

  if (status === 502 || status === 503 || lower.includes("container")) {
    return {
      title: "Runtime temporarily unavailable",
      message:
        rawMessage ||
        "The container runtime didn't respond in time.",
      hint: "It's safe to retry this action in a moment.",
      actionLabel: "Retry",
    };
  }

  return {
    title: "Something went wrong",
    message: rawMessage || "An unexpected error occurred.",
  };
}
