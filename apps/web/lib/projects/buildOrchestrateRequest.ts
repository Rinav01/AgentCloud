import type { OrchestrateOptions } from "@/lib/api/deploymentsApi";
import { parseGitHubRepoInput } from "@/lib/githubUrl";
import { selectWizard, type WizardState } from "@/lib/projects/wizardState";

export type OrchestrateRequestResult =
  | { ok: true; request: OrchestrateOptions }
  | { ok: false; error: string };

/**
 * The POST /deployments/orchestrate body for the wizard's choices, or the
 * message to show when they can't be sent. The steps already validate; these
 * guards catch anything that slipped through.
 */
export function buildOrchestrateRequest(state: WizardState): OrchestrateRequestResult {
  const { canContinueStep1, canContinueStep2, targetFrontendRepo } = selectWizard(state);
  const {
    archMode,
    inputMode,
    frontendInputMode,
    manualRepoUrl,
    manualFrontendUrl,
    selectedRepo,
    selectedFrontendRepo,
    branch,
    frontendBranch,
    rootDir,
    backendDir,
    frontendDir,
    requireManualGate,
  } = state;

  if (!canContinueStep1) return { ok: false, error: "Choose a repository first (step 1)." };
  if (!canContinueStep2) return { ok: false, error: "Check the branch and folders (step 2)." };

  const parsedPrimary = inputMode === "MANUAL" ? parseGitHubRepoInput(manualRepoUrl) : null;
  if (inputMode === "MANUAL" && !parsedPrimary) {
    return {
      ok: false,
      error: "Please enter a valid GitHub repository URL (e.g. https://github.com/owner/repo or owner/repo).",
    };
  }
  const parsedFrontend =
    archMode === "DUAL" && frontendInputMode === "MANUAL"
      ? parseGitHubRepoInput(manualFrontendUrl)
      : null;
  if (archMode === "DUAL" && frontendInputMode === "MANUAL" && !parsedFrontend) {
    return {
      ok: false,
      error: "Please enter a valid Frontend GitHub repository URL (e.g. https://github.com/owner/frontend).",
    };
  }

  const primaryFullName =
    inputMode === "SELECT" ? selectedRepo?.full_name || "" : parsedPrimary!.fullName;
  const primaryCloneUrl =
    inputMode === "MANUAL" && parsedPrimary ? parsedPrimary.cloneUrl : undefined;
  const effectiveBranch =
    inputMode === "MANUAL"
      ? parsedPrimary?.branch || (branch && branch !== "main" ? branch : undefined)
      : branch || undefined;
  const effectiveBackendDir =
    backendDir.trim() ||
    (rootDir.trim() && rootDir.trim() !== "./" ? rootDir.trim() : undefined);

  return {
    ok: true,
    request: {
      repository: {
        full_name: primaryFullName,
        ...(primaryCloneUrl ? { clone_url: primaryCloneUrl } : {}),
        ...(inputMode === "SELECT" && selectedRepo?.id ? { id: selectedRepo.id } : {}),
      },
      ...(effectiveBranch ? { target_revision: effectiveBranch } : {}),
      require_manual_approval: requireManualGate,
      architecture: archMode === "DUAL" ? "dual_repo" : "monorepo",
      ...(archMode === "DUAL" && targetFrontendRepo
        ? {
            frontend_repository: {
              full_name:
                frontendInputMode === "SELECT"
                  ? selectedFrontendRepo?.full_name || ""
                  : parsedFrontend!.fullName,
              ...(frontendInputMode === "MANUAL" && parsedFrontend
                ? { clone_url: parsedFrontend.cloneUrl }
                : {}),
              ...(frontendInputMode === "SELECT" && selectedFrontendRepo?.id
                ? { id: selectedFrontendRepo.id }
                : {}),
            },
            ...(parsedFrontend?.branch || frontendBranch
              ? { frontend_revision: parsedFrontend?.branch || frontendBranch }
              : {}),
          }
        : {}),
      ...(archMode === "MONO" && effectiveBackendDir ? { backend_dir: effectiveBackendDir } : {}),
      ...(archMode === "MONO" && frontendDir.trim() ? { frontend_dir: frontendDir.trim() } : {}),
    },
  };
}
