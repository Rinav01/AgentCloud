"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  FolderGit2,
  ArrowRight,
  ArrowLeft,
  ChevronRight,
  CheckCircle2,
  GitBranch,
  FolderTree,
  Cpu,
  ShieldCheck,
  Sparkles,
  RefreshCw,
  AlertCircle,
  Layers,
  Server,
} from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import { GithubHandshakeWire } from "@/components/services/GithubHandshakeWire";
import RepoPickerCard from "@/components/projects/new/RepoPickerCard";
import WizardStepper from "@/components/projects/new/WizardStepper";
import WizardTopologySvg from "@/components/projects/new/WizardTopologySvg";
import { projectsApi } from "@/lib/api/projectsApi";
import BrandedLoader from "@/components/ui/BrandedLoader";
import HelpTip from "@/components/ui/HelpTip";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { servicesApi } from "@/lib/api/servicesApi";
import { parseGitHubRepoInput } from "@/lib/githubUrl";
import { DEMO_REPOS, DemoRepoItem } from "@/lib/services/serviceSimStore";
import { RepositoryOption } from "@/lib/api/types";
import { StepTransition } from "@/lib/motion-engine";

function NewProjectContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [stepDirection, setStepDirection] = useState<1 | -1>(1);

  const goToStep = (next: 1 | 2 | 3 | 4) => {
    if (next === step) return;
    setStepDirection(next > step ? 1 : -1);
    setStep(next);
  };

  // GitHub Connection State
  const [isConnectedGithub, setIsConnectedGithub] = useState(false);
  const [githubLogin, setGithubLogin] = useState<string | null>(null);
  const [installationId, setInstallationId] = useState<number | null>(null);
  const [isExchangingCode, setIsExchangingCode] = useState(false);
  const [connectSuccessNotice, setConnectSuccessNotice] = useState<
    string | null
  >(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.removeItem("agentcloud_selected_repo");
      localStorage.removeItem("agentcloud_wizard_draft");
    }
  }, []);

  const [repositories, setRepositories] = useState<RepositoryOption[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedRepo, setSelectedRepo] = useState<RepositoryOption | null>(
    null
  );

  // Repository Topology: "MONO" or "DUAL"
  const [archMode, setArchMode] = useState<"MONO" | "DUAL">("MONO");

  // Input Mode
  const [inputMode, setInputMode] = useState<"SELECT" | "MANUAL">("SELECT");
  const [manualRepoUrl, setManualRepoUrl] = useState("");

  // Dual-Repo Frontend Selection
  const [frontendInputMode, setFrontendInputMode] = useState<
    "SELECT" | "MANUAL"
  >("SELECT");
  const [selectedFrontendRepo, setSelectedFrontendRepo] =
    useState<RepositoryOption | null>(null);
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
  };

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

      const dbList = await projectsApi.listRepositories();
      if (dbList && dbList.length > 0) {
        setIsConnectedGithub(true);
        applyRepoList(dbList);
        return;
      }

      setRepositories([]);
      setSelectedRepo(null);
    } catch {
      setRepositories([]);
    } finally {
      setLoadingRepos(false);
    }
  };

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
    await loadRepositories(false);
  };

  useEffect(() => {
    const loginCode = searchParams.get("login_code");
    const reason = searchParams.get("reason");

    const initTimer = setTimeout(() => {
      if (reason) {
        if (reason === "github_already_linked") {
          setError(
            "This GitHub account is currently linked to another AgentCloud user. If you own this GitHub account, you can transfer the link to your current account."
          );
        } else {
          setError(`GitHub connection failed: ${reason.replace(/_/g, " ")}`);
        }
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
            const authToken = res?.access_token || res?.session_token;
            if (authToken) {
              const secureFlag =
                typeof window !== "undefined" &&
                window.location.protocol === "https:"
                  ? "; Secure"
                  : "";
              localStorage.setItem("agentcloud_session_token", authToken);
              document.cookie = `agentcloud_session_token=${encodeURIComponent(authToken)}; path=/; max-age=86400; SameSite=Lax${secureFlag}`;
              setIsConnectedGithub(true);
              setGithubLogin(res.github_login || null);
              setInstallationId(res.installation_id || null);
              setError("");
              setConnectSuccessNotice(
                "GitHub App connected! Pick a repository below to continue."
              );
              if (typeof window !== "undefined") {
                window.history.replaceState({}, "", window.location.pathname);
              }
              loadRepositories(true);
            }
          })
          .catch(async () => {
            try {
              const whoami = await servicesApi.getGithubWhoami();
              if (whoami && whoami.installation_id) {
                setIsConnectedGithub(true);
                setGithubLogin(whoami.github_login || null);
                setInstallationId(whoami.installation_id);
                setError("");
                setConnectSuccessNotice(
                  "GitHub App connected! Your repositories are ready."
                );
                await loadRepositories(true);
                return;
              }
            } catch {
              // Ignore
            }
            const existingToken =
              typeof window !== "undefined"
                ? localStorage.getItem("agentcloud_session_token")
                : null;
            if (!existingToken) {
              setConnectSuccessNotice(null);
              setError(
                "Failed to verify GitHub authorization session. Please try connecting again."
              );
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

  const handleUseDemoRepos = () => {
    applyRepoList(DEMO_REPOS);
    setIsConnectedGithub(true);
    setGithubLogin("demo-user");
    setConnectSuccessNotice("Loaded demo repositories — select one below.");
  };

  const handleConnectGithub = () => {
    window.location.href = servicesApi.getGithubInstallUrl(false);
  };

  const handleTransferGithub = () => {
    window.location.href = servicesApi.getGithubInstallUrl(true);
  };

  const handleDisconnect = async () => {
    try {
      await servicesApi.disconnectGithub();
    } catch {
      // Even if already unlinked server-side, reset local GitHub UI state
    }
    setIsConnectedGithub(false);
    setGithubLogin(null);
    setInstallationId(null);
    setRepositories([]);
    setSelectedRepo(null);
    setSelectedFrontendRepo(null);
    setConnectSuccessNotice("GitHub disconnected from this account.");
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

  const handleCreate = async () => {
    setError("");
    if (!targetRepo) {
      setError("Please select or enter a valid GitHub repository.");
      return;
    }
    if (archMode === "DUAL" && !targetFrontendRepo) {
      setError(
        "Please select or enter a Frontend repository for Multi-Repo mode."
      );
      return;
    }
    if (!projectName.trim()) {
      setError("Please enter a project name.");
      return;
    }

    const parsedPrimary =
      inputMode === "MANUAL" ? parseGitHubRepoInput(manualRepoUrl) : null;
    if (inputMode === "MANUAL" && !parsedPrimary) {
      setError(
        "Please enter a valid GitHub repository URL (e.g. https://github.com/owner/repo or owner/repo)."
      );
      return;
    }
    const parsedFrontend =
      archMode === "DUAL" && frontendInputMode === "MANUAL"
        ? parseGitHubRepoInput(manualFrontendUrl)
        : null;
    if (archMode === "DUAL" && frontendInputMode === "MANUAL" && !parsedFrontend) {
      setError(
        "Please enter a valid Frontend GitHub repository URL (e.g. https://github.com/owner/frontend)."
      );
      return;
    }

    const primaryFullName =
      inputMode === "SELECT"
        ? selectedRepo?.full_name || ""
        : parsedPrimary!.fullName;
    const primaryCloneUrl =
      inputMode === "MANUAL" && parsedPrimary
        ? parsedPrimary.cloneUrl
        : undefined;
    const effectiveBranch =
      inputMode === "MANUAL"
        ? parsedPrimary?.branch || (branch && branch !== "main" ? branch : undefined)
        : branch || undefined;

    setIsSubmitting(true);
    try {
      const effectiveBackendDir =
        backendDir.trim() ||
        (rootDir.trim() && rootDir.trim() !== "./"
          ? rootDir.trim()
          : undefined);
      const record = await deploymentsApi.orchestrate({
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
        ...(archMode === "MONO" && effectiveBackendDir
          ? { backend_dir: effectiveBackendDir }
          : {}),
        ...(archMode === "MONO" && frontendDir.trim()
          ? { frontend_dir: frontendDir.trim() }
          : {}),
      });
      router.push(`/projects/${record.deployment_id}`);
      return;
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to initialize deployment."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-[1280px] px-4 py-6 pb-24 sm:px-6 sm:py-8">
        {/* Breadcrumb & Header */}
        <div className="flex items-center gap-1.5 font-mono text-xs text-zinc-400">
          <Link
            href="/projects"
            className="transition-colors hover:text-zinc-100"
          >
            Projects
          </Link>
          <ChevronRight className="h-3.5 w-3.5 text-zinc-600" />
          <span className="text-zinc-200">Deploy New Repository</span>
        </div>

        <div className="mt-2">
          <h1 className="font-heading text-xl font-bold tracking-tight text-zinc-50 sm:text-2xl">
            Deploy a Git Repository
          </h1>
          <p className="mt-1 max-w-2xl text-xs text-zinc-400 sm:text-sm">
            Pick your repository and let AgentCloud scan your stack, build in an isolated 512 MB sandbox, auto-repair startup faults, and verify HTTP 2xx health before going live.
          </p>
        </div>

        {/* Notices & Alerts */}
        {connectSuccessNotice && (
          <div className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3 text-xs text-emerald-300">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>{connectSuccessNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setConnectSuccessNotice(null)}
              className="font-mono text-xs text-emerald-400 hover:text-emerald-200 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {error && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-950/20 p-3 text-xs text-rose-300">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
            {searchParams.get("reason") === "github_already_linked" && (
              <button
                type="button"
                onClick={handleTransferGithub}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 font-mono text-[11px] font-semibold text-rose-100 transition-colors hover:bg-rose-500/30 cursor-pointer"
              >
                <span>Transfer GitHub to This Account</span>
              </button>
            )}
          </div>
        )}

        {isExchangingCode && (
          <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-indigo-500/30 bg-indigo-950/20 p-3 text-xs text-indigo-300">
            <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-indigo-400" />
            <span>
              Verifying GitHub App credentials and establishing scoped session...
            </span>
          </div>
        )}

        {/* Student-Friendly How Deployment Works Strip */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800/90 bg-[#121215]/80 px-4 py-2.5 text-[11px] text-zinc-400">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              <strong className="text-zinc-200">1. Scan:</strong> Auto-detects language &amp; start command
            </span>
            <span>
              <strong className="text-zinc-200">2. Sandbox:</strong> Safe 512 MB test build
            </span>
            <span>
              <strong className="text-zinc-200">3. Gate:</strong> You approve before launch
            </span>
            <span>
              <strong className="text-zinc-200">4. Live:</strong> Instant HTTPS URL
            </span>
          </div>
          <HelpTip
            title="Deploying a student or hackathon repo?"
            body="You can paste any public GitHub URL or pick a 1-click demo repository. If your project doesn't use a database, simply click 'Skip Database' after the scan step."
            docsHref="/docs#deploy-repo"
            docsLabel="Quickstart guide"
            align="right"
          />
        </div>

        {/* Responsive 4-Step Progress Bar */}
        <WizardStepper
          step={step}
          canContinueStep1={canContinueStep1}
          onSelectStep={goToStep}
        />

        {/* Responsive 12-Column Split: Active Step Form (8) + Live SVG Topology Blueprint (4) */}
        <div className="mt-5 grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          <StepTransition
            stepKey={step}
            direction={stepDirection}
            className="space-y-5 lg:col-span-8"
          >
            {/* Step 1: Repository Selection */}
            {step === 1 && (
              <div className="space-y-5">
                <GithubHandshakeWire
                  compact
                  connected={isConnectedGithub}
                  githubLogin={githubLogin}
                  installationId={installationId}
                  onConnect={handleConnectGithub}
                  onDisconnect={handleDisconnect}
                />

                {/* Architecture Topology Selector */}
                <div className="rounded-2xl border border-zinc-800 bg-[#121215] p-4 sm:p-5">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-zinc-100">
                        Repository Layout
                      </h2>
                      <p className="text-xs text-zinc-400">
                        Deploy a single repository (or monorepo) or pair separate backend and frontend repos.
                      </p>
                    </div>
                    <span className="rounded-md border border-zinc-800 bg-zinc-950 px-2 py-0.5 font-mono text-[10px] text-zinc-400">
                      {archMode === "MONO"
                        ? "Single / Monorepo"
                        : "Dual-Repo Bridge"}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setArchMode("MONO")}
                      className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                        archMode === "MONO"
                          ? "border-emerald-500/60 bg-emerald-500/[0.07] text-zinc-100"
                          : "border-zinc-800 bg-[#09090b] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                      }`}
                    >
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-200">
                        <Layers className="h-4 w-4 text-emerald-400" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                          <span>Single or Monorepo</span>
                          {archMode === "MONO" && (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                          )}
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                          One repository containing your service or backend + frontend folders.
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setArchMode("DUAL")}
                      className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                        archMode === "DUAL"
                          ? "border-emerald-500/60 bg-emerald-500/[0.07] text-zinc-100"
                          : "border-zinc-800 bg-[#09090b] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                      }`}
                    >
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-200">
                        <Server className="h-4 w-4 text-blue-400" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                          <span>Dual Repositories</span>
                          {archMode === "DUAL" && (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                          )}
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                          Pair separate Backend API + Frontend UI repos over one private network.
                        </p>
                      </div>
                    </button>
                  </div>
                </div>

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
                    const parsed = parseGitHubRepoInput(value);
                    if (parsed) {
                      setProjectName(parsed.repoName);
                      if (parsed.branch) {
                        setBranch(parsed.branch);
                      }
                    } else {
                      const parts = value.split("/").filter(Boolean);
                      if (parts.length > 0) {
                        setProjectName(
                          parts[parts.length - 1].replace(".git", "")
                        );
                      }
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
                    subtitle="Separate frontend web application paired with your backend."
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

                {/* Sticky-Friendly Step 1 Footer Bar */}
                <div className="sticky bottom-3 z-20 flex flex-col gap-3 rounded-2xl border border-zinc-700/90 bg-[#121215]/95 px-4 py-3.5 shadow-2xl backdrop-blur-md sm:static sm:flex-row sm:items-center sm:justify-between sm:px-5">
                  <div className="space-y-1 font-mono text-xs text-zinc-400 min-w-0">
                    {targetRepo ? (
                      <div className="flex flex-wrap items-center gap-2 text-zinc-200">
                        <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        <span className="truncate">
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
                        <Layers className="h-3.5 w-3.5 shrink-0 text-blue-400" />
                        {targetFrontendRepo ? (
                          <>
                            <span className="truncate">
                              Frontend:{" "}
                              <strong className="text-white">
                                {targetFrontendRepo}
                              </strong>
                            </span>
                            <span className="text-zinc-500">
                              ({frontendBranch})
                            </span>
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
                    onClick={() => goToStep(2)}
                    className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-zinc-100 px-5 text-xs font-semibold text-zinc-950 transition-[color,background-color,transform] duration-150 hover:bg-white active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto cursor-pointer"
                  >
                    <span>Continue</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Step 2: Branch & Monorepo Scope */}
            {step === 2 && (
              <div className="space-y-4 rounded-2xl border border-zinc-800 bg-[#121215] p-4 sm:p-6">
                <div className="border-b border-zinc-800 pb-3">
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Project Identity &amp; Branch Scope
                  </h2>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    Defaults are prefilled from your repository—leave subfolder paths blank to let the scanner auto-detect them.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                      Project Name
                    </label>
                    <input
                      type="text"
                      value={projectName}
                      onChange={(e) => setProjectName(e.target.value)}
                      placeholder="my-service"
                      className="h-10 w-full rounded-lg border border-zinc-800 bg-[#09090b] px-3 text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                      <GitBranch className="h-3.5 w-3.5 text-zinc-400" />
                      <span>
                        {archMode === "DUAL"
                          ? "Backend Branch"
                          : "Production Branch"}
                      </span>
                    </label>
                    <input
                      type="text"
                      value={branch}
                      onChange={(e) => setBranch(e.target.value)}
                      placeholder="main"
                      className="h-10 w-full rounded-lg border border-zinc-800 bg-[#09090b] px-3 font-mono text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                    />
                  </div>

                  {archMode === "DUAL" && (
                    <div>
                      <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                        <GitBranch className="h-3.5 w-3.5 text-zinc-400" />
                        <span>Frontend Branch</span>
                      </label>
                      <input
                        type="text"
                        value={frontendBranch}
                        onChange={(e) => setFrontendBranch(e.target.value)}
                        placeholder="main"
                        className="h-10 w-full rounded-lg border border-zinc-800 bg-[#09090b] px-3 font-mono text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                      />
                    </div>
                  )}
                </div>

                {archMode === "MONO" && (
                  <div className="space-y-3 pt-1">
                    <div>
                      <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                        <FolderTree className="h-3.5 w-3.5 text-zinc-400" />
                        <span>Root Directory</span>
                      </label>
                      <input
                        type="text"
                        value={rootDir}
                        onChange={(e) => setRootDir(e.target.value)}
                        placeholder="./ or apps/backend"
                        className="h-10 w-full rounded-lg border border-zinc-800 bg-[#09090b] px-3 font-mono text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                          Backend Subfolder (Optional)
                        </label>
                        <input
                          type="text"
                          value={backendDir}
                          onChange={(e) => setBackendDir(e.target.value)}
                          placeholder="Auto-detected"
                          className="h-10 w-full rounded-lg border border-zinc-800 bg-[#09090b] px-3 font-mono text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                          Frontend Subfolder (Optional)
                        </label>
                        <input
                          type="text"
                          value={frontendDir}
                          onChange={(e) => setFrontendDir(e.target.value)}
                          placeholder="Auto-detected"
                          className="h-10 w-full rounded-lg border border-zinc-800 bg-[#09090b] px-3 font-mono text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                    Short Description (Optional)
                  </label>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Production microservice..."
                    className="h-10 w-full rounded-lg border border-zinc-800 bg-[#09090b] px-3 text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                  />
                </div>

                {/* Plain-language What Happens Next Summary */}
                <div className="rounded-xl border border-indigo-500/25 bg-indigo-950/15 p-3.5 text-xs text-zinc-300">
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
                    What happens when you click Initialize
                  </p>
                  <ul className="mt-2 grid grid-cols-1 gap-1.5 text-[11px] text-zinc-300 sm:grid-cols-2">
                    <li>1. Clones your repo &amp; detects framework automatically</li>
                    <li>2. Builds and verifies HTTP health in an isolated sandbox</li>
                    <li>3. Lets you add env secrets or skip DB if not needed</li>
                    <li>4. Waits for your final approval before going live</li>
                  </ul>
                </div>

                <div className="flex flex-col-reverse gap-2.5 border-t border-zinc-800 pt-4 sm:flex-row sm:items-center sm:justify-between">
                  <button
                    type="button"
                    onClick={() => goToStep(1)}
                    className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3.5 text-xs text-zinc-300 transition-colors hover:text-white cursor-pointer"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Back</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => goToStep(3)}
                    className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-zinc-100 px-5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white cursor-pointer"
                  >
                    <span>Continue</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Step 3: Stack Detection & Safety Gate */}
            {step === 3 && (
              <div className="space-y-4 rounded-2xl border border-zinc-800 bg-[#121215] p-4 sm:p-6">
                <div className="border-b border-zinc-800 pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-zinc-100">
                      Stack Detection &amp; Launch Safety
                    </h2>
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10px] text-emerald-300">
                      <Sparkles className="h-3 w-3" />
                      <span>Smart Defaults Ready</span>
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    AgentCloud inspects your codebase AST automatically—keep Auto-Detect unless you want to pin a specific preset.
                  </p>
                </div>

                <div>
                  <label className="mb-2 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                    <Cpu className="h-3.5 w-3.5 text-zinc-400" />
                    <span>Build &amp; Runtime Preset</span>
                  </label>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {[
                      {
                        id: "AUTO",
                        label: "Auto-Detect (AST)",
                        sub: "Recommended · Detects language, port & Dockerfile",
                      },
                      {
                        id: "FASTAPI",
                        label: "Python / FastAPI",
                        sub: "Uvicorn / Gunicorn ASGI service",
                      },
                      {
                        id: "NEXTJS",
                        label: "Node / Next.js",
                        sub: "Full-stack Node.js or React runtime",
                      },
                      {
                        id: "DOCKER",
                        label: "Custom Dockerfile",
                        sub: "Build directly from repo Dockerfile",
                      },
                    ].map((preset) => {
                      const selected = frameworkPreset === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => setFrameworkPreset(preset.id)}
                          className={`rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                            selected
                              ? "border-blue-500/50 bg-blue-500/[0.08] text-zinc-50"
                              : "border-zinc-800 bg-[#09090b] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                          }`}
                        >
                          <div className="flex items-center justify-between text-xs font-semibold">
                            <span>{preset.label}</span>
                            {selected && (
                              <CheckCircle2 className="h-3.5 w-3.5 text-blue-400" />
                            )}
                          </div>
                          <div className="mt-1 text-[11px] text-zinc-400">
                            {preset.sub}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-xl border border-zinc-800 bg-[#09090b] p-4">
                  <label className="flex cursor-pointer items-start justify-between gap-3">
                    <span className="flex items-start gap-2.5 text-xs">
                      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" />
                      <span>
                        <strong className="block font-semibold text-zinc-200">
                          Require Manual Sign-Off Before Live Cutover
                        </strong>
                        <span className="mt-0.5 block leading-relaxed text-zinc-400">
                          When enabled, AgentCloud pauses after sandbox verification so you can review any AI diffs and approve the SHA-256 digest before going live.
                        </span>
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={requireManualGate}
                      onChange={(e) => setRequireManualGate(e.target.checked)}
                      className="mt-1 h-4 w-4 shrink-0 accent-emerald-400"
                    />
                  </label>
                </div>

                {/* Plain-language What Happens Next Summary */}
                <div className="rounded-xl border border-indigo-500/25 bg-indigo-950/15 p-3.5 text-xs text-zinc-300">
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
                    What happens when you click Initialize
                  </p>
                  <ul className="mt-2 grid grid-cols-1 gap-1.5 text-[11px] text-zinc-300 sm:grid-cols-2">
                    <li>1. Clones your repo &amp; detects framework automatically</li>
                    <li>2. Builds and verifies HTTP health in an isolated sandbox</li>
                    <li>3. Lets you add env secrets or skip DB if not needed</li>
                    <li>4. Waits for your final approval before going live</li>
                  </ul>
                </div>

                <div className="flex flex-col-reverse gap-2.5 border-t border-zinc-800 pt-4 sm:flex-row sm:items-center sm:justify-between">
                  <button
                    type="button"
                    onClick={() => goToStep(2)}
                    className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3.5 text-xs text-zinc-300 transition-colors hover:text-white cursor-pointer"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Back</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => goToStep(4)}
                    className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-zinc-100 px-5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white cursor-pointer"
                  >
                    <span>Review Configuration</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Step 4: Review & Launch */}
            {step === 4 && (
              <div className="space-y-4 rounded-2xl border border-zinc-800 bg-[#121215] p-4 sm:p-6">
                <div className="border-b border-zinc-800 pb-3">
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Ready to Launch Deployment
                  </h2>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    Confirm your settings below. Clicking launch starts static readiness scanning and isolated sandbox verification immediately.
                  </p>
                </div>

                <div className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800 bg-[#09090b] text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <span className="text-zinc-400">Project Name</span>
                    <div className="flex items-center gap-3">
                      <span className="font-semibold text-zinc-100">
                        {projectName || "Untitled"}
                      </span>
                      <button
                        type="button"
                        onClick={() => goToStep(2)}
                        className="font-mono text-[11px] text-zinc-400 underline hover:text-white cursor-pointer"
                      >
                        Edit
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <span className="text-zinc-400">Repository Layout</span>
                    <span className="font-mono text-zinc-200">
                      {archMode === "DUAL"
                        ? "Dual Repositories (Backend + Frontend)"
                        : "Single / Monorepo"}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <span className="text-zinc-400">
                      {archMode === "DUAL"
                        ? "Backend Repository"
                        : "Source Repository"}
                    </span>
                    <div className="flex items-center gap-3">
                      <span className="break-all font-mono text-zinc-100">
                        {targetRepo || "Not selected"}
                      </span>
                      <button
                        type="button"
                        onClick={() => goToStep(1)}
                        className="font-mono text-[11px] text-zinc-400 underline hover:text-white cursor-pointer"
                      >
                        Change
                      </button>
                    </div>
                  </div>
                  {archMode === "DUAL" && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                      <span className="text-zinc-400">Frontend Repository</span>
                      <span className="break-all font-mono text-zinc-200">
                        {targetFrontendRepo || "Not selected"} ({frontendBranch})
                      </span>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <span className="text-zinc-400">Branch &amp; Path</span>
                    <span className="font-mono text-zinc-200">
                      {branch} (
                      {archMode === "DUAL" ? "./" : backendDir || rootDir})
                      {archMode === "MONO" && frontendDir
                        ? ` · UI: ${frontendDir}`
                        : ""}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <span className="text-zinc-400">Runtime Preset</span>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-zinc-200">
                        {frameworkPreset}
                      </span>
                      <button
                        type="button"
                        onClick={() => goToStep(3)}
                        className="font-mono text-[11px] text-zinc-400 underline hover:text-white cursor-pointer"
                      >
                        Edit
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <span className="text-zinc-400">Launch Policy</span>
                    <span className="font-mono text-emerald-400">
                      {requireManualGate
                        ? "Manual Sign-Off Gate"
                        : "Auto-Deploy After Health Check"}
                    </span>
                  </div>
                </div>

                {/* Plain-language What Happens Next Summary */}
                <div className="rounded-xl border border-indigo-500/25 bg-indigo-950/15 p-3.5 text-xs text-zinc-300">
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
                    What happens when you click Initialize
                  </p>
                  <ul className="mt-2 grid grid-cols-1 gap-1.5 text-[11px] text-zinc-300 sm:grid-cols-2">
                    <li>1. Clones your repo &amp; detects framework automatically</li>
                    <li>2. Builds and verifies HTTP health in an isolated sandbox</li>
                    <li>3. Lets you add env secrets or skip DB if not needed</li>
                    <li>4. Waits for your final approval before going live</li>
                  </ul>
                </div>

                <div className="flex flex-col-reverse gap-2.5 border-t border-zinc-800 pt-4 sm:flex-row sm:items-center sm:justify-between">
                  <button
                    type="button"
                    onClick={() => goToStep(3)}
                    className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3.5 text-xs text-zinc-300 transition-colors hover:text-white cursor-pointer"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Back</span>
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={handleCreate}
                    className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-indigo-500 px-5 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition-[color,background-color,transform] duration-150 hover:bg-indigo-400 active:scale-[0.97] disabled:opacity-50 cursor-pointer"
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
          </StepTransition>

          {/* Sticky Right-Column Live SVG Architecture Blueprint */}
          <div className="lg:sticky lg:top-16 lg:col-span-4">
            <WizardTopologySvg
              step={step}
              archMode={archMode}
              targetRepo={targetRepo}
              targetFrontendRepo={targetFrontendRepo}
              branch={branch}
              frontendBranch={frontendBranch}
              frameworkPreset={frameworkPreset}
              requireManualGate={requireManualGate}
              onJumpStep={goToStep}
              canAdvanceFromStep1={canContinueStep1}
            />
          </div>
        </div>
      </div>
    </AppShell>
  );
}

export default function NewProjectPage() {
  return (
    <Suspense
      fallback={
        <BrandedLoader
          message="Preparing deployment wizard"
          hint="Checking your GitHub connection and available repositories"
        />
      }
    >
      <NewProjectContent />
    </Suspense>
  );
}
