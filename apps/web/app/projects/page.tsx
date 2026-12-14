"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  FolderGit2,
  GitBranch,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Activity,
} from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import Button from "@/components/ui/Button";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import EmptyState from "@/components/ui/EmptyState";
import StatusBadge from "@/components/ui/StatusBadge";
import GettingStartedCard from "@/components/onboarding/GettingStartedCard";
import DeploymentLivePreview from "@/components/deployment/DeploymentLivePreview";
import { useToast } from "@/components/ui/ToastProvider";
import ProjectCardGridSkeleton from "@/components/skeletons/ProjectCardGridSkeleton";
import AstScannerGraphic from "@/components/graphics/AstScannerGraphic";
import { describeDeploymentState } from "@/lib/deployment/stateCopy";
import { Project } from "@/lib/api/types";
import { projectsApi } from "@/lib/api/projectsApi";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { preferencesApi } from "@/lib/api/preferencesApi";
import { authApi } from "@/lib/api/authApi";
import { ApiError } from "@/lib/api/client";
import { toFriendlyError } from "@/lib/errors/friendlyError";
import { useHotkeys } from "@/hooks/useHotkeys";
import {
  CollapseReveal,
  EASE_OUT_EXPO,
  SPRING_GENTLE,
  animateElement,
  cancelElementAnimations,
  useFlipList,
  useFlipShared,
  useMotionEngine,
} from "@/lib/motion-engine";

const PROJECT_LIST_DESKTOP_COLS =
  "lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1.05fr)_88px_172px] lg:gap-x-3 lg:gap-y-0 2xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1.15fr)_96px_188px] 2xl:gap-x-4";

