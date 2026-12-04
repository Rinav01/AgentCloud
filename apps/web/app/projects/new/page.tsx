"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  FolderGit2,
  Lock,
  Globe,
  ArrowRight,
  ArrowLeft,
  ChevronRight,
  Search,
  CheckCircle2,
  GitBranch,
  FolderTree,
  Cpu,
  ShieldCheck,
  Sparkles,
  ExternalLink,
  Unlink,
  RefreshCw,
  AlertCircle,
  Layers,
  Server,
} from "lucide-react";
import Navbar from "@/components/layout/Navbar";
import RepositoryPickerSkeleton from "@/components/skeletons/RepositoryPickerSkeleton";
import { GithubHandshakeWire } from "@/components/services/GithubHandshakeWire";
import { projectsApi } from "@/lib/api/projectsApi";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { servicesApi } from "@/lib/api/servicesApi";
import { DEMO_REPOS, DemoRepoItem } from "@/lib/services/serviceSimStore";
import { RepositoryOption } from "@/lib/api/types";

const WIZARD_STEPS = [
  { id: 1, title: "1. Source Repository" },
  { id: 2, title: "2. Branch & Monorepo Path" },
  { id: 3, title: "3. Framework & Runtime" },
  { id: 4, title: "4. Review & Launch" },
];

interface RepoPickerCardProps {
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
  manualPlaceholder?: string;
}

