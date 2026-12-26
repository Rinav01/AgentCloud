"use client";

import { ArrowRight, FolderGit2, Layers } from "lucide-react";
import { GithubHandshakeWire } from "@/components/services/GithubHandshakeWire";
import RepoPickerCard from "@/components/projects/new/RepoPickerCard";
import { ArchitectureSelectorCard } from "@/components/projects/new/QuickStartPanels";
import type { GithubConnection } from "@/lib/projects/useGithubConnection";
import type { WizardStepProps } from "./types";

/** Step 1: connect GitHub, choose the layout, and pick (or paste) the repository. */
export default function RepositoryStep({
  state,
  view,
  dispatch,
  github,
}: WizardStepProps & { github: GithubConnection }) {
  const { archMode, branch, frontendBranch } = state;
  const { targetRepo, targetFrontendRepo } = view;
  return (
    <div className="space-y-5">
      <GithubHandshakeWire
        compact
        connected={github.isConnectedGithub}
        githubLogin={github.githubLogin}
        installationId={github.installationId}
        onConnect={github.handleConnectGithub}
        onDisconnect={github.handleDisconnect}
      />

      {/* Architecture Topology Selector */}
      <ArchitectureSelectorCard
        archMode={archMode}
        onChangeMode={(value) => dispatch({ type: "set", field: "archMode", value })}
      />

      {github.repoLoadError && (
        <div
          role="alert"
          data-testid="repo-load-error"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <span>
            Couldn&apos;t load your repositories. {github.repoLoadError} You can still paste a repository URL.
          </span>
          <button
            type="button"
            onClick={github.retryLoadRepositories}
            className="rounded-md border border-rose-400/40 px-3 py-1 font-medium hover:bg-rose-500/20 cursor-pointer"
          >
            Try again
          </button>
        </div>
      )}

      <RepoPickerCard
        title={
          archMode === "DUAL"
            ? "Select Backend Repository"
            : "Select GitHub Repository"
        }
        subtitle={
          archMode === "DUAL"
            ? "Primary backend API or service repository."
            : "Choose an authorized repository or paste a public Git URL."
        }
        inputMode={state.inputMode}
        onInputModeChange={(value) => dispatch({ type: "set", field: "inputMode", value })}
        isConnectedGithub={github.isConnectedGithub}
        githubLogin={github.githubLogin}
        repositories={github.repositories}
        loadingRepos={github.loadingRepos}
        selectedRepo={state.selectedRepo}
        onSelectRepo={(repo) => dispatch({ type: "selectRepo", repo })}
        manualUrl={state.manualRepoUrl}
        onManualUrlChange={(value) => dispatch({ type: "setManualRepoUrl", value })}
        manualUrlError={view.manualRepoError}
        search={state.search}
        onSearchChange={(value) => dispatch({ type: "set", field: "search", value })}
        onConnectGithub={github.handleConnectGithub}
        onUseDemoRepos={github.handleUseDemoRepos}
        onDisconnect={github.handleDisconnect}
        manualPlaceholder={
          archMode === "DUAL"
            ? "https://github.com/organization/backend-repo"
            : "https://github.com/organization/service-repo"
        }
      />

      {archMode === "DUAL" && (
        <RepoPickerCard
          title="Select Frontend Repository"
          subtitle="Separate frontend web application paired with your backend."
          inputMode={state.frontendInputMode}
          onInputModeChange={(value) => dispatch({ type: "set", field: "frontendInputMode", value })}
          isConnectedGithub={github.isConnectedGithub}
          githubLogin={github.githubLogin}
          repositories={github.repositories}
          loadingRepos={github.loadingRepos}
          selectedRepo={state.selectedFrontendRepo}
          onSelectRepo={(repo) => dispatch({ type: "selectFrontendRepo", repo })}
          manualUrl={state.manualFrontendUrl}
          onManualUrlChange={(value) => dispatch({ type: "set", field: "manualFrontendUrl", value })}
          search={state.frontendSearch}
          onSearchChange={(value) => dispatch({ type: "set", field: "frontendSearch", value })}
          onConnectGithub={github.handleConnectGithub}
          onUseDemoRepos={github.handleUseDemoRepos}
          onDisconnect={github.handleDisconnect}
          manualPlaceholder="https://github.com/organization/frontend-repo"
          manualUrlError={view.manualFrontendError}
        />
      )}

      {/* Sticky-Friendly Step 1 Footer Bar */}
      <div className="sticky bottom-3 z-20 flex flex-col gap-3 rounded-2xl border border-zinc-700/90 bg-surface/95 px-4 py-3.5 shadow-2xl backdrop-blur-md sm:static sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="space-y-1 font-mono text-xs text-zinc-400 min-w-0">
          {targetRepo ? (
            <div className="flex flex-wrap items-center gap-2 text-zinc-200">
              <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span className="truncate">
                {archMode === "DUAL" ? "Backend:" : "Selected:"}{" "}
                <strong className="text-white">{targetRepo}</strong>
              </span>
              <span className="text-zinc-400">({branch})</span>
            </div>
          ) : (
            <span>
              {archMode === "DUAL"
                ? "No backend repository selected"
                : "No repository selected"}
            </span>
          )}
          {archMode === "DUAL" && (
            <div className="flex flex-wrap items-center gap-2 text-zinc-300">
              <Layers className="h-3.5 w-3.5 shrink-0 text-blue-400" />
              {targetFrontendRepo ? (
                <>
                  <span className="truncate">
                    Frontend:{" "}
                    <strong className="text-white">
                      {targetFrontendRepo}
                    </strong>
                  </span>
                  <span className="text-zinc-400">
                    ({frontendBranch})
                  </span>
                </>
              ) : (
                <span className="text-zinc-400">
                  Select a frontend repository to continue
                </span>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={!view.canContinueStep1}
          onClick={() => dispatch({ type: "goToStep", step: 2 })}
          className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-zinc-100 px-5 text-xs font-semibold text-zinc-950 transition-[color,background-color,transform] duration-150 hover:bg-white active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto cursor-pointer"
        >
          <span>Continue</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
