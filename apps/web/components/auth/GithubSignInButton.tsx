"use client";

import { useEffect, useState } from "react";
import { API_BASE_URL } from "@/lib/api/client";
import { authApi } from "@/lib/api/authApi";
import { buttonClasses } from "@/components/ui/Button";
import { AuthDivider } from "@/components/auth/AuthShell";
import { cn } from "@/lib/utils";

/** Messages for `?github_error=` set by the backend's /api/auth/github/callback. */
export const GITHUB_LOGIN_ERRORS: Record<string, string> = {
  access_denied: "GitHub sign-in was cancelled.",
  state_mismatch: "That GitHub sign-in link expired. Please try again.",
  missing_code: "GitHub didn't return a sign-in code. Please try again.",
  link_required:
    "An account with this email already exists. Sign in with your password, then connect GitHub from your projects page.",
  account_inactive: "This account is inactive. Contact support if you think this is a mistake.",
  not_configured: "Sign in with GitHub isn't available right now.",
  github_error: "GitHub sign-in failed. Please try again.",
};

export function githubLoginErrorMessage(code: string | null): string {
  if (!code) return "";
  return GITHUB_LOGIN_ERRORS[code] ?? GITHUB_LOGIN_ERRORS.github_error;
}

export function githubLoginUrl(next?: string | null): string {
  const query = next ? `?${new URLSearchParams({ next }).toString()}` : "";
  return `${API_BASE_URL}/api/auth/github/login${query}`;
}

function GithubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={className} fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

/**
 * "Continue with GitHub" button plus an "or" divider. Renders nothing until the backend
 * confirms Sign in with GitHub is configured, so the button never leads to a dead end.
 */
export function GithubSignInButton({
  next,
  label = "Continue with GitHub",
  className,
}: {
  next?: string | null;
  label?: string;
  className?: string;
}) {
  const [enabled, setEnabled] = useState(false);
  const [navigating, setNavigating] = useState(false);

  useEffect(() => {
    let cancelled = false;
    authApi
      .getGithubLoginConfig()
      .then((cfg) => {
        if (!cancelled) setEnabled(Boolean(cfg?.enabled));
      })
      .catch(() => {
        if (!cancelled) setEnabled(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!enabled) return null;

  return (
    <div className={cn("space-y-5", className)}>
      <a
        href={githubLoginUrl(next)}
        onClick={() => setNavigating(true)}
        aria-busy={navigating}
        data-testid="github-sign-in"
        className={buttonClasses({
          variant: "pixel-outline",
          size: "xl",
          className: cn("w-full", navigating && "pointer-events-none opacity-70"),
        })}
      >
        <GithubMark className="h-4 w-4" />
        {navigating ? "Redirecting to GitHub…" : label}
      </a>
      <AuthDivider />
    </div>
  );
}

export default GithubSignInButton;
