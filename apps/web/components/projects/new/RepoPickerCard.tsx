"use client";

import React, { useId } from "react";
import {
  CheckCircle2,
  ExternalLink,
  FolderGit2,
  GitBranch,
  Globe,
  Lock,
  Search,
  Sparkles,
  Unlink,
} from "lucide-react";
import RepositoryPickerSkeleton from "@/components/skeletons/RepositoryPickerSkeleton";
import { RepositoryOption } from "@/lib/api/types";

export interface RepoPickerCardProps {
  title: string;
  subtitle: string;
  inputMode: "SELECT" | "MANUAL";
  onInputModeChange: (mode: "SELECT" | "MANUAL") => void;
  isConnectedGithub: boolean;
  githubLogin: string | null;
  repositories: RepositoryOption[];
  loadingRepos: boolean;
  selectedRepo: RepositoryOption | null;
  onSelectRepo: (repo: RepositoryOption) => void;
  manualUrl: string;
  onManualUrlChange: (url: string) => void;
  search: string;
  onSearchChange: (q: string) => void;
  onConnectGithub: () => void;
  onUseDemoRepos: () => void;
  onDisconnect: () => void;
  isDemo?: boolean;
  onExitDemo?: () => void;
  manualPlaceholder?: string;
  /** Shown under the manual URL field when what was typed isn't a usable repository. */
  manualUrlError?: string | null;
}

