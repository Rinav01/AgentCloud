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
  ShieldCheck,
  RefreshCw,
  AlertCircle,
  Layers,
  Server,
} from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import { GithubHandshakeWire } from "@/components/services/GithubHandshakeWire";
import RepoPickerCard from "@/components/projects/new/RepoPickerCard";
import { ArchitectureSelectorCard } from "@/components/projects/new/QuickStartPanels";
import WizardStepper from "@/components/projects/new/WizardStepper";
import WizardTopologySvg from "@/components/projects/new/WizardTopologySvg";
import { projectsApi } from "@/lib/api/projectsApi";
import BrandedLoader from "@/components/ui/BrandedLoader";
import HelpTip from "@/components/ui/HelpTip";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { servicesApi } from "@/lib/api/servicesApi";
import { parseGitHubRepoInput } from "@/lib/githubUrl";
import {
  validateBranch,
  validateManualRepo,
  validateRepoFolder,
} from "@/lib/projects/wizardValidation";
import { DEMO_REPOS, DemoRepoItem } from "@/lib/services/serviceSimStore";
import { RepositoryOption } from "@/lib/api/types";
import { StepTransition } from "@/lib/motion-engine";
import { githubConnectionErrorMessage } from "@/lib/github/connectionErrors";
import { isMissingResource } from "@/lib/errors/isMissingResource";
import { toFriendlyError } from "@/lib/errors/friendlyError";
import { clearWizardDraft, loadWizardDraft, saveWizardDraft } from "@/lib/projects/wizardDraft";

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

  // Set once the saved draft (if any) has been applied, so saving doesn't
  // overwrite it with the defaults first.
  const draftRestoredRef = useRef(false);

  const [repositories, setRepositories] = useState<RepositoryOption[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(true);
  // Shown when the repository list couldn't be loaded, so it isn't mistaken for "no repositories".
  const [repoLoadError, setRepoLoadError] = useState<string | null>(null);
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
  // Set when the user tries to continue from step 2, so empty required fields
  // show their error (invalid text shows its error as soon as it's typed).
  const [step2Attempted, setStep2Attempted] = useState(false);

  // Step 3: Launch safety. (The project name comes from the repository, and the
  // stack is always auto-detected: the backend has no name or preset to set.)
  const [requireManualGate, setRequireManualGate] = useState(true);

  // Step 4: Submission
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  // Errors from starting the deployment, shown next to the launch button.
  const [submitError, setSubmitError] = useState("");

  // Restore the wizard after a refresh or the GitHub connect redirect.
  useEffect(() => {
    if (typeof window !== "undefined") localStorage.removeItem("agentcloud_selected_repo");
    const t = setTimeout(() => {
      const draft = loadWizardDraft();
      if (draft) {
        setArchMode(draft.archMode);
        setInputMode(draft.inputMode);
        setManualRepoUrl(draft.manualRepoUrl);
        setSelectedRepo(draft.selectedRepo);
        setFrontendInputMode(draft.frontendInputMode);
        setManualFrontendUrl(draft.manualFrontendUrl);
        setSelectedFrontendRepo(draft.selectedFrontendRepo);
        setBranch(draft.branch);
        setFrontendBranch(draft.frontendBranch);
        setRootDir(draft.rootDir);
        setBackendDir(draft.backendDir);
        setFrontendDir(draft.frontendDir);
        setRequireManualGate(draft.requireManualGate);
        setStep(draft.step);
      }
      draftRestoredRef.current = true;
    }, 0);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!draftRestoredRef.current) return;
    saveWizardDraft({
      step, archMode, inputMode, manualRepoUrl, selectedRepo, frontendInputMode, manualFrontendUrl,
      selectedFrontendRepo, branch, frontendBranch, rootDir, backendDir, frontendDir, requireManualGate,
    });
  }, [
    step, archMode, inputMode, manualRepoUrl, selectedRepo, frontendInputMode, manualFrontendUrl,
    selectedFrontendRepo, branch, frontendBranch, rootDir, backendDir, frontendDir, requireManualGate,
  ]);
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
    setRepoLoadError(null);
    try {
      if (isLiveConnected) {
        const liveList = await servicesApi.listGithubRepositories();
        if (liveList && liveList.length > 0) {
          applyRepoList(liveList);
          return;
        }
      }

      // Repositories saved earlier don't mean GitHub is connected now: only
      // whoami.installation_id (or a fresh login) sets the "Connected" badge.
      let dbList: RepositoryOption[] = [];
      try {
        dbList = await projectsApi.listRepositories();
      } catch (err) {
        // 404 just means none saved; anything else is a real failure.
        if (!isMissingResource(err)) throw err;
      }
      if (dbList.length > 0) {
        applyRepoList(dbList);
        return;
      }

      setRepositories([]);
      setSelectedRepo(null);
    } catch (err) {
      setRepositories([]);
      setRepoLoadError(toFriendlyError(err).message);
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
      const reasonMessage = githubConnectionErrorMessage(reason);
      if (reasonMessage) setError(reasonMessage);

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
            if (res?.session_token || res?.installation_id || res?.github_login) {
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
            setConnectSuccessNotice(null);
            setError(
              "Failed to verify GitHub authorization session. Please try connecting again."
            );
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
    } catch (err) {
      // Already unlinked on the server is fine. Any other failure means GitHub is
      // still connected, so say so instead of showing "disconnected".
      if (!isMissingResource(err)) {
        setConnectSuccessNotice(null);
        setError(`Couldn't disconnect GitHub. ${toFriendlyError(err).message}`);
        return;
      }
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
  // Step 1: a repository is chosen, and anything typed by hand is a usable repo.
  const manualRepoError =
    inputMode === "MANUAL" ? validateManualRepo(manualRepoUrl) : null;
  const manualFrontendError =
    archMode === "DUAL" && frontendInputMode === "MANUAL"
      ? validateManualRepo(manualFrontendUrl)
      : null;
  const canContinueStep1 = Boolean(
    targetRepo &&
      !manualRepoError &&
      (archMode === "MONO" || (targetFrontendRepo && !manualFrontendError))
  );

  // Step 2: branches and folders.
  const step2Errors: Record<string, string | null> = {
    branch: validateBranch(branch),
    frontendBranch: archMode === "DUAL" ? validateBranch(frontendBranch) : null,
    rootDir: archMode === "MONO" ? validateRepoFolder(rootDir) : null,
    backendDir: archMode === "MONO" ? validateRepoFolder(backendDir) : null,
    frontendDir: archMode === "MONO" ? validateRepoFolder(frontendDir) : null,
  };
  const canContinueStep2 = Object.values(step2Errors).every((e) => !e);
  const step2Values: Record<string, string> = { branch, frontendBranch, rootDir, backendDir, frontendDir };
  const fieldError = (field: string) =>
    step2Errors[field] && (step2Attempted || step2Values[field].trim() !== "")
      ? step2Errors[field]
      : null;

  const handleContinueFromStep2 = () => {
    if (canContinueStep2) {
      goToStep(3);
      return;
    }
    setStep2Attempted(true);
    const firstInvalid = Object.keys(step2Errors).find((k) => step2Errors[k]);
    if (firstInvalid) document.getElementById(`wizard-${firstInvalid}`)?.focus();
  };

  // The project is named after its repository.
  const derivedProjectName = (() => {
    const parsed = inputMode === "MANUAL" ? parseGitHubRepoInput(manualRepoUrl) : null;
    if (parsed) return parsed.repoName;
    const full = targetRepo || "";
    return full.includes("/") ? full.split("/").pop() || full : full;
  })();

  const handleCreate = async () => {
    setSubmitError("");
    // The steps already validate; these guards catch anything that slipped through.
    if (!canContinueStep1) {
      setSubmitError("Choose a repository first (step 1).");
      return;
    }
    if (!canContinueStep2) {
      setSubmitError("Check the branch and folders (step 2).");
      return;
    }

    const parsedPrimary =
      inputMode === "MANUAL" ? parseGitHubRepoInput(manualRepoUrl) : null;
    if (inputMode === "MANUAL" && !parsedPrimary) {
      setSubmitError(
        "Please enter a valid GitHub repository URL (e.g. https://github.com/owner/repo or owner/repo)."
      );
      return;
    }
    const parsedFrontend =
      archMode === "DUAL" && frontendInputMode === "MANUAL"
        ? parseGitHubRepoInput(manualFrontendUrl)
        : null;
    if (archMode === "DUAL" && frontendInputMode === "MANUAL" && !parsedFrontend) {
      setSubmitError(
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
      // The deployment exists now, so the draft has done its job.
      clearWizardDraft();
      router.push(`/projects/${record.deployment_id}`);
      return;
    } catch (err: unknown) {
      setSubmitError(
        err instanceof Error ? err.message : "Couldn't start the deployment. Please try again."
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
            Pick a repository. AgentCloud checks your code, test-builds it safely, fixes common startup problems, and confirms your app responds before it goes live..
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
          <div role="alert" data-testid="wizard-error" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-950/20 p-3 text-xs text-rose-300">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
            {searchParams.get("reason") === "github_already_linked" && (
              <button
                type="button"
                onClick={handleTransferGithub}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 font-mono text-xs font-semibold text-rose-100 transition-colors hover:bg-rose-500/30 cursor-pointer"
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
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800/90 bg-surface/80 px-4 py-2.5 text-xs text-zinc-400">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              <strong className="text-zinc-200">1. Scan:</strong> Auto-detects language &amp; start command
            </span>
            <span>
              <strong className="text-zinc-200">2. Sandbox:</strong> Safe test build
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
          canContinueStep2={canContinueStep2}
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
                <ArchitectureSelectorCard
                  archMode={archMode}
                  onChangeMode={setArchMode}
                />

                {repoLoadError && (
                  <div
                    role="alert"
                    data-testid="repo-load-error"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
                  >
                    <span>
                      Couldn&apos;t load your repositories. {repoLoadError} You can still paste a repository URL.
                    </span>
                    <button
                      type="button"
                      onClick={() => void loadRepositories(isConnectedGithub)}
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
                    if (parsed?.branch) {
                      setBranch(parsed.branch);
                    }
                  }}
                  manualUrlError={manualRepoError}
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
                    manualUrlError={manualFrontendError}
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

            {/* Step 2: Branch & folders */}
            {step === 2 && (
              <div className="space-y-4 rounded-2xl border border-zinc-800 bg-surface p-4 sm:p-6">
                <div className="border-b border-zinc-800 pb-3">
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Branch &amp; Folders
                  </h2>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    Defaults come from your repository. Leave the folders blank to let the scanner find them.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="wizard-branch" className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                        <GitBranch className="h-3.5 w-3.5 text-zinc-400" aria-hidden />
                        <span>{archMode === "DUAL" ? "Backend Branch" : "Production Branch"}</span>
                      </label>
                      <input
                        id="wizard-branch"
                        type="text"
                        value={branch}
                        onChange={(e) => setBranch(e.target.value)}
                        placeholder="main"
                        aria-invalid={Boolean(fieldError("branch"))}
                        aria-describedby="wizard-branch-msg"
                        className={`h-10 w-full rounded-lg border bg-canvas px-3 font-mono text-xs text-zinc-100 focus:outline-none ${
                          fieldError("branch") ? "border-rose-500/60 focus:border-rose-400" : "border-zinc-800 focus:border-zinc-600"
                        }`}
                      />
                      <p id="wizard-branch-msg" className={`mt-1 text-xs ${fieldError("branch") ? "text-rose-300" : "text-zinc-400"}`}>
                        {fieldError("branch") || null}
                      </p>
                    </div>

                  {archMode === "DUAL" && (
                    <div>
                      <label htmlFor="wizard-frontendBranch" className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                        <GitBranch className="h-3.5 w-3.5 text-zinc-400" aria-hidden />
                        <span>Frontend Branch</span>
                      </label>
                      <input
                        id="wizard-frontendBranch"
                        type="text"
                        value={frontendBranch}
                        onChange={(e) => setFrontendBranch(e.target.value)}
                        placeholder="main"
                        aria-invalid={Boolean(fieldError("frontendBranch"))}
                        aria-describedby="wizard-frontendBranch-msg"
                        className={`h-10 w-full rounded-lg border bg-canvas px-3 font-mono text-xs text-zinc-100 focus:outline-none ${
                          fieldError("frontendBranch") ? "border-rose-500/60 focus:border-rose-400" : "border-zinc-800 focus:border-zinc-600"
                        }`}
                      />
                      <p id="wizard-frontendBranch-msg" className={`mt-1 text-xs ${fieldError("frontendBranch") ? "text-rose-300" : "text-zinc-400"}`}>
                        {fieldError("frontendBranch") || null}
                      </p>
                    </div>
                  )}
                </div>

                {archMode === "MONO" && (
                  <div className="space-y-3 pt-1">
                    <div>
                      <label htmlFor="wizard-rootDir" className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                        <FolderTree className="h-3.5 w-3.5 text-zinc-400" aria-hidden />
                        <span>Root Directory</span>
                      </label>
                      <input
                        id="wizard-rootDir"
                        type="text"
                        value={rootDir}
                        onChange={(e) => setRootDir(e.target.value)}
                        placeholder="./ or apps/backend"
                        aria-invalid={Boolean(fieldError("rootDir"))}
                        aria-describedby="wizard-rootDir-msg"
                        className={`h-10 w-full rounded-lg border bg-canvas px-3 font-mono text-xs text-zinc-100 focus:outline-none ${
                          fieldError("rootDir") ? "border-rose-500/60 focus:border-rose-400" : "border-zinc-800 focus:border-zinc-600"
                        }`}
                      />
                      <p id="wizard-rootDir-msg" className={`mt-1 text-xs ${fieldError("rootDir") ? "text-rose-300" : "text-zinc-400"}`}>
                        {fieldError("rootDir") || "Where your app lives in the repository. ./ means the top level."}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="wizard-backendDir" className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                        <span>Backend Subfolder (Optional)</span>
                      </label>
                      <input
                        id="wizard-backendDir"
                        type="text"
                        value={backendDir}
                        onChange={(e) => setBackendDir(e.target.value)}
                        placeholder="Auto-detected"
                        aria-invalid={Boolean(fieldError("backendDir"))}
                        aria-describedby="wizard-backendDir-msg"
                        className={`h-10 w-full rounded-lg border bg-canvas px-3 font-mono text-xs text-zinc-100 focus:outline-none ${
                          fieldError("backendDir") ? "border-rose-500/60 focus:border-rose-400" : "border-zinc-800 focus:border-zinc-600"
                        }`}
                      />
                      <p id="wizard-backendDir-msg" className={`mt-1 text-xs ${fieldError("backendDir") ? "text-rose-300" : "text-zinc-400"}`}>
                        {fieldError("backendDir") || null}
                      </p>
                    </div>
                    <div>
                      <label htmlFor="wizard-frontendDir" className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                        <span>Frontend Subfolder (Optional)</span>
                      </label>
                      <input
                        id="wizard-frontendDir"
                        type="text"
                        value={frontendDir}
                        onChange={(e) => setFrontendDir(e.target.value)}
                        placeholder="Auto-detected"
                        aria-invalid={Boolean(fieldError("frontendDir"))}
                        aria-describedby="wizard-frontendDir-msg"
                        className={`h-10 w-full rounded-lg border bg-canvas px-3 font-mono text-xs text-zinc-100 focus:outline-none ${
                          fieldError("frontendDir") ? "border-rose-500/60 focus:border-rose-400" : "border-zinc-800 focus:border-zinc-600"
                        }`}
                      />
                      <p id="wizard-frontendDir-msg" className={`mt-1 text-xs ${fieldError("frontendDir") ? "text-rose-300" : "text-zinc-400"}`}>
                        {fieldError("frontendDir") || null}
                      </p>
                    </div>
                    </div>
                  </div>
                )}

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
                    onClick={handleContinueFromStep2}
                    className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-zinc-100 px-5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white cursor-pointer"
                  >
                    <span>Continue</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Step 3: Launch safety */}
            {step === 3 && (
              <div className="space-y-4 rounded-2xl border border-zinc-800 bg-surface p-4 sm:p-6">
                <div className="border-b border-zinc-800 pb-3">
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Launch Safety
                  </h2>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    AgentCloud detects your language, framework and start command automatically when it scans the repository.
                  </p>
                </div>

                <div className="rounded-xl border border-zinc-800 bg-canvas p-4">
                  <label className="flex cursor-pointer items-start justify-between gap-3">
                    <span className="flex items-start gap-2.5 text-xs">
                      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" />
                      <span>
                        <strong className="block font-semibold text-zinc-200">
                          Ask me to approve before it goes live
                        </strong>
                        <span className="mt-0.5 block leading-relaxed text-zinc-400">
                          When enabled, AgentCloud pauses after sandbox verification so you can review any AI changes and approve this exact build before it goes live.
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
              <div className="space-y-4 rounded-2xl border border-zinc-800 bg-surface p-4 sm:p-6">
                <div className="border-b border-zinc-800 pb-3">
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Ready to Launch Deployment
                  </h2>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    Confirm your settings below. Clicking launch starts static readiness scanning and isolated sandbox verification immediately.
                  </p>
                </div>

                <div className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800 bg-canvas text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <span className="text-zinc-400">Project Name</span>
                    <span className="font-semibold text-zinc-100">
                      {derivedProjectName || "Not selected"}
                      <span className="ml-1.5 font-normal text-zinc-400">(from the repository)</span>
                    </span>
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
                        className="font-mono text-xs text-zinc-400 underline hover:text-white cursor-pointer"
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
                    <span className="text-zinc-400">Stack</span>
                    <span className="text-zinc-200">Detected automatically during the scan</span>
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
                  <p className="font-mono text-xs font-semibold uppercase tracking-wider text-indigo-300">
                    What happens when you click Start deployment
                  </p>
                  <ol className="mt-2 grid grid-cols-1 gap-1.5 text-xs text-zinc-300 sm:grid-cols-2">
                    <li>1. AgentCloud copies your repository and works out how to run it</li>
                    <li>2. It builds and tests your app in a safe, isolated space</li>
                    <li>3. It asks for any settings your app needs (you can skip the database)</li>
                    <li>
                      {requireManualGate
                        ? "4. It waits for you to approve before going live"
                        : "4. It goes live as soon as the tests pass"}
                    </li>
                  </ol>
                </div>

                {submitError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-950/20 p-3 text-xs text-rose-200"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden />
                    <span>{submitError}</span>
                  </div>
                )}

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
                      {isSubmitting ? "Starting…" : "Start deployment"}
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