function RepoPickerCard({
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
  manualPlaceholder = "https://github.com/organization/service-repo",
}: RepoPickerCardProps) {
  const filtered = repositories.filter((r) =>
    r.full_name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="rounded-lg border border-zinc-800 bg-[#121215] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">{title}</h2>
          <p className="text-xs text-zinc-400">{subtitle}</p>
        </div>
        <div className="inline-flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => onInputModeChange("SELECT")}
            className={`rounded px-2.5 py-1 font-medium transition-colors ${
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
            className={`rounded px-2.5 py-1 font-medium transition-colors ${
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
            <div className="my-2 rounded-lg border border-dashed border-zinc-800 bg-[#09090b] p-8 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-zinc-800 bg-[#121215] text-zinc-100 shadow-md">
                <FolderGit2 className="h-6 w-6 text-zinc-300" />
              </div>

              <h3 className="mt-4 text-sm font-semibold text-zinc-100">
                Connect your GitHub Account
              </h3>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-zinc-400">
                Authorize the AgentCloud GitHub App to choose repositories for deployment. Repositories are accessed using short-lived RS256 installation tokens scoped strictly to your selected projects.
              </p>

              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={onConnectGithub}
                  className="inline-flex items-center gap-2 rounded-md bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-white shadow transition-all cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5 text-zinc-900" />
                  <span>Connect GitHub App</span>
                </button>

                <button
                  type="button"
                  onClick={onUseDemoRepos}
                  className="inline-flex items-center gap-2 rounded-md border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  <span>Try Demo Repositories</span>
                </button>
              </div>

              <div className="mt-6 border-t border-zinc-800/80 pt-4 text-[11px] font-mono text-zinc-500">
                Or enter a public repository URL directly via the{" "}
                <button
                  type="button"
                  onClick={() => onInputModeChange("MANUAL")}
                  className="text-zinc-300 underline hover:text-white"
                >
                  Git URL tab
                </button>
                .
              </div>
            </div>
          ) : (
            <div>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-800/80 bg-zinc-950/60 px-3 py-2 text-xs font-mono">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
                  <span className="text-zinc-300">
                    Connected{githubLogin ? ` as @${githubLogin}` : " to GitHub App"}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <a
                    href="https://github.com/apps/agentcloud-dev-a34656/installations/new"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200 transition-colors"
                  >
                    <span>Manage Repositories</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <button
                    type="button"
                    onClick={onDisconnect}
                    className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-red-400 transition-colors cursor-pointer"
                  >
                    <Unlink className="h-3 w-3" />
                    <span>Disconnect</span>
                  </button>
                </div>
              </div>

              <div className="relative mb-3">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-500" />
                <input
                  type="text"
                  placeholder="Filter repositories..."
                  value={search}
                  onChange={(e) => onSearchChange(e.target.value)}
                  className="h-8 w-full rounded-md border border-zinc-800 bg-[#09090b] pl-8 pr-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-zinc-600 focus:outline-none"
                />
              </div>

              <div className="max-h-72 divide-y divide-zinc-800/80 overflow-y-auto rounded-md border border-zinc-800 bg-[#09090b]">
                {loadingRepos ? (
                  <div className="p-3">
                    <RepositoryPickerSkeleton count={4} />
                  </div>
                ) : filtered.length === 0 ? (
                  <div className="p-6 text-center text-xs text-zinc-500 font-mono">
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
                        className={`flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs transition-colors cursor-pointer ${
                          active
                            ? "bg-zinc-800/90 text-zinc-100"
                            : "text-zinc-300 hover:bg-zinc-900"
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <FolderGit2 className="h-4 w-4 text-zinc-400 shrink-0" />
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-medium text-zinc-100">
                                {repo.full_name}
                              </span>
                              <span className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.2 text-[10px] text-zinc-400 font-mono">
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
                              <p className="mt-0.5 line-clamp-1 text-[11px] text-zinc-400">
                                {repo.description}
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="flex items-center gap-1 text-[11px] font-mono text-zinc-500">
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
            <label className="mb-1.5 block text-xs font-medium text-zinc-300">
              Repository URL or Owner/Repo Slug
            </label>
            <input
              type="text"
              placeholder={manualPlaceholder}
              value={manualUrl}
              onChange={(e) => onManualUrlChange(e.target.value)}
              className="h-9 w-full rounded-md border border-zinc-800 bg-[#09090b] px-3 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-zinc-600 focus:outline-none"
            />
            <p className="mt-1 text-[11px] text-zinc-500">
              Supports public GitHub repositories or custom clone URLs.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

function NewProjectContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);

  // GitHub Connection State
  const [isConnectedGithub, setIsConnectedGithub] = useState(false);
  const [githubLogin, setGithubLogin] = useState<string | null>(null);
  const [installationId, setInstallationId] = useState<number | null>(null);
  const [isExchangingCode, setIsExchangingCode] = useState(false);
  const [connectSuccessNotice, setConnectSuccessNotice] = useState<string | null>(null);

  useEffect(() => {
    // Never leak/restore a preselected repository or draft across deployments
    if (typeof window !== "undefined") {
      localStorage.removeItem("agentcloud_selected_repo");
      localStorage.removeItem("agentcloud_wizard_draft");
    }
  }, []);
  const [repositories, setRepositories] = useState<RepositoryOption[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedRepo, setSelectedRepo] = useState<RepositoryOption | null>(null);

  // Repository Topology: "MONO" (single/monorepo) or "DUAL" (separate backend + frontend repos)
  const [archMode, setArchMode] = useState<"MONO" | "DUAL">("MONO");

  // Input Mode: "SELECT" (GitHub App list) or "MANUAL" (Git URL)
  const [inputMode, setInputMode] = useState<"SELECT" | "MANUAL">("SELECT");
  const [manualRepoUrl, setManualRepoUrl] = useState("");

  // Dual-Repo Frontend Selection
  const [frontendInputMode, setFrontendInputMode] = useState<"SELECT" | "MANUAL">("SELECT");
  const [selectedFrontendRepo, setSelectedFrontendRepo] = useState<RepositoryOption | null>(null);
  const [manualFrontendUrl, setManualFrontendUrl] = useState("");
  const [frontendSearch, setFrontendSearch] = useState("");

  // Step 2: Branch & Monorepo directory
  const [branch, setBranch] = useState("main");
  const [frontendBranch, setFrontendBranch] = useState("main");
  const [rootDir, setRootDir] = useState("./");
  const [backendDir, setBackendDir] = useState("");
  const [frontendDir, setFrontendDir] = useState("");
  const [projectName, setProjectName] = useState("");
  const [description, setDescription] = useState("");

  // Step 3: Framework & Runtime
  const [frameworkPreset, setFrameworkPreset] = useState("AUTO");
  const [requireManualGate, setRequireManualGate] = useState(true);

  // Step 4: Submission
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const exchangedCodeRef = useRef<string | null>(null);

  const applyRepoList = (list: Array<RepositoryOption | DemoRepoItem>) => {
    const formatted: RepositoryOption[] = list.map((item, idx) => ({
      id: item.id || idx + 1,
      full_name: item.full_name,
      private: Boolean(item.private),
      default_branch: item.default_branch || "main",
      description: item.description || "Cloud repository workspace",
    }));

    setRepositories(formatted);
    // Never preselect a repository: force an explicit user choice every deployment
  };

  // Load Repositories from live GitHub App or Database fallback
  const loadRepositories = async (isLiveConnected: boolean) => {
    setLoadingRepos(true);
    try {
      if (isLiveConnected) {
        const liveList = await servicesApi.listGithubRepositories();
        if (liveList && liveList.length > 0) {
          applyRepoList(liveList);
          return;
        }
      }

      // Check database repos
      const dbList = await projectsApi.listRepositories();
      if (dbList && dbList.length > 0) {
        setIsConnectedGithub(true);
        applyRepoList(dbList);
        return;
      }

      // If no repos found, keep empty
      setRepositories([]);
      setSelectedRepo(null);
    } catch {
      setRepositories([]);
    } finally {
      setLoadingRepos(false);
    }
  };

  // Check if a valid GitHub session already exists
  const checkExistingSession = async () => {
    try {
      const whoami = await servicesApi.getGithubWhoami();
      if (whoami && whoami.installation_id) {
        setIsConnectedGithub(true);
        setGithubLogin(whoami.github_login || null);
        setInstallationId(whoami.installation_id);
        await loadRepositories(true);
        return;
      }
    } catch {
      // Not authenticated with live GitHub App
    }

    // Try reading cached projects/repos or start clean
    await loadRepositories(false);
  };

  // 1. Check for incoming OAuth / GitHub App callback parameters (?login_code=...)
  useEffect(() => {
    const loginCode = searchParams.get("login_code");
    const reason = searchParams.get("reason");

    const initTimer = setTimeout(() => {
      if (reason) {
        setError(`GitHub connection failed: ${reason.replace(/_/g, " ")}`);
      }

      if (loginCode) {
        if (exchangedCodeRef.current === loginCode) {
          return;
        }
        exchangedCodeRef.current = loginCode;
        setError("");
        setIsExchangingCode(true);
        servicesApi
          .exchangeLoginCode(loginCode)
          .then((res) => {
            if (res?.session_token) {
              localStorage.setItem("agentcloud_session_token", res.session_token);
              document.cookie = `agentcloud_session_token=${res.session_token}; path=/; max-age=86400; SameSite=Lax`;
              setIsConnectedGithub(true);
              setGithubLogin(res.github_login || null);
              setInstallationId(res.installation_id || null);
              setError("");
              setConnectSuccessNotice("GitHub App connected successfully! Your repositories are ready.");
              // Clean query params from URL bar
              if (typeof window !== "undefined") {
                window.history.replaceState({}, "", window.location.pathname);
              }
              // Load the newly accessible GitHub repositories
              loadRepositories(true);
            }
          })
          .catch(async () => {
            // If the single-use code was already consumed or session is already active, verify existing session
            try {
              const whoami = await servicesApi.getGithubWhoami();
              if (whoami && whoami.installation_id) {
                setIsConnectedGithub(true);
                setGithubLogin(whoami.github_login || null);
                setInstallationId(whoami.installation_id);
                setError("");
                setConnectSuccessNotice("GitHub App connected successfully! Your repositories are ready.");
                await loadRepositories(true);
                return;
              }
            } catch {
              // Ignore whoami failure
            }
            // If we already have a valid session in storage, don't show an error
            const existingToken = typeof window !== "undefined" ? localStorage.getItem("agentcloud_session_token") : null;
            if (!existingToken) {
              setConnectSuccessNotice(null);
              setError("Failed to verify GitHub authorization session. Please try connecting again.");
            } else {
              setError("");
            }
            loadRepositories(false);
          })
          .finally(() => {
            setIsExchangingCode(false);
          });
        return;
      }

      // Normal initial load: check if already connected
      void checkExistingSession();
    }, 0);

    return () => clearTimeout(initTimer);
  }, [searchParams]);

  const handleSelectRepo = (repo: RepositoryOption) => {
    setSelectedRepo(repo);
    setBranch(repo.default_branch || "main");
    const namePart = repo.full_name.includes("/")
      ? repo.full_name.split("/")[1]
      : repo.full_name;
    setProjectName(namePart);
    setDescription(repo.description || "Automated cloud deployment workspace");
  };

  const handleSelectFrontendRepo = (repo: RepositoryOption) => {
    setSelectedFrontendRepo(repo);
    setFrontendBranch(repo.default_branch || "main");
  };

  // Load demo repos so developers can try the wizard immediately without GitHub App setup
  const handleUseDemoRepos = () => {
    applyRepoList(DEMO_REPOS);
    setIsConnectedGithub(true);
    setGithubLogin("demo-user");
    setConnectSuccessNotice("Loaded demo repositories for sandbox testing.");
  };

  const handleConnectGithub = () => {
    window.location.href = servicesApi.getGithubInstallUrl();
  };

  const handleDisconnect = () => {
    localStorage.removeItem("agentcloud_session_token");
    document.cookie = "agentcloud_session_token=; path=/; max-age=0; SameSite=Lax";
    setIsConnectedGithub(false);
    setGithubLogin(null);
    setInstallationId(null);
    setRepositories([]);
    setSelectedRepo(null);
    setSelectedFrontendRepo(null);
    setConnectSuccessNotice(null);
  };

  const targetRepo =
    inputMode === "SELECT" ? selectedRepo?.full_name : manualRepoUrl.trim();
  const targetFrontendRepo =
    frontendInputMode === "SELECT"
      ? selectedFrontendRepo?.full_name
      : manualFrontendUrl.trim();
  const canContinueStep1 = Boolean(
    targetRepo && (archMode === "MONO" || targetFrontendRepo)
  );

  // Step 4: Launch Orchestration & Deployment
  const handleCreate = async () => {
    setError("");
    if (!targetRepo) {
      setError("Please select or enter a valid GitHub repository.");
      return;
    }
    if (archMode === "DUAL" && !targetFrontendRepo) {
      setError("Please select or enter a Frontend repository for Multi-Repo mode.");
      return;
    }
    if (!projectName.trim()) {
      setError("Please enter a project name.");
      return;
    }

    const normalizeSlug = (raw: string) =>
      raw
        .trim()
        .replace(/^https?:\/\/github\.com\//, "")
        .replace(/\.git$/, "");

    setIsSubmitting(true);
    try {
      try {
        const effectiveBackendDir =
          backendDir.trim() || (rootDir.trim() && rootDir.trim() !== "./" ? rootDir.trim() : undefined);
        const record = await deploymentsApi.orchestrate({
          repository: {
            full_name: normalizeSlug(targetRepo),
            ...(selectedRepo?.id ? { id: selectedRepo.id } : {}),
          },
          target_revision: branch,
          require_manual_approval: requireManualGate,
          architecture: archMode === "DUAL" ? "dual_repo" : "monorepo",
          ...(archMode === "DUAL" && targetFrontendRepo
            ? {
                frontend_repository: {
                  full_name: normalizeSlug(targetFrontendRepo),
                  ...(selectedFrontendRepo?.id
                    ? { id: selectedFrontendRepo.id }
                    : {}),
                },
                frontend_revision: frontendBranch || "main",
              }
            : {}),
          ...(archMode === "MONO" && effectiveBackendDir
            ? { backend_dir: effectiveBackendDir }
            : {}),
          ...(archMode === "MONO" && frontendDir.trim()
            ? { frontend_dir: frontendDir.trim() }
            : {}),
        });
        router.push(`/projects/${record.deployment_id}`);
        return;
      } catch {
        const created = await projectsApi.create({
          name: projectName.trim(),
          description: description.trim() || "Cloud deployment project",
          repo_url: targetRepo,
        });
        router.push(`/projects/${created.id}`);
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to initialize deployment."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#09090b] text-zinc-100">
      <Navbar />

      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        {/* Breadcrumb */}
        <div className="flex items-center gap-1.5 font-mono text-xs text-zinc-400">
          <Link href="/projects" className="hover:text-zinc-100 transition-colors">
            Projects
          </Link>
          <ChevronRight className="h-3.5 w-3.5 text-zinc-600" />
          <span className="text-zinc-200">New Project Wizard</span>
        </div>

        <h1 className="mt-2 text-xl font-semibold tracking-tight text-zinc-100">
          Import Git Repository
        </h1>
        <p className="mt-1 text-xs text-zinc-400">
          Connect your GitHub account, choose an authorized repository, and deploy to automated scanning & sandboxes.
        </p>

        {/* Success / Error Alerts */}
        {connectSuccessNotice && (
          <div className="mt-4 flex items-center justify-between rounded-md border border-emerald-500/30 bg-emerald-950/20 p-3 text-xs text-emerald-300">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              <span>{connectSuccessNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setConnectSuccessNotice(null)}
              className="text-emerald-400 hover:text-emerald-200 text-xs font-mono"
            >
              Dismiss
            </button>
          </div>
        )}

        {error && (
          <div className="mt-4 flex items-center gap-2 rounded-md border border-red-500/30 bg-red-950/20 p-3 text-xs text-red-300">
            <AlertCircle className="h-4 w-4 text-red-400 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {isExchangingCode && (
          <div className="mt-4 flex items-center gap-2.5 rounded-md border border-indigo-500/30 bg-indigo-950/20 p-3 text-xs text-indigo-300">
            <RefreshCw className="h-4 w-4 animate-spin text-indigo-400 shrink-0" />
            <span>Verifying GitHub App installation credentials and minting scoped session token...</span>
          </div>
        )}

        {/* 4-Step Progress Bar */}
        <div className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {WIZARD_STEPS.map((s) => {
            const isCompleted = step > s.id;
            const isCurrent = step === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setStep(s.id as 1 | 2 | 3 | 4)}
                className={`flex items-center justify-between rounded-md border px-3 py-2 text-left text-xs font-medium transition-colors ${
                  isCurrent
                    ? "border-zinc-500 bg-zinc-900 text-zinc-100"
                    : isCompleted
                    ? "border-zinc-800 bg-[#121215] text-emerald-400"
                    : "border-zinc-800/80 bg-[#0c0c0e] text-zinc-500"
                }`}
              >
                <span className="truncate">{s.title}</span>
                {isCompleted && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
              </button>
            );
          })}
        </div>

        {/* Step 1: Repository Selection */}
        {step === 1 && (
          <div className="mt-5 space-y-5">
            {/* Visual Handshake Wire */}
            <GithubHandshakeWire
              compact
              connected={isConnectedGithub}
              githubLogin={githubLogin}
              installationId={installationId}
              onConnect={handleConnectGithub}
              onDisconnect={handleDisconnect}
            />

            {/* Architecture Topology Selector (Ask before selecting repo) */}
            <div className="rounded-lg border border-zinc-800 bg-[#121215] p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Choose Repository Topology
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Select whether your project lives in a single monorepo or across separate backend and frontend repositories.
                  </p>
                </div>
                <span className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 font-mono text-[10px] text-zinc-400">
                  {archMode === "MONO" ? "Mono / Single Repo" : "Multi / Dual Repo"}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setArchMode("MONO")}
                  className={`flex items-start gap-3 rounded-lg border p-3.5 text-left transition-all cursor-pointer ${
                    archMode === "MONO"
                      ? "border-emerald-500/60 bg-emerald-500/5 text-zinc-100"
                      : "border-zinc-800 bg-[#09090b] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                  }`}
                >
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-zinc-800 bg-zinc-900 text-zinc-200">
                    <Layers className="h-4 w-4 text-emerald-400" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                      <span>Mono Repo / Single Repo</span>
                      {archMode === "MONO" && (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                      )}
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                      Deploy a single repository or a monorepo with backend and frontend subfolders.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setArchMode("DUAL")}
                  className={`flex items-start gap-3 rounded-lg border p-3.5 text-left transition-all cursor-pointer ${
                    archMode === "DUAL"
                      ? "border-emerald-500/60 bg-emerald-500/5 text-zinc-100"
                      : "border-zinc-800 bg-[#09090b] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                  }`}
                >
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-zinc-800 bg-zinc-900 text-zinc-200">
                    <Server className="h-4 w-4 text-blue-400" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                      <span>Multi / Dual Repo</span>
                      {archMode === "DUAL" && (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                      )}
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                      Pair two separate repositories (Backend API + Frontend UI) on a unified sandbox network.
                    </p>
                  </div>
                </button>
              </div>
            </div>

            {/* Repository Picker Card(s) */}
            <RepoPickerCard
              title={
                archMode === "DUAL"
                  ? "Select Backend Repository"
                  : "Select GitHub Repository"
              }
              subtitle={
                archMode === "DUAL"
                  ? "Primary backend API or service repository."
                  : "Choose from authorized GitHub App installations or provide a manual Git URL."
              }
              inputMode={inputMode}
              onInputModeChange={setInputMode}
              isConnectedGithub={isConnectedGithub}
              githubLogin={githubLogin}
              repositories={repositories}
              loadingRepos={loadingRepos}
              selectedRepo={selectedRepo}
              onSelectRepo={handleSelectRepo}
              manualUrl={manualRepoUrl}
              onManualUrlChange={(value) => {
                setManualRepoUrl(value);
                const parts = value.split("/").filter(Boolean);
                if (parts.length > 0) {
                  setProjectName(parts[parts.length - 1].replace(".git", ""));
                }
              }}
              search={search}
              onSearchChange={setSearch}
              onConnectGithub={handleConnectGithub}
              onUseDemoRepos={handleUseDemoRepos}
              onDisconnect={handleDisconnect}
              manualPlaceholder={
                archMode === "DUAL"
                  ? "https://github.com/organization/backend-repo"
                  : "https://github.com/organization/service-repo"
              }
            />

            {archMode === "DUAL" && (
              <RepoPickerCard
                title="Select Frontend Repository"
                subtitle="Separate frontend web application repository paired with your backend."
                inputMode={frontendInputMode}
                onInputModeChange={setFrontendInputMode}
                isConnectedGithub={isConnectedGithub}
                githubLogin={githubLogin}
                repositories={repositories}
                loadingRepos={loadingRepos}
                selectedRepo={selectedFrontendRepo}
                onSelectRepo={handleSelectFrontendRepo}
                manualUrl={manualFrontendUrl}
                onManualUrlChange={setManualFrontendUrl}
                search={frontendSearch}
                onSearchChange={setFrontendSearch}
                onConnectGithub={handleConnectGithub}
                onUseDemoRepos={handleUseDemoRepos}
                onDisconnect={handleDisconnect}
                manualPlaceholder="https://github.com/organization/frontend-repo"
              />
            )}

            {/* Step 1 Footer Action Bar */}
            <div className="rounded-lg border border-zinc-800 bg-[#121215] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-zinc-400 font-mono space-y-1">
                {targetRepo ? (
                  <div className="flex flex-wrap items-center gap-2 text-zinc-200">
                    <FolderGit2 className="h-3.5 w-3.5 text-emerald-400" />
                    <span>
                      {archMode === "DUAL" ? "Backend:" : "Selected:"}{" "}
                      <strong className="text-white">{targetRepo}</strong>
                    </span>
                    <span className="text-zinc-500">({branch})</span>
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
                    <Layers className="h-3.5 w-3.5 text-blue-400" />
                    {targetFrontendRepo ? (
                      <>
                        <span>
                          Frontend:{" "}
                          <strong className="text-white">{targetFrontendRepo}</strong>
                        </span>
                        <span className="text-zinc-500">({frontendBranch})</span>
                      </>
                    ) : (
                      <span className="text-zinc-500">
                        Select a frontend repository to continue
                      </span>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={!canContinueStep1}
                onClick={() => setStep(2)}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-zinc-100 px-4 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-all"
              >
                <span>Continue</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Step 2: Branch & Monorepo Configuration */}
        {step === 2 && (
          <div className="mt-5 space-y-4 rounded-lg border border-zinc-800 bg-[#121215] p-5">
            <h2 className="border-b border-zinc-800 pb-3 text-sm font-semibold text-zinc-100">
              Project Metadata & Monorepo Scope
            </h2>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  Project Name
                </label>
                <input
                  type="text"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="my-service"
                  className="h-9 w-full rounded-md border border-zinc-800 bg-[#09090b] px-3 text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                  <GitBranch className="h-3.5 w-3.5 text-zinc-400" />
                  <span>
                    {archMode === "DUAL" ? "Backend Branch" : "Production Branch"}
                  </span>
                </label>
                <input
                  type="text"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  placeholder="main"
                  className="h-9 w-full rounded-md border border-zinc-800 bg-[#09090b] px-3 font-mono text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                />
              </div>

              {archMode === "DUAL" && (
                <div>
                  <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                    <GitBranch className="h-3.5 w-3.5 text-zinc-400" />
                    <span>Frontend Branch</span>
                  </label>
                  <input
                    type="text"
                    value={frontendBranch}
                    onChange={(e) => setFrontendBranch(e.target.value)}
                    placeholder="main"
                    className="h-9 w-full rounded-md border border-zinc-800 bg-[#09090b] px-3 font-mono text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                  />
                </div>
              )}
            </div>

            {archMode === "MONO" && (
              <div className="space-y-3">
                <div>
                  <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                    <FolderTree className="h-3.5 w-3.5 text-zinc-400" />
                    <span>Root Directory (Monorepo Subfolder)</span>
                  </label>
                  <input
                    type="text"
                    value={rootDir}
                    onChange={(e) => setRootDir(e.target.value)}
                    placeholder="./ or apps/backend"
                    className="h-9 w-full rounded-md border border-zinc-800 bg-[#09090b] px-3 font-mono text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      Backend Subfolder (Optional)
                    </label>
                    <input
                      type="text"
                      value={backendDir}
                      onChange={(e) => setBackendDir(e.target.value)}
                      placeholder="apps/backend (auto-detected)"
                      className="h-9 w-full rounded-md border border-zinc-800 bg-[#09090b] px-3 font-mono text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      Frontend Subfolder (Optional)
                    </label>
                    <input
                      type="text"
                      value={frontendDir}
                      onChange={(e) => setFrontendDir(e.target.value)}
                      placeholder="apps/web (auto-detected)"
                      className="h-9 w-full rounded-md border border-zinc-800 bg-[#09090b] px-3 font-mono text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Description
              </label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Production microservice..."
                className="h-9 w-full rounded-md border border-zinc-800 bg-[#09090b] px-3 text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
              />
            </div>

            <div className="flex justify-between pt-2">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-3 text-xs text-zinc-300 hover:text-white transition-colors cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back</span>
              </button>
              <button
                type="button"
                onClick={() => setStep(3)}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-zinc-100 px-4 text-xs font-semibold text-zinc-950 hover:bg-white transition-colors cursor-pointer"
              >
                <span>Continue</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Step 3: Framework & Runtime Policy */}
        {step === 3 && (
          <div className="mt-5 space-y-4 rounded-lg border border-zinc-800 bg-[#121215] p-5">
            <h2 className="border-b border-zinc-800 pb-3 text-sm font-semibold text-zinc-100">
              Framework Detection & Governance Gate
            </h2>

            <div>
              <label className="mb-2 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                <Cpu className="h-3.5 w-3.5 text-zinc-400" />
                <span>Build & Runtime Preset</span>
              </label>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {[
                  { id: "AUTO", label: "Auto-Detect (AST)" },
                  { id: "FASTAPI", label: "Python / FastAPI" },
                  { id: "NEXTJS", label: "Node / Next.js" },
                  { id: "DOCKER", label: "Dockerfile" },
                ].map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setFrameworkPreset(preset.id)}
                    className={`rounded-md border p-3 text-left text-xs font-medium transition-colors cursor-pointer ${
                      frameworkPreset === preset.id
                        ? "border-zinc-500 bg-zinc-800 text-zinc-100"
                        : "border-zinc-800 bg-[#09090b] text-zinc-400 hover:border-zinc-700"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-md border border-zinc-800 bg-[#09090b] p-3.5">
              <label className="flex cursor-pointer items-center justify-between gap-3">
                <span className="flex items-center gap-2.5 text-xs">
                  <ShieldCheck className="h-4 w-4 text-indigo-400 shrink-0" />
                  <span>
                    <strong className="block font-semibold text-zinc-200">
                      Require Pre-Deployment Manual Sign-Off Gate
                    </strong>
                    <span className="text-zinc-400">
                      Halt pipeline in AWAITING_APPROVAL so operators can inspect SHA-256 digest and AI diffs before container launch.
                    </span>
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={requireManualGate}
                  onChange={(e) => setRequireManualGate(e.target.checked)}
                  className="h-4 w-4 accent-zinc-100"
                />
              </label>
            </div>

            <div className="flex justify-between pt-2">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-3 text-xs text-zinc-300 hover:text-white transition-colors cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back</span>
              </button>
              <button
                type="button"
                onClick={() => setStep(4)}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-zinc-100 px-4 text-xs font-semibold text-zinc-950 hover:bg-white transition-colors cursor-pointer"
              >
                <span>Review Configuration</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Step 4: Review & Launch */}
        {step === 4 && (
          <div className="mt-5 space-y-4 rounded-lg border border-zinc-800 bg-[#121215] p-5">
            <h2 className="border-b border-zinc-800 pb-3 text-sm font-semibold text-zinc-100">
              Review & Initialize Pipeline
            </h2>

            <div className="divide-y divide-zinc-800/80 rounded-md border border-zinc-800 bg-[#09090b] text-xs">
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-zinc-400">Project Name</span>
                <span className="font-semibold text-zinc-100">
                  {projectName || "Untitled"}
                </span>
              </div>
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-zinc-400">Architecture Mode</span>
                <span className="font-mono text-zinc-200">
                  {archMode === "DUAL" ? "Multi / Dual Repository" : "Mono / Single Repository"}
                </span>
              </div>
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-zinc-400">
                  {archMode === "DUAL" ? "Backend Repository" : "Source Repository"}
                </span>
                <span className="font-mono text-zinc-200">
                  {targetRepo || "Not selected"}
                </span>
              </div>
              {archMode === "DUAL" && (
                <div className="flex justify-between px-4 py-2.5">
                  <span className="text-zinc-400">Frontend Repository</span>
                  <span className="font-mono text-zinc-200">
                    {targetFrontendRepo || "Not selected"} ({frontendBranch})
                  </span>
                </div>
              )}
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-zinc-400">Branch & Root Path</span>
                <span className="font-mono text-zinc-200">
                  {branch} ({archMode === "DUAL" ? "./" : backendDir || rootDir})
                  {archMode === "MONO" && frontendDir ? ` · UI: ${frontendDir}` : ""}
                </span>
              </div>
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-zinc-400">Runtime Preset</span>
                <span className="font-mono text-zinc-200">
                  {frameworkPreset}
                </span>
              </div>
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-zinc-400">Manual Sign-Off Gate</span>
                <span className="font-mono text-emerald-400">
                  {requireManualGate ? "Enabled" : "Auto-Deploy"}
                </span>
              </div>
            </div>

            <div className="flex justify-between pt-2">
              <button
                type="button"
                onClick={() => setStep(3)}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-3 text-xs text-zinc-300 hover:text-white transition-colors cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back</span>
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleCreate}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-zinc-100 px-4 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-50 transition-colors cursor-pointer"
              >
                <span>
                  {isSubmitting
                    ? "Initializing Pipeline..."
                    : "Initialize & Scan Repository"}
                </span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}

export default function NewProjectPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#09090b] flex items-center justify-center">
          <RefreshCw className="h-6 w-6 animate-spin text-zinc-500" />
        </div>
      }
    >
      <NewProjectContent />
    </Suspense>
  );
}