export default function RepoPickerCard({
  title,
  subtitle,
  inputMode,
  onInputModeChange,
  isConnectedGithub,
  githubLogin,
  repositories,
  loadingRepos,
  selectedRepo,
  onSelectRepo,
  manualUrl,
  onManualUrlChange,
  search,
  onSearchChange,
  onConnectGithub,
  onUseDemoRepos,
  onDisconnect,
  isDemo = false,
  onExitDemo,
  manualPlaceholder = "https://github.com/organization/service-repo",
  manualUrlError,
}: RepoPickerCardProps) {
  const manualInputId = useId();
  const filtered = repositories.filter((r) =>
    r.full_name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="rounded-2xl border border-zinc-800 bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-3.5">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">{title}</h2>
          <p className="mt-0.5 text-xs text-zinc-400">{subtitle}</p>
        </div>
        <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => onInputModeChange("SELECT")}
            className={`rounded-md px-3 py-1 font-medium transition-colors cursor-pointer ${
              inputMode === "SELECT"
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            GitHub App
          </button>
          <button
            type="button"
            onClick={() => onInputModeChange("MANUAL")}
            className={`rounded-md px-3 py-1 font-medium transition-colors cursor-pointer ${
              inputMode === "MANUAL"
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Git URL
          </button>
        </div>
      </div>

      {inputMode === "SELECT" ? (
        <div className="mt-4">
          {!isConnectedGithub && repositories.length === 0 && !loadingRepos ? (
            <div className="my-1 rounded-xl border border-dashed border-zinc-800 bg-canvas p-6 text-center sm:p-8">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-zinc-800 bg-surface text-zinc-100 shadow-md">
                <FolderGit2 className="h-6 w-6 text-zinc-300" />
              </div>

              <h3 className="mt-4 text-sm font-semibold text-zinc-100">
                Connect your GitHub Account
              </h3>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-zinc-400">
                Authorize the AgentCloud GitHub App to pick a repository, or load ready-made demo repositories to test the full autonomous deployment flow immediately.
              </p>

              <div className="mt-5 flex flex-col items-stretch justify-center gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
                <button
                  type="button"
                  onClick={onConnectGithub}
                  className="inline-flex min-h-9 items-center justify-center gap-2 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 shadow transition-[color,background-color,border-color,opacity,transform,box-shadow] hover:bg-white cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5 text-zinc-900" />
                  <span>Connect GitHub App</span>
                </button>

                <button
                  type="button"
                  onClick={onUseDemoRepos}
                  className="inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 cursor-pointer"
                >
                  <span>Try Demo Repositories</span>
                </button>
              </div>

              <div className="mt-5 border-t border-zinc-800/80 pt-3.5 font-mono text-xs text-zinc-400">
                Or paste any public repository URL via the{" "}
                <button
                  type="button"
                  onClick={() => onInputModeChange("MANUAL")}
                  className="text-zinc-300 underline hover:text-white cursor-pointer"
                >
                  Git URL tab
                </button>
                .
              </div>
            </div>
          ) : (
            <div>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-950/60 px-3 py-2 font-mono text-xs">
                <div className="flex items-center gap-2">
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
                  <span className="text-zinc-300">
                    {isDemo
                      ? "Demo repositories"
                      : `Connected${githubLogin ? ` as @${githubLogin}` : " to GitHub App"}`}
                  </span>
                </div>
                {isDemo ? (
                  <button
                    type="button"
                    onClick={onExitDemo}
                    className="text-xs font-medium text-zinc-200 underline underline-offset-4 hover:text-white cursor-pointer"
                  >
                    Use my own repositories
                  </button>
                ) : (
                  <div className="flex items-center gap-3">
                    <a
                      href="https://github.com/apps/agentcloud-dev-a34656/installations/new"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-zinc-400 transition-colors hover:text-zinc-200"
                    >
                      <span>Manage Repos</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <button
                      type="button"
                      onClick={onDisconnect}
                      className="inline-flex items-center gap-1 text-xs text-zinc-400 transition-colors hover:text-rose-400 cursor-pointer"
                    >
                      <Unlink className="h-3 w-3" />
                      <span>Disconnect</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="relative mb-3">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-400" />
                <input
                  aria-label="Filter repositories"
                  type="text"
                  placeholder="Filter repositories..."
                  value={search}
                  onChange={(e) => onSearchChange(e.target.value)}
                  className="h-9 w-full rounded-lg border border-zinc-800 bg-canvas pl-8 pr-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-zinc-600 focus:outline-none"
                />
              </div>

              <div className="max-h-72 divide-y divide-zinc-800/80 overflow-y-auto rounded-xl border border-zinc-800 bg-canvas">
                {loadingRepos ? (
                  <div className="p-3">
                    <RepositoryPickerSkeleton count={4} />
                  </div>
                ) : filtered.length === 0 ? (
                  <div className="p-6 text-center font-mono text-xs text-zinc-400">
                    {search
                      ? `No repositories match "${search}".`
                      : "No repositories accessible. Grant access on GitHub."}
                  </div>
                ) : (
                  filtered.map((repo) => {
                    const active = selectedRepo?.id === repo.id;
                    return (
                      <button
                        key={repo.id}
                        type="button"
                        onClick={() => onSelectRepo(repo)}
                        className={`flex w-full flex-col gap-2 px-3.5 py-3 text-left text-xs transition-colors sm:flex-row sm:items-center sm:justify-between cursor-pointer ${
                          active
                            ? "bg-emerald-500/10 text-zinc-50"
                            : "text-zinc-300 hover:bg-zinc-900/80"
                        }`}
                      >
                        <div className="flex min-w-0 items-start gap-2.5">
                          <FolderGit2
                            className={`mt-0.5 h-4 w-4 shrink-0 ${
                              active ? "text-emerald-400" : "text-zinc-400"
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate font-mono font-semibold text-zinc-100">
                                {repo.full_name}
                              </span>
                              <span className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 font-mono text-xs text-zinc-400">
                                {repo.private ? (
                                  <>
                                    <Lock className="h-2.5 w-2.5" /> Private
                                  </>
                                ) : (
                                  <>
                                    <Globe className="h-2.5 w-2.5" /> Public
                                  </>
                                )}
                              </span>
                            </div>
                            {repo.description && (
                              <p className="mt-0.5 line-clamp-1 text-xs text-zinc-400">
                                {repo.description}
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center justify-between gap-2 pl-6 sm:justify-end sm:pl-0">
                          <span className="flex items-center gap-1 font-mono text-xs text-zinc-400">
                            <GitBranch className="h-3 w-3" />
                            {repo.default_branch}
                          </span>
                          {active && (
                            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          <div>
            <label htmlFor={manualInputId} className="mb-1.5 block text-xs font-medium text-zinc-300">
              Repository URL or Owner/Repo Slug
            </label>
            <input
              id={manualInputId}
              type="text"
              placeholder={manualPlaceholder}
              value={manualUrl}
              onChange={(e) => onManualUrlChange(e.target.value)}
              aria-invalid={Boolean(manualUrlError)}
              aria-describedby={`${manualInputId}-hint`}
              className={`h-10 w-full rounded-lg border bg-canvas px-3 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none ${
                manualUrlError ? "border-rose-500/60 focus:border-rose-400" : "border-zinc-800 focus:border-zinc-600"
              }`}
            />
            <p
              id={`${manualInputId}-hint`}
              className={`mt-1 text-xs ${manualUrlError ? "text-rose-300" : "text-zinc-400"}`}
            >
              {manualUrlError || "Supports public GitHub repositories or custom clone URLs."}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
