/**
 * Plain-language messages for the `reason` codes the backend's GitHub callback
 * (`apps/backend/main.py`) puts in the redirect URL. Each says what happened and
 * what to do next.
 */
const MESSAGES: Record<string, string> = {
  github_app_not_configured:
    "GitHub sign-in isn't set up on this AgentCloud server yet. Ask the person who runs it to configure the GitHub App.",
  oauth_not_configured:
    "GitHub sign-in isn't set up on this AgentCloud server yet. Ask the person who runs it to configure the GitHub App.",
  state_mismatch:
    "The GitHub sign-in link expired or was opened in another tab. Click Connect GitHub App to try again.",
  missing_code:
    "GitHub didn't finish signing you in. Click Connect GitHub App to try again.",
  app_not_installed:
    "The AgentCloud GitHub App isn't installed on your account yet. Click Connect GitHub App and choose which repositories it can see.",
  installation_not_accessible:
    "Your GitHub account can't access that installation of the AgentCloud app. Click Connect GitHub App and pick an account you belong to.",
  link_confirmation_required:
    "This GitHub account matches an existing AgentCloud account. Sign in to that account first, then connect GitHub from there.",
  github_already_linked:
    "This GitHub account is currently linked to another AgentCloud user. If you own this GitHub account, you can transfer the link to your current account.",
  github_error:
    "Something went wrong while connecting to GitHub. Please try again in a moment.",
};

const FALLBACK = "We couldn't connect to GitHub. Please try again.";

export function githubConnectionErrorMessage(reason: string | null | undefined): string | null {
  if (!reason) return null;
  return MESSAGES[reason] ?? FALLBACK;
}
