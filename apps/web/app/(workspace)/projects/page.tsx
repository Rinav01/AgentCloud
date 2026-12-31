"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  FolderGit2,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import Button from "@/components/ui/Button";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import EmptyState from "@/components/ui/EmptyState";
import GettingStartedCard from "@/components/onboarding/GettingStartedCard";
import {
  PROJECT_LIST_DESKTOP_COLS,
  ProjectListRow,
} from "@/components/projects/ProjectListRow";
import { ProjectInspector } from "@/components/projects/ProjectInspector";
import { FleetHealthGauge } from "@/components/projects/FleetHealthGauge";
import { useToast } from "@/components/ui/ToastProvider";
import ProjectCardGridSkeleton from "@/components/skeletons/ProjectCardGridSkeleton";
import { Project } from "@/lib/api/types";
import { authApi } from "@/lib/api/authApi";
import { ApiError } from "@/lib/api/client";
import { toFriendlyError } from "@/lib/errors/friendlyError";
import {
  projectKeys,
  useProjectLifecycleMutations,
  useProjectsListQuery,
  useUpdatePreferencesMutation,
  useUserPreferencesQuery,
} from "@/lib/hooks/useDeploymentQueries";
import { useAuth } from "@/context/AuthContext";
import { useWorkspaceStore } from "@/lib/stores/workspaceStore";
import { useHotkeys } from "@/hooks/useHotkeys";
import {
  CollapseReveal,
  SPRING_GENTLE,
  useFlipList,
  useFlipShared,
} from "@/lib/motion-engine";