function StatusDot({ status }: { status: Project["status"] }) {
  if (status === "Deployed") {
    return (
      <span
        aria-hidden="true"
        className="h-2 w-2 shrink-0 rounded-full bg-emerald-400"
      />
    );
  }
  if (status === "Failed") {
    return (
      <span
        aria-hidden="true"
        className="h-2 w-2 shrink-0 rounded-full bg-rose-400"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="h-2 w-2 shrink-0 rounded-full bg-blue-400 animate-pulse"
    />
  );
}

function ProjectListRow({
  project,
  selected,
  onSelect,
  onOpen,
  onKeyNavigate,
  rowRef,
  staggerIndex,
}: {
  project: Project;
  selected: boolean;
  onSelect: () => void;
  onOpen: () => void;
  onKeyNavigate: (dir: 1 | -1) => void;
  rowRef?: (el: HTMLElement | null) => void;
  staggerIndex: number;
}) {
  const { reducedMotion } = useMotionEngine();
  const elRef = useRef<HTMLDivElement | null>(null);
  const hasEnteredRef = useRef(false);

  useLayoutEffect(() => {
    if (hasEnteredRef.current) return;
    hasEnteredRef.current = true;
    if (staggerIndex >= 9) return;

    const el = elRef.current;
    animateElement(
      el,
      [
        { opacity: 0, transform: "translate3d(0, 6px, 0)" },
        { opacity: 1, transform: "translate3d(0, 0, 0)" },
      ],
      {
        duration: 160,
        delay: staggerIndex * 22,
        easing: EASE_OUT_EXPO,
        fill: "backwards",
        channel: "row-enter",
        reducedMotion,
      }
    );
    return () => cancelElementAnimations(el, "row-enter");
  }, [reducedMotion, staggerIndex]);

  const setRefs = (node: HTMLDivElement | null) => {
    elRef.current = node;
    rowRef?.(node);
  };

  const stateDescriptor = project.state
    ? describeDeploymentState(project.state)
    : null;
  const projectHref = `/projects/${project.deployment_id || project.id}`;

  return (
    <div
      ref={setRefs}
      role="option"
      aria-selected={selected}
      tabIndex={0}
      onClick={onSelect}
      onDoubleClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          onKeyNavigate(1);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          onKeyNavigate(-1);
        } else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      className={`group grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500/60 ${PROJECT_LIST_DESKTOP_COLS} ${
        selected
          ? "bg-[#181920] ring-1 ring-inset ring-indigo-500/40"
          : "hover:bg-[#15161c]"
      }`}
    >
      {/* Column 1: Deployment & Repository */}
      <div className="col-start-1 row-start-1 min-w-0 space-y-0.5">
        <div className="flex items-center gap-2.5">
          <StatusDot status={project.status} />
          <span className="truncate font-heading text-sm font-semibold text-zinc-100">
            {project.name}
          </span>
        </div>
        <p className="truncate pl-[18px] text-xs text-zinc-400">
          {project.repo || project.description}
        </p>
      </div>

      {/* Column 2: Endpoint */}
      <div className="col-start-1 row-start-2 min-w-0 pl-[18px] lg:col-start-2 lg:row-start-1 lg:pl-0">
        {project.url && project.status === "Deployed" ? (
          <span
            title={project.url}
            className="inline-block max-w-full truncate rounded border border-[#24262f] bg-[#09090b] px-2 py-0.5 font-mono text-[11px] text-emerald-300"
          >
            {project.url.replace(/^https?:\/\//, "")}
          </span>
        ) : (
          <span className="block truncate font-mono text-[11px] text-zinc-500">
            {stateDescriptor ? stateDescriptor.headline : "Not live yet"}
          </span>
        )}
      </div>

      {/* Column 3: Last Updated */}
      <div className="col-start-2 row-start-2 whitespace-nowrap text-right font-mono text-[11px] text-zinc-500 tabular-nums lg:col-start-3 lg:row-start-1 lg:text-left lg:text-zinc-400">
        {project.updated}
      </div>

      {/* Column 4: Status & Open Action */}
      <div className="col-start-2 row-start-1 flex shrink-0 items-center justify-end gap-2 lg:col-start-4 lg:row-start-1">
        <StatusBadge
          state={
            project.state ||
            (project.status === "Deployed"
              ? "LIVE"
              : project.status === "Failed"
                ? "FAILED"
                : "BUILDING")
          }
          size="sm"
          className="whitespace-nowrap"
        />
        <Link
          href={projectHref}
          onClick={(e) => e.stopPropagation()}
          aria-label={`Open workspace for ${project.name}`}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-[#24262f] bg-[#0c0c0e] px-2.5 font-mono text-[11px] font-medium text-zinc-300 transition-colors hover:border-[#3b3e4c] hover:text-white"
        >
          <span>Open</span>
          <ArrowUpRight className="h-3 w-3" />
        </Link>
      </div>
    </div>
  );
}

function ProjectInspector({
  project,
  onRedeploy,
  onRequestDelete,
  isRedeploying,
  isDeleting,
}: {
  project: Project;
  onRedeploy: (project: Project) => void;
  onRequestDelete: (project: Project) => void;
  isRedeploying: boolean;
  isDeleting: boolean;
}) {
  const [copiedUrl, setCopiedUrl] = useState(false);

  const stateDescriptor = describeDeploymentState(
    project.state ||
      (project.status === "Deployed"
        ? "LIVE"
        : project.status === "Failed"
          ? "FAILED"
          : "BUILDING")
  );
  const targetId = project.deployment_id || project.id;
  const workspaceHref = `/projects/${targetId}`;
  const isLive = project.status === "Deployed" && Boolean(project.url);

  const handleCopyUrl = async () => {
    if (!project.url) return;
    try {
      await navigator.clipboard.writeText(project.url);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <aside
      aria-label={`Inspector for ${project.name}`}
      data-testid="project-inspector"
      className="overflow-hidden rounded-xl border border-[#24262f] bg-[#111216] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
    >
      {/* Inspector Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1e2029] bg-[#14151b] p-4 sm:p-5">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2">
            <StatusDot status={project.status} />
            <h2 className="truncate font-heading text-base font-semibold text-zinc-100">
              {project.name}
            </h2>
          </div>
          {project.repo && (
            <p className="flex items-center gap-1.5 truncate font-mono text-[11px] text-zinc-400">
              <GitBranch className="h-3 w-3 shrink-0 text-zinc-500" />
              <span className="truncate">{project.repo}</span>
            </p>
          )}
        </div>

        <Link
          href={workspaceHref}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-indigo-400/30 bg-indigo-500 px-3 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition-colors hover:bg-indigo-400 active:scale-[0.97]"
        >
          <span>Open Workspace</span>
          <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {/* Live Homepage Preview */}
      <div className="border-b border-[#1e2029] bg-[#0e0f13] p-4">
        <DeploymentLivePreview
          projectId={project.id}
          deploymentId={targetId}
          projectName={project.name}
          url={project.url}
          status={project.status}
          state={project.state}
          updated={project.updated}
        />
      </div>

      {/* Pipeline Status & Progress */}
      <div className="space-y-3 border-b border-[#1e2029] p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <StatusBadge
            state={
              project.state ||
              (project.status === "Deployed"
                ? "LIVE"
                : project.status === "Failed"
                  ? "FAILED"
                  : "BUILDING")
            }
          />
          <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
            {stateDescriptor.progressPct}% complete
          </span>
        </div>

        <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
          <div
            className={`h-full rounded-full transition-[width] duration-300 ease-out ${
              project.status === "Failed"
                ? "bg-rose-500"
                : project.status === "Deployed"
                  ? "bg-emerald-500"
                  : "bg-indigo-500"
            }`}
            style={{ width: `${stateDescriptor.progressPct}%` }}
          />
        </div>

        <div>
          <p className="text-xs font-semibold text-zinc-100">
            {stateDescriptor.headline}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            {stateDescriptor.explanation}
          </p>
        </div>

        {stateDescriptor.primaryAction && (
          <div className="pt-1">
            <Link
              href={
                stateDescriptor.primaryAction.kind === "view-fixes"
                  ? `${workspaceHref}/fixes`
                  : stateDescriptor.primaryAction.kind === "view-logs"
                    ? `${workspaceHref}/deploy`
                    : stateDescriptor.primaryAction.kind === "open-live"
                      ? `${workspaceHref}/live`
                      : workspaceHref
              }
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-indigo-500/35 bg-indigo-500/15 px-3 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25"
            >
              {stateDescriptor.primaryAction.kind === "configure-secrets" ? (
                <KeyRound className="h-3.5 w-3.5" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" />
              )}
              <span>{stateDescriptor.primaryAction.label}</span>
            </Link>
          </div>
        )}
      </div>

      {/* Endpoint & Metadata Table */}
      <div className="divide-y divide-[#1e2029] text-xs">
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
          <span className="text-zinc-500">Live Endpoint</span>
          {isLive && project.url ? (
            <div className="flex min-w-0 items-center gap-1.5">
              <a
                href={project.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-w-0 items-center gap-1 font-mono text-emerald-300 hover:text-emerald-200"
              >
                <span className="max-w-[190px] truncate">
                  {project.url.replace(/^https?:\/\//, "")}
                </span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
              <button
                type="button"
                onClick={handleCopyUrl}
                aria-label="Copy live endpoint URL"
                className="rounded border border-[#24262f] bg-[#181920] p-1 text-zinc-400 transition-colors hover:text-white cursor-pointer"
              >
                {copiedUrl ? (
                  <Check className="h-3 w-3 text-emerald-400" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
            </div>
          ) : (
            <span className="font-mono text-zinc-500">Not live yet</span>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
          <span className="text-zinc-500">Deployment ID</span>
          <span className="font-mono text-[11px] text-zinc-300 tabular-nums">
            {targetId.slice(0, 12)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
          <span className="text-zinc-500">Last Updated</span>
          <span className="font-mono text-[11px] text-zinc-300 tabular-nums">
            {project.updated}
          </span>
        </div>
      </div>

      {/* Quick Actions Footer */}
      <div className="space-y-2.5 border-t border-[#1e2029] bg-[#0e0f13] p-4 sm:p-5">
        <div className="grid grid-cols-2 gap-2">
          <Link
            href={`${workspaceHref}/deploy`}
            aria-label={`Logs for ${project.name}`}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-[#24262f] bg-[#181920] px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-[#3b3e4c] hover:text-white"
          >
            <Terminal className="h-3.5 w-3.5 text-zinc-400" />
            <span>Pipeline &amp; Logs</span>
          </Link>

          <Link
            href={`${workspaceHref}/fixes`}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-[#24262f] bg-[#181920] px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-[#3b3e4c] hover:text-white"
          >
            <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
            <span>AI Fixes</span>
          </Link>

          <Link
            href={`${workspaceHref}/live`}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-[#24262f] bg-[#181920] px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-[#3b3e4c] hover:text-white"
          >
            <Activity className="h-3.5 w-3.5 text-emerald-400" />
            <span>Live &amp; Health</span>
          </Link>

          <Link
            href={`${workspaceHref}/settings`}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-[#24262f] bg-[#181920] px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-[#3b3e4c] hover:text-white"
          >
            <Settings className="h-3.5 w-3.5 text-zinc-400" />
            <span>Settings &amp; Env</span>
          </Link>
        </div>

        <div className="flex items-center gap-2 pt-1">
          {project.deployment_id && (
            <Button
              variant="secondary"
              size="sm"
              loading={isRedeploying}
              onClick={() => onRedeploy(project)}
              aria-label={`Redeploy ${project.name}`}
              leftIcon={<RotateCw className="h-3.5 w-3.5" />}
              className="flex-1"
            >
              {isRedeploying ? "Queueing..." : "Redeploy"}
            </Button>
          )}
          <Button
            variant="danger"
            size="sm"
            loading={isDeleting}
            onClick={() => onRequestDelete(project)}
            aria-label={`Delete ${project.name}`}
            leftIcon={<Trash2 className="h-3.5 w-3.5" />}
          >
            {isDeleting ? "Deleting..." : "Delete"}
          </Button>
        </div>
      </div>
    </aside>
  );
}

export default function ProjectsPage() {
  const router = useRouter();
  const { toast } = useToast();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [projects, setProjects] = useState<Project[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedStatus, setSelectedStatus] = useState<string>("All");
  const [sortBy, setSortBy] = useState<"updated" | "name" | "status">("updated");
  const [onboardingDismissed, setOnboardingDismissed] = useState(true);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    null
  );
  const [projectPendingDelete, setProjectPendingDelete] =
    useState<Project | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [redeployingId, setRedeployingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useHotkeys({
    onSearch: () => searchInputRef.current?.focus(),
  });

  const loadProjects = async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const [list, prefs] = await Promise.all([
        projectsApi.list(),
        preferencesApi.getPreferences(),
      ]);
      setProjects(list || []);
      setOnboardingDismissed(Boolean(prefs.onboarding_dismissed));
      if (prefs.projects_filter) setSelectedStatus(prefs.projects_filter);
      if (
        prefs.projects_sort === "name" ||
        prefs.projects_sort === "status" ||
        prefs.projects_sort === "updated"
      ) {
        setSortBy(prefs.projects_sort);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        authApi.logout();
        router.push("/login?next=/projects");
        return;
      }
      const friendly = toFriendlyError(err);
      setLoadError(`${friendly.title}: ${friendly.message}`);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => {
      void loadProjects();
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stats = useMemo(() => {
    const total = projects.length;
    const deployed = projects.filter((p) => p.status === "Deployed").length;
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
    return { total, deployed, processing, attention };
  }, [projects]);

  const filteredProjects = useMemo(() => {
    const filtered = projects.filter((p) => {
      const matchesSearch =
        p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        p.description.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (p.repo && p.repo.toLowerCase().includes(searchTerm.toLowerCase()));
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
      const rank: Record<string, number> = { Failed: 0, Processing: 1, Deployed: 2 };
      return [...filtered].sort(
        (a, b) => (rank[a.status] ?? 3) - (rank[b.status] ?? 3)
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
    preferencesApi.updatePreferences({ projects_filter: status }).catch(() => {});
  };

  const handleSortChange = (nextSort: "updated" | "name" | "status") => {
    gridFlip.capture();
    setSortBy(nextSort);
    preferencesApi.updatePreferences({ projects_sort: nextSort }).catch(() => {});
  };

  const handleDismissOnboarding = () => {
    setOnboardingDismissed(true);
    preferencesApi.updatePreferences({ onboarding_dismissed: true }).catch(() => {});
  };

  const handleRedeployProject = async (project: Project) => {
    if (!project.deployment_id) return;
    setRedeployingId(project.id);
    try {
      await deploymentsApi.redeploy(project.deployment_id);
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
      await projectsApi.delete(target.id, target.deployment_id);
      gridFlip.capture();
      setProjects((prev) => prev.filter((p) => p.id !== target.id));
      setProjectPendingDelete(null);
      toast({
        tone: "success",
        title: `Deleted ${target.name}`,
        description:
          "Containers, ingress routes, and encrypted secrets were removed.",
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
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#24262f] pb-4">
          <div className="min-w-0 space-y-1.5">
            <h1 className="font-heading text-xl font-semibold tracking-tight text-zinc-100 sm:text-2xl">
              Projects
            </h1>
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums">
              <button
                type="button"
                onClick={() => handleStatusChange("All")}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#24262f] bg-[#111216] px-2.5 py-1 text-zinc-300 transition-colors hover:border-[#3b3e4c] cursor-pointer"
              >
                <span className="text-zinc-500">Total</span>
                <span className="font-semibold text-zinc-100">{stats.total}</span>
              </button>
              <button
                type="button"
                onClick={() => handleStatusChange("Deployed")}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#24262f] bg-[#111216] px-2.5 py-1 text-zinc-300 transition-colors hover:border-emerald-500/40 cursor-pointer"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                <span className="text-zinc-500">Live</span>
                <span className="font-semibold text-emerald-300">
                  {stats.deployed}
                </span>
              </button>
              <button
                type="button"
                onClick={() => handleStatusChange("Processing")}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#24262f] bg-[#111216] px-2.5 py-1 text-zinc-300 transition-colors hover:border-blue-500/40 cursor-pointer"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-blue-400" />
                <span className="text-zinc-500">Active</span>
                <span className="font-semibold text-blue-300">
                  {stats.processing}
                </span>
              </button>
              <button
                type="button"
                onClick={() => handleStatusChange("NeedsAttention")}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#24262f] bg-[#111216] px-2.5 py-1 text-zinc-300 transition-colors hover:border-amber-500/40 cursor-pointer"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                <span className="text-zinc-500">Attention</span>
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
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                ref={searchInputRef}
                id="projects-search-input"
                type="text"
                placeholder="Filter projects (press /)..."
                value={searchTerm}
                onChange={(e) => {
                  gridFlip.capture();
                  setSearchTerm(e.target.value);
                }}
                className="h-9 w-full rounded-lg border border-[#24262f] bg-[#111216] pl-9 pr-3 font-mono text-xs text-zinc-200 placeholder:text-zinc-500 transition-colors focus:border-indigo-500/60 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 overflow-x-auto rounded-lg border border-[#24262f] bg-[#111216] p-1 font-mono text-xs">
              {[
                { key: "All", label: "All" },
                { key: "NeedsAttention", label: "Needs attention" },
                { key: "Deployed", label: "Deployed" },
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
                      className="pointer-events-none absolute inset-0 rounded-md bg-[#22242e]"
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
              className="h-9 rounded-lg border border-[#24262f] bg-[#111216] px-3 font-mono text-xs text-zinc-200 transition-colors focus:border-indigo-500/60 focus:outline-none"
            >
              <option value="updated">Sort: Recently updated</option>
              <option value="name">Sort: Name (A–Z)</option>
              <option value="status">Sort: Attention first</option>
            </select>

            <span className="rounded-md border border-[#24262f] bg-[#111216] px-2.5 py-1.5 font-mono text-xs text-zinc-400 tabular-nums">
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
              className="flex flex-col overflow-hidden rounded-xl border border-[#24262f] bg-[#111216]"
            >
              <div className="flex items-center justify-between border-b border-[#1e2029] bg-[#14151b] px-4 py-2.5 font-mono text-[11px] text-zinc-400 lg:hidden">
                <span>Deployment</span>
                <span>Status &amp; Workspace</span>
              </div>
              <div
                data-testid="projects-table-header"
                className={`hidden border-b border-[#1e2029] bg-[#14151b] px-4 py-2.5 font-mono text-[11px] text-zinc-400 lg:grid lg:items-center ${PROJECT_LIST_DESKTOP_COLS}`}
              >
                <span>Deployment &amp; Repository</span>
                <span>Endpoint</span>
                <span>Last Updated</span>
                <span className="text-right">Status &amp; Open</span>
              </div>
              <div
                role="listbox"
                aria-label="Projects"
                className="divide-y divide-[#1e2029]"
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
              <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-[#1e2029] bg-[#0e0f13]/70 px-4 py-2.5 font-mono text-[11px] text-zinc-500">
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
              <div className="xl:sticky xl:top-16">
                <ProjectInspector
                  project={selectedProject}
                  onRedeploy={handleRedeployProject}
                  onRequestDelete={setProjectPendingDelete}
                  isRedeploying={redeployingId === selectedProject.id}
                  isDeleting={deletingId === selectedProject.id}
                />
              </div>
            </div>
          </div>
        )}

        {/* Empty State: Zero Projects */}
        {!isLoading && !loadError && projects.length === 0 && (
          <EmptyState
            illustration={<AstScannerGraphic />}
            title="Deploy your first repository"
            description="Connect GitHub or pick a 1-click demo repository to watch AgentCloud scan your stack, build in an isolated sandbox, and launch a verified HTTPS endpoint."
            action={
              <Link
                href="/projects/new"
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-indigo-400/30 bg-indigo-500 px-4 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition-[color,background-color,transform] duration-150 hover:bg-indigo-400 active:scale-[0.97]"
              >
                <Plus className="h-4 w-4" />
                <span>Deploy your first repo</span>
              </Link>
            }
          />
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
        description="This permanently tears down any running container, removes encrypted environment secrets, and deletes deployment history for this project."
        confirmLabel={
          deletingId ? "Deleting Project..." : "Delete Project & Container"
        }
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