export default function ProjectsPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const searchTerm = useWorkspaceStore((s) => s.projectsSearchTerm);
  const setSearchTerm = useWorkspaceStore((s) => s.setProjectsSearchTerm);
  const selectedStatus = useWorkspaceStore((s) => s.projectsFilter);
  const setSelectedStatus = useWorkspaceStore((s) => s.setProjectsFilter);
  const sortBy = useWorkspaceStore((s) => s.projectsSort);
  const setSortBy = useWorkspaceStore((s) => s.setProjectsSort);
  const onboardingDismissed = useWorkspaceStore((s) => s.onboardingDismissed);
  const setOnboardingDismissed = useWorkspaceStore(
    (s) => s.setOnboardingDismissed
  );
  const hydrateFromServerPreferences = useWorkspaceStore(
    (s) => s.hydrateFromServerPreferences
  );
  const selectedProjectId = useWorkspaceStore((s) => s.selectedProjectId);
  const setSelectedProjectId = useWorkspaceStore((s) => s.setSelectedProjectId);

  const [projectPendingDelete, setProjectPendingDelete] =
    useState<Project | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [redeployingId, setRedeployingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useHotkeys({
    onSearch: () => searchInputRef.current?.focus(),
  });

  // Not remembered on purpose: administrators always start with their own apps.
  const { isAdmin } = useAuth();
  const [wantsEveryone, setWantsEveryone] = useState(false);
  const everyone = isAdmin && wantsEveryone;
  const projectsListQuery = useProjectsListQuery(everyone);
  const prefsQuery = useUserPreferencesQuery();
  const updatePrefsMutation = useUpdatePreferencesMutation();
  const { startMutation, redeployMutation, deleteMutation } =
    useProjectLifecycleMutations();

  const projects = useMemo(
    () => projectsListQuery.data ?? [],
    [projectsListQuery.data]
  );

  useEffect(() => {
    const err = projectsListQuery.error;
    if (err instanceof ApiError && err.status === 401) {
      authApi.logout();
      router.push("/login?next=/projects");
    }
  }, [projectsListQuery.error, router]);

  useEffect(() => {
    const prefs = prefsQuery.data;
    if (!prefs) return;
    hydrateFromServerPreferences(prefs);
  }, [prefsQuery.data, hydrateFromServerPreferences]);

  const isLoading = projectsListQuery.isLoading;
  const loadError = useMemo(() => {
    const err = projectsListQuery.error;
    if (!err || (err instanceof ApiError && err.status === 401)) return null;
    const friendly = toFriendlyError(err);
    return `${friendly.title}: ${friendly.message}`;
  }, [projectsListQuery.error]);

  const loadProjects = async () => {
    await queryClient.invalidateQueries({ queryKey: projectKeys.list() });
    await projectsListQuery.refetch();
  };

  const stats = useMemo(() => {
    const total = projects.length;
    const deployed = projects.filter((p) => p.status === "Deployed").length;
    const stopped = projects.filter((p) => p.status === "Stopped").length;
    const processing = projects.filter(
      (p) => p.status === "Processing" || p.status === "Pending"
    ).length;
    const attention = projects.filter(
      (p) =>
        p.status === "Failed" ||
        p.state === "AWAITING_SECRETS" ||
        p.state === "AWAITING_APPROVAL" ||
        p.state === "BLOCKED"
    ).length;
    return { total, deployed, stopped, processing, attention };
  }, [projects]);

  const filteredProjects = useMemo(() => {
    const filtered = projects.filter((p) => {
      const matchesSearch =
        p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        p.description.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (p.repo && p.repo.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (p.owner && p.owner.name.toLowerCase().includes(searchTerm.toLowerCase()));
      const needsAttention =
        p.status === "Failed" ||
        p.state === "AWAITING_SECRETS" ||
        p.state === "AWAITING_APPROVAL" ||
        p.state === "BLOCKED";
      const matchesStatus =
        selectedStatus === "All"
          ? true
          : selectedStatus === "NeedsAttention"
            ? needsAttention
            : p.status === selectedStatus;
      return matchesSearch && matchesStatus;
    });
    if (sortBy === "name") {
      return [...filtered].sort((a, b) => a.name.localeCompare(b.name));
    }
    if (sortBy === "status") {
      const rank: Record<string, number> = {
        Failed: 0,
        Processing: 1,
        Stopped: 2,
        Deployed: 3,
      };
      return [...filtered].sort(
        (a, b) => (rank[a.status] ?? 4) - (rank[b.status] ?? 4)
      );
    }
    return filtered;
  }, [projects, searchTerm, selectedStatus, sortBy]);

  const gridKeys = filteredProjects.map((p) => p.id).join("|");
  const gridFlip = useFlipList([gridKeys], {
    spring: SPRING_GENTLE,
    scale: false,
  });
  const filterFlip = useFlipShared(selectedStatus);

  const selectedProject =
    filteredProjects.find((p) => p.id === selectedProjectId) ||
    filteredProjects[0] ||
    null;

  const handleStatusChange = (status: string) => {
    gridFlip.capture();
    setSelectedStatus(status);
    updatePrefsMutation.mutate({ projects_filter: status });
  };

  const handleSortChange = (nextSort: "updated" | "name" | "status") => {
    gridFlip.capture();
    setSortBy(nextSort);
    updatePrefsMutation.mutate({ projects_sort: nextSort });
  };

  const handleDismissOnboarding = () => {
    setOnboardingDismissed(true);
    updatePrefsMutation.mutate({ onboarding_dismissed: true });
  };

  const handleStartProject = async (project: Project) => {
    if (!project.deployment_id) return;
    setStartingId(project.id);
    try {
      await startMutation.mutateAsync(project.deployment_id);
      toast({
        tone: "success",
        title: `Started ${project.name}`,
        description: "Container is running and live routing has been restored.",
      });
      await loadProjects();
    } catch (err) {
      const friendly = toFriendlyError(err);
      toast({
        tone: "error",
        title: friendly.title,
        description: `${friendly.message} Try Redeploy if the container image was removed.`,
      });
    } finally {
      setStartingId(null);
    }
  };

  const handleRedeployProject = async (project: Project) => {
    if (!project.deployment_id) return;
    setRedeployingId(project.id);
    try {
      await redeployMutation.mutateAsync(project.deployment_id);
      toast({
        tone: "success",
        title: `Redeploying ${project.name}`,
        description:
          "Fresh sandbox build queued. Previous live container stays protected until health passes.",
        action: {
          label: "View Pipeline",
          onClick: () => router.push(`/projects/${project.deployment_id}`),
        },
      });
      await loadProjects();
    } catch (err) {
      const friendly = toFriendlyError(err);
      toast({
        tone: "error",
        title: friendly.title,
        description: friendly.message,
      });
    } finally {
      setRedeployingId(null);
    }
  };

  const handleConfirmDeleteProject = async () => {
    if (!projectPendingDelete) return;
    const target = projectPendingDelete;
    setDeletingId(target.id);
    setDeleteError(null);
    try {
      gridFlip.capture();
      await deleteMutation.mutateAsync({
        projectId: target.id,
        deploymentId: target.deployment_id,
      });
      setProjectPendingDelete(null);
      toast({
        tone: "success",
        title: `Deleted ${target.name}`,
        description:
          "Its app, web address and secrets were removed.",
      });
    } catch (err) {
      const friendly = toFriendlyError(err);
      setDeleteError(`${friendly.title}: ${friendly.message}`);
      toast({
        tone: "error",
        title: friendly.title,
        description: friendly.message,
      });
    } finally {
      setDeletingId(null);
    }
  };

  const navigateList = (currentIndex: number, dir: 1 | -1) => {
    if (filteredProjects.length === 0) return;
    const nextIdx =
      (currentIndex + dir + filteredProjects.length) % filteredProjects.length;
    setSelectedProjectId(filteredProjects[nextIdx].id);
  };

  return (
    <AppShell>
      <div className="mx-auto w-full max-w-[1800px] space-y-5 px-4 py-6 sm:px-6 lg:px-8">
        {/* Compact Console Header */}
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
          <div className="min-w-0 space-y-1.5">
            <h1 className="font-heading text-xl font-semibold tracking-tight text-zinc-100 sm:text-2xl">
              Projects
            </h1>
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums">
              <button
                type="button"
                onClick={() => handleStatusChange("All")}
                className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1 text-zinc-300 transition-colors hover:border-line-hover cursor-pointer"
              >
                <span className="text-zinc-400">Total</span>
                <span className="font-semibold text-zinc-100">{stats.total}</span>
              </button>
              <button
                type="button"
                onClick={() => handleStatusChange("Deployed")}
                className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1 text-zinc-300 transition-colors hover:border-emerald-500/40 cursor-pointer"
              >
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                <span className="text-zinc-400">Live</span>
                <span className="font-semibold text-emerald-300">
                  {stats.deployed}
                </span>
              </button>
              {stats.stopped > 0 && (
                <button
                  type="button"
                  onClick={() => handleStatusChange("Stopped")}
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1 text-zinc-300 transition-colors hover:border-zinc-500/40 cursor-pointer"
                >
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-zinc-500" />
                  <span className="text-zinc-400">Stopped</span>
                  <span className="font-semibold text-zinc-300">
                    {stats.stopped}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => handleStatusChange("Processing")}
                className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1 text-zinc-300 transition-colors hover:border-blue-500/40 cursor-pointer"
              >
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-blue-400" />
                <span className="text-zinc-400">Active</span>
                <span className="font-semibold text-blue-300">
                  {stats.processing}
                </span>
              </button>
              <button
                type="button"
                onClick={() => handleStatusChange("NeedsAttention")}
                className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1 text-zinc-300 transition-colors hover:border-amber-500/40 cursor-pointer"
              >
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                <span className="text-zinc-400">Attention</span>
                <span className="font-semibold text-amber-300">
                  {stats.attention}
                </span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="md"
              onClick={() => void loadProjects()}
              disabled={isLoading}
              leftIcon={
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
                />
              }
            >
              Refresh
            </Button>

            <Link
              href="/projects/new"
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-indigo-400/30 bg-indigo-500 px-4 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition-[color,background-color,transform] duration-150 hover:bg-indigo-400 active:scale-[0.97]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Project</span>
            </Link>
          </div>
        </header>

        {/* Collapsible First-Time Onboarding Checklist */}
        <CollapseReveal isOpen={!isLoading && !onboardingDismissed && !loadError}>
          <GettingStartedCard
            projects={projects}
            githubConnected={projects.some((p) => Boolean(p.repo))}
            onDismiss={handleDismissOnboarding}
          />
        </CollapseReveal>

        {/* Search, Status Filter Pills & Sort Toolbar */}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex flex-1 flex-wrap items-center gap-2.5">
            {isAdmin && (
              <div
                role="group"
                aria-label="Whose projects"
                className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1 font-mono text-xs"
              >
                {[
                  { label: "Mine", value: false },
                  { label: "Everyone", value: true },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    aria-pressed={everyone === opt.value}
                    onClick={() => setWantsEveryone(opt.value)}
                    className={`rounded-md px-3 py-1 transition-colors cursor-pointer ${
                      everyone === opt.value ? "bg-line font-semibold text-white" : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
              <input
                aria-label="Filter projects"
                ref={searchInputRef}
                id="projects-search-input"
                type="text"
                placeholder="Filter projects (press /)..."
                value={searchTerm}
                onChange={(e) => {
                  gridFlip.capture();
                  setSearchTerm(e.target.value);
                }}
                className="h-9 w-full rounded-lg border border-line bg-surface pl-9 pr-3 font-mono text-xs text-zinc-200 placeholder:text-zinc-400 transition-colors focus:border-indigo-500/60 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 overflow-x-auto rounded-lg border border-line bg-surface p-1 font-mono text-xs">
              {[
                { key: "All", label: "All" },
                { key: "NeedsAttention", label: "Needs attention" },
                { key: "Deployed", label: "Deployed" },
                { key: "Stopped", label: "Stopped" },
                { key: "Processing", label: "Processing" },
                { key: "Failed", label: "Failed" },
              ].map((opt) => (
                <button
                  key={opt.key}
                  ref={filterFlip.registerItem(opt.key)}
                  type="button"
                  onClick={() => handleStatusChange(opt.key)}
                  className={`relative shrink-0 rounded-md px-3 py-1 transition-colors cursor-pointer ${
                    selectedStatus === opt.key
                      ? "font-semibold text-white"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {selectedStatus === opt.key && (
                    <span
                      ref={filterFlip.indicatorRef}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 rounded-md bg-line"
                    />
                  )}
                  <span className="relative z-10">{opt.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <select
              aria-label="Sort projects"
              value={sortBy}
              onChange={(e) =>
                handleSortChange(
                  e.target.value as "updated" | "name" | "status"
                )
              }
              className="h-9 rounded-lg border border-line bg-surface px-3 font-mono text-xs text-zinc-200 transition-colors focus:border-indigo-500/60 focus:outline-none"
            >
              <option value="updated">Sort: Recently updated</option>
              <option value="name">Sort: Name (A–Z)</option>
              <option value="status">Sort: Attention first</option>
            </select>

            <span className="rounded-md border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-zinc-400 tabular-nums">
              {filteredProjects.length}{" "}
              {filteredProjects.length === 1 ? "project" : "projects"}
            </span>
          </div>
        </div>

        {/* Loading & Error Banners */}
        {isLoading && (
          <div role="status" aria-live="polite" aria-busy="true">
            <span className="sr-only">Loading your projects</span>
            <ProjectCardGridSkeleton count={6} />
          </div>
        )}

        {loadError && !isLoading && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 font-mono text-xs text-rose-300"
          >
            <span>Could not load projects: {loadError}</span>
            <Button
              variant="danger"
              size="sm"
              onClick={() => void loadProjects()}
            >
              Retry
            </Button>
          </div>
        )}

        {deleteError && (
          <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 font-mono text-xs text-rose-300">
            {deleteError}
          </div>
        )}

        {/* Option B: Split Master-Detail Operations Console */}
        {!isLoading && filteredProjects.length > 0 && selectedProject && (
          <div className="grid grid-cols-1 items-stretch gap-5 xl:grid-cols-[minmax(0,1fr)_396px] xl:gap-6 2xl:grid-cols-[minmax(0,1fr)_440px]">
            {/* Left Pane: Deployment List */}
            <section
              aria-label="Deployments list"
              data-testid="deployments-list-panel"
              className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface"
            >
              <div className="flex items-center justify-between border-b border-line-subtle bg-raised px-4 py-2.5 font-mono text-xs text-zinc-400 lg:hidden">
                <span>Deployment</span>
                <span>Status &amp; Workspace</span>
              </div>
              <div
                data-testid="projects-table-header"
                className={`hidden border-b border-line-subtle bg-raised px-4 py-2.5 font-mono text-xs text-zinc-400 lg:grid lg:items-center ${PROJECT_LIST_DESKTOP_COLS}`}
              >
                <span>Deployment &amp; Repository</span>
                <span>Endpoint</span>
                <span>Last Updated</span>
                <span className="text-right">Status &amp; Open</span>
              </div>
              <div
                role="listbox"
                aria-label="Projects"
                className="flex flex-1 flex-col divide-y divide-line-subtle"
              >
                {filteredProjects.map((project, idx) => (
                  <ProjectListRow
                    key={project.id}
                    project={project}
                    selected={selectedProject.id === project.id}
                    onSelect={() => setSelectedProjectId(project.id)}
                    onOpen={() =>
                      router.push(
                        `/projects/${project.deployment_id || project.id}`
                      )
                    }
                    onKeyNavigate={(dir) => navigateList(idx, dir)}
                    rowRef={gridFlip.register(project.id)}
                    staggerIndex={idx}
                  />
                ))}
              </div>
              <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle bg-sunken/70 px-4 py-2.5 font-mono text-xs text-zinc-400">
                <span className="tabular-nums">
                  Showing {filteredProjects.length} of {projects.length}{" "}
                  {projects.length === 1 ? "deployment" : "deployments"}
                </span>
                <span className="hidden sm:inline">
                  &uarr;/&darr; navigate &middot; Enter select &middot; Double-click open
                </span>
              </div>
            </section>

            {/* Right Pane: Sticky Live Project Inspector */}
            <div data-testid="inspector-column" className="min-w-0">
              <div className="space-y-4 xl:sticky xl:top-16">
                <FleetHealthGauge
                  projects={projects}
                  activeFilter={selectedStatus}
                  onFilter={handleStatusChange}
                />
                <ProjectInspector
                  project={selectedProject}
                  onStart={handleStartProject}
                  onRedeploy={handleRedeployProject}
                  onRequestDelete={setProjectPendingDelete}
                  isStarting={startingId === selectedProject.id}
                  isRedeploying={redeployingId === selectedProject.id}
                  isDeleting={deletingId === selectedProject.id}
                />
              </div>
            </div>
          </div>
        )}

        {/* Empty State: Zero Projects (Unified 2-Column Operations Console) */}
        {!isLoading && !loadError && projects.length === 0 && (
          <div className="grid grid-cols-1 items-stretch gap-5 xl:grid-cols-[minmax(0,1fr)_396px] xl:gap-6 2xl:grid-cols-[minmax(0,1fr)_440px]">
            {/* Left Pane: Structured Deployments Launch Surface */}
            <section
              aria-label="Deployments list"
              className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface"
            >
              <div className="flex items-center justify-between border-b border-line-subtle bg-raised px-4 py-2.5 font-mono text-xs text-zinc-400">
                <span>Deployments</span>
                <span className="tabular-nums text-zinc-400">0 active</span>
              </div>

              <div className="flex flex-1 flex-col justify-between gap-8 p-6 sm:p-8">
                <div className="max-w-xl space-y-3">
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-line bg-sunken px-2.5 py-1 font-mono text-xs text-zinc-400">
                    <FolderGit2 className="h-3.5 w-3.5 text-indigo-400" />
                    Workspace ready
                  </span>
                  <h2 className="font-heading text-lg font-semibold tracking-tight text-zinc-100 sm:text-xl">
                    Deploy your first repository
                  </h2>
                  <p className="text-xs leading-relaxed text-zinc-400 sm:text-sm">
                    Connect GitHub or pick a 1-click demo repository to watch AgentCloud scan your
                    stack, build in an isolated sandbox, and launch a verified HTTPS endpoint.
                  </p>
                  <div className="flex flex-wrap items-center gap-2.5 pt-2">
                    <Link
                      href="/projects/new"
                      className="inline-flex h-9 items-center gap-2 rounded-lg border border-indigo-400/30 bg-indigo-500 px-4 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition-[color,background-color,transform] duration-150 hover:bg-indigo-400 active:scale-[0.97]"
                    >
                      <Plus className="h-4 w-4" />
                      <span>Deploy your first repo</span>
                    </Link>
                    <Link
                      href="/docs"
                      className="inline-flex h-9 items-center rounded-lg border border-line bg-sunken px-3.5 text-xs font-medium text-zinc-300 transition-colors hover:border-line-hover hover:text-zinc-100"
                    >
                      Read quickstart
                    </Link>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 border-t border-line-subtle pt-6 sm:grid-cols-3">
                  <div className="rounded-lg border border-line-subtle bg-sunken/70 p-3.5">
                    <p className="font-mono text-xs text-indigo-300">01 &middot; Detect stack</p>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                      Identifies framework, port, build command, and required secrets.
                    </p>
                  </div>
                  <div className="rounded-lg border border-line-subtle bg-sunken/70 p-3.5">
                    <p className="font-mono text-xs text-blue-300">02 &middot; Sandbox &amp; repair</p>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                      Runs isolated container builds and auto-patches failing checks.
                    </p>
                  </div>
                  <div className="rounded-lg border border-line-subtle bg-sunken/70 p-3.5">
                    <p className="font-mono text-xs text-emerald-300">03 &middot; Verified HTTPS</p>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                      Routes live traffic only after HTTP health checks pass.
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle bg-sunken/70 px-4 py-2.5 font-mono text-xs text-zinc-400">
                <span className="tabular-nums">Showing 0 of 0 deployments</span>
                <span className="hidden sm:inline">Press / to filter once deployed</span>
              </div>
            </section>

            {/* Right Pane: Permanent Gauge + Standby Inspector */}
            <div className="min-w-0 space-y-4">
              <FleetHealthGauge
                projects={projects}
                activeFilter={selectedStatus}
                onFilter={handleStatusChange}
              />
              <aside
                aria-label="Project inspector standby"
                className="overflow-hidden rounded-xl border border-line bg-surface"
              >
                <div className="flex items-center justify-between border-b border-line-subtle bg-raised px-4 py-2.5">
                  <h2 className="text-[13px] font-medium text-zinc-200">Project inspector</h2>
                  <span className="font-mono text-xs text-zinc-400">Standby</span>
                </div>
                <div className="space-y-3 p-4">
                  <p className="text-xs leading-relaxed text-zinc-400">
                    Select any deployment to inspect live container health, endpoints, and build
                    history.
                  </p>
                  <dl className="divide-y divide-line-subtle rounded-lg border border-line-subtle bg-sunken/60 px-3 font-mono text-xs">
                    <div className="flex items-center justify-between py-2">
                      <dt className="text-zinc-400">Endpoint</dt>
                      <dd className="text-zinc-600">&mdash;</dd>
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <dt className="text-zinc-400">Runtime</dt>
                      <dd className="text-zinc-600">&mdash;</dd>
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <dt className="text-zinc-400">Build hash</dt>
                      <dd className="text-zinc-600">&mdash;</dd>
                    </div>
                  </dl>
                </div>
              </aside>
            </div>
          </div>
        )}

        {/* Empty State: Filter No-Match */}
        {!isLoading && projects.length > 0 && filteredProjects.length === 0 && (
          <EmptyState
            icon={<FolderGit2 className="h-5 w-5" />}
            title="No matching deployments"
            description="Adjust your search query or status filter to view your other deployments."
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  gridFlip.capture();
                  setSelectedStatus("All");
                  setSearchTerm("");
                }}
              >
                Reset filters
              </Button>
            }
          />
        )}
      </div>

      <ConfirmDialog
        isOpen={Boolean(projectPendingDelete)}
        title={`Delete ${projectPendingDelete?.name || "project"}?`}
        description={`${
          projectPendingDelete?.owner && !projectPendingDelete.owner.isMe
            ? `This app belongs to ${projectPendingDelete.owner.name}, not to you. `
            : ""
        }This permanently tears down any running container, removes encrypted environment secrets, and deletes deployment history for this project.`}
        confirmLabel={
          deletingId ? "Deleting Project..." : "Hold to Delete Project"
        }
        holdingLabel="Keep holding to delete..."
        holdToConfirm={true}
        cancelLabel="Cancel"
        tone="danger"
        busy={Boolean(deletingId)}
        error={deleteError}
        onConfirm={handleConfirmDeleteProject}
        onClose={() => {
          setDeleteError(null);
          setProjectPendingDelete(null);
        }}
      />
    </AppShell>
  );
}
