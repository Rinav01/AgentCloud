"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion, useReducedMotion } from "motion/react";
import {
  FolderGit2,
  Plus,
  ArrowUpRight,
  ArrowRight,
  ShieldCheck,
  Clock,
  AlertTriangle,
  Sparkles,
  Search,
  RefreshCw,
  Trash2,
  ExternalLink,
  HeartPulse,
  Network,
  Terminal,
  RotateCw,
} from "lucide-react";
import Navbar from "@/components/layout/Navbar";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import GettingStartedCard from "@/components/onboarding/GettingStartedCard";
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

const statusStyles: Record<
  string,
  { bg: string; text: string; border: string; dot: string }
> = {
  Deployed: {
    bg: "bg-emerald-500/10",
    text: "text-emerald-400",
    border: "border-emerald-500/25",
    dot: "bg-emerald-400 shadow-[0_0_8px_#34d399]",
  },
  Processing: {
    bg: "bg-indigo-500/10",
    text: "text-indigo-300",
    border: "border-indigo-500/25",
    dot: "bg-indigo-400 shadow-[0_0_8px_#818cf8]",
  },
  Pending: {
    bg: "bg-blue-500/10",
    text: "text-blue-300",
    border: "border-blue-500/25",
    dot: "bg-blue-400 shadow-[0_0_8px_#60a5fa]",
  },
  Failed: {
    bg: "bg-rose-500/10",
    text: "text-rose-400",
    border: "border-rose-500/25",
    dot: "bg-rose-400 shadow-[0_0_8px_#f87171]",
  },
};

function ProjectStatusGlyph({ status }: { status: Project["status"] }) {
  const prefersReduced = useReducedMotion();

  if (status === "Deployed") {
    return (
      <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10">
        <svg viewBox="0 0 28 28" className="h-6 w-6" fill="none">
          <motion.path
            d="M 3 15 H 8 L 11 8 L 15 20 L 18 12 L 21 15 H 25"
            stroke="#34d399"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={prefersReduced ? false : { pathLength: 0.25 }}
            animate={
              prefersReduced
                ? { pathLength: 1 }
                : { pathLength: [0.2, 1], opacity: [0.65, 1, 0.85] }
            }
            transition={{ duration: 1.8, repeat: Infinity, ease: "easeOut" }}
          />
        </svg>
      </div>
    );
  }

  if (status === "Failed") {
    return (
      <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10">
        <svg viewBox="0 0 28 28" className="h-6 w-6" fill="none">
          <circle cx="14" cy="14" r="9" stroke="#fb7185" strokeWidth="1.6" />
          <line
            x1="14"
            y1="9.5"
            x2="14"
            y2="15"
            stroke="#fda4af"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="14" cy="18.5" r="1.2" fill="#fda4af" />
        </svg>
      </div>
    );
  }

  return (
    <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-500/10">
      <svg viewBox="0 0 28 28" className="h-6 w-6" fill="none">
        <circle
          cx="14"
          cy="14"
          r="9"
          stroke="#27272a"
          strokeWidth="1.8"
        />
        <motion.circle
          cx="14"
          cy="14"
          r="9"
          stroke="#818cf8"
          strokeWidth="1.8"
          strokeDasharray="18 38"
          animate={prefersReduced ? {} : { rotate: 360 }}
          transition={{ duration: 2.4, repeat: Infinity, ease: "linear" }}
          style={{ originX: "14px", originY: "14px" }}
        />
        <circle cx="14" cy="14" r="2.5" fill="#60a5fa" />
      </svg>
    </div>
  );
}

function SemiCircleGauge({
  value,
  label,
  detail,
}: {
  value: number;
  label: string;
  detail: string;
}) {
  const progress = Math.max(0, Math.min(100, value));

  return (
    <div className="flex flex-col items-center justify-center">
      <div className="relative w-full max-w-[260px]">
        <svg
          viewBox="0 0 200 120"
          className="w-full overflow-visible"
          role="img"
          aria-label={`${label}: ${progress}%`}
        >
          <defs>
            <linearGradient
              id="dashboardGauge"
              x1="0%"
              y1="0%"
              x2="100%"
              y2="0%"
            >
              <stop offset="0%" stopColor="#34d399" />
              <stop offset="100%" stopColor="#10b981" />
            </linearGradient>
            <filter id="dashboardGlow">
              <feGaussianBlur stdDeviation="3" result="glow" />
              <feComposite in="SourceGraphic" in2="glow" operator="over" />
            </filter>
          </defs>

          <path
            d="M 20 105 A 80 80 0 0 1 180 105"
            fill="none"
            stroke="#27272a"
            strokeWidth="12"
            strokeLinecap="round"
          />

          <path
            d="M 20 105 A 80 80 0 0 1 180 105"
            fill="none"
            stroke="url(#dashboardGauge)"
            strokeWidth="12"
            strokeLinecap="round"
            strokeDasharray="251.3"
            strokeDashoffset={251.3 - (progress / 100) * 251.3}
            className="transition-all duration-1000 ease-out"
            filter={progress > 0 ? "url(#dashboardGlow)" : undefined}
          />
        </svg>

        <div className="absolute inset-x-0 bottom-1 flex flex-col items-center justify-center text-center">
          <span className="font-heading text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
            {progress}%
          </span>
          <span className="mt-0.5 font-mono text-[11px] uppercase tracking-wider text-zinc-400">
            {label}
          </span>
        </div>
      </div>

      <p className="mt-3 text-center font-mono text-xs text-zinc-400">
        {detail}
      </p>
    </div>
  );
}

function StatCard({
  label,
  value,
  description,
  accent,
  icon,
  loading = false,
}: {
  label: string;
  value: number | string;
  description: string;
  accent: string;
  icon: React.ReactNode;
  loading?: boolean;
}) {
  return (
    <div className="group relative overflow-hidden rounded-xl border border-[#24262f] bg-[#111216] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-all duration-300 hover:border-[#3b3e4c] sm:p-5">
      <div className="relative flex items-center justify-between">
        <span className="font-mono text-xs uppercase tracking-wider text-zinc-400">
          {label}
        </span>
        <span className="text-zinc-500 transition-colors group-hover:text-zinc-300">
          {icon}
        </span>
      </div>

      <div
        className={`relative mt-3 font-heading text-2xl font-extrabold tracking-tight tabular-nums sm:text-3xl ${accent}`}
      >
        {loading ? (
          <span className="inline-block h-8 w-12 animate-pulse rounded bg-zinc-800" />
        ) : (
          value
        )}
      </div>

      <p className="relative mt-1.5 text-xs text-zinc-500">{description}</p>
    </div>
  );
}

function ProjectCard({
  project,
  onRequestDelete,
  onRedeploy,
  isDeleting = false,
  isRedeploying = false,
  cardRef,
  staggerIndex,
}: {
  project: Project;
  onRequestDelete: (project: Project) => void;
  onRedeploy: (project: Project) => void;
  isDeleting?: boolean;
  isRedeploying?: boolean;
  cardRef?: (el: HTMLElement | null) => void;
  staggerIndex?: number;
}) {
  const { reducedMotion } = useMotionEngine();
  const elRef = useRef<HTMLDivElement | null>(null);
  const hasEnteredRef = useRef(false);

  useLayoutEffect(() => {
    if (hasEnteredRef.current) return;
    hasEnteredRef.current = true;
    if (staggerIndex === undefined || staggerIndex >= 9) return;

    const el = elRef.current;
    animateElement(
      el,
      [
        { opacity: 0, transform: "translate3d(0, 8px, 0)" },
        { opacity: 1, transform: "translate3d(0, 0, 0)" },
      ],
      {
        duration: 180,
        delay: staggerIndex * 25,
        easing: EASE_OUT_EXPO,
        fill: "backwards",
        channel: "card-enter",
        reducedMotion,
      }
    );

    return () => cancelElementAnimations(el, "card-enter");
  }, [reducedMotion, staggerIndex]);

  const setRefs = (node: HTMLDivElement | null) => {
    elRef.current = node;
    cardRef?.(node);
  };

  const style = statusStyles[project.status] || statusStyles.Processing;
  const stateDescriptor = project.state
    ? describeDeploymentState(project.state)
    : null;
  const projectHref = `/projects/${project.deployment_id || project.id}`;
  const logsHref = `/projects/${project.deployment_id || project.id}/deploy`;

  return (
    <div
      ref={setRefs}
      className="group relative flex min-h-[224px] flex-col justify-between overflow-hidden rounded-xl border border-[#24262f] bg-[#111216] p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-all duration-300 hover:-translate-y-0.5 hover:border-[#3b3e4c] hover:bg-[#15161c] sm:p-6"
    >
      <div>
        <div className="flex items-center justify-between gap-3">
          <ProjectStatusGlyph status={project.status} />

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[11px] font-medium ${style.border} ${style.bg} ${style.text}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
            {project.status}
          </span>
        </div>

        <Link href={projectHref} className="block mt-4">
          <h3 className="truncate font-heading text-lg font-bold tracking-tight text-white transition-colors group-hover:text-zinc-200">
            {project.name}
          </h3>
        </Link>

        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-zinc-400">
          {stateDescriptor && project.status !== "Deployed"
            ? stateDescriptor.headline
            : project.description}
        </p>

        <div className="mt-3.5 flex flex-wrap items-center gap-2 font-mono text-[11px]">
          <span
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 ${
              project.status === "Deployed"
                ? "border-emerald-500/25 bg-emerald-950/30 text-emerald-300"
                : project.status === "Failed"
                  ? "border-rose-500/25 bg-rose-950/30 text-rose-300"
                  : "border-zinc-800 bg-zinc-900 text-zinc-300"
            }`}
          >
            <HeartPulse className="h-3 w-3 shrink-0" />
            <span>
              {project.status === "Deployed"
                ? "HTTP 2xx Verified"
                : stateDescriptor
                  ? stateDescriptor.badgeLabel
                  : "In Progress"}
            </span>
          </span>

          {project.url && project.status === "Deployed" && (
            <a
              href={project.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-zinc-200 transition-colors hover:border-emerald-500/40 hover:text-emerald-300"
            >
              <span className="max-w-[145px] truncate">
                {project.url.replace(/^https?:\/\//, "")}
              </span>
              <ExternalLink className="h-3 w-3 shrink-0" />
            </a>
          )}
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 pt-3.5 font-mono text-xs">
        <span className="truncate text-zinc-500">
          Updated {project.updated}
        </span>
        <div className="flex shrink-0 items-center gap-2">
          {project.deployment_id && (
            <>
              <Link
                href={logsHref}
                aria-label={`Logs for ${project.name}`}
                title="View pipeline & runtime logs"
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
              >
                <Terminal className="h-3 w-3" />
                <span>Logs</span>
              </Link>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRedeploy(project);
                }}
                disabled={isRedeploying}
                aria-label={`Redeploy ${project.name}`}
                title="Rebuild and redeploy"
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-300 transition-colors hover:border-indigo-500/40 hover:text-indigo-200 disabled:opacity-50 cursor-pointer"
              >
                <RotateCw className={`h-3 w-3 ${isRedeploying ? "animate-spin" : ""}`} />
                <span className="hidden xl:inline">{isRedeploying ? "..." : "Redeploy"}</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRequestDelete(project);
            }}
            disabled={isDeleting}
            aria-label={`Delete ${project.name}`}
            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/20 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-400 transition-colors hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
          >
            <Trash2 className="h-3 w-3" />
            <span>{isDeleting ? "Deleting..." : "Delete"}</span>
          </button>
          <Link
            href={projectHref}
            className="inline-flex items-center gap-1 font-semibold text-zinc-200 transition-colors group-hover:text-white"
          >
            <span>Open</span>
            <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </Link>
        </div>
      </div>
    </div>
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
  const [projectPendingDelete, setProjectPendingDelete] =
    useState<Project | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [redeployingId, setRedeployingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const filterFlip = useFlipShared(selectedStatus);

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
      if (prefs.projects_sort === "name" || prefs.projects_sort === "status" || prefs.projects_sort === "updated") {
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
        description: "Fresh sandbox build queued. Previous live container stays protected until health passes.",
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
        description: "Containers, ingress routes, and encrypted secrets were removed.",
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

  useEffect(() => {
    const t = setTimeout(() => {
      void loadProjects();
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const stats = useMemo(() => {
    const total = projects.length;
    const deployed = projects.filter((p) => p.status === "Deployed").length;
    const processing = projects.filter(
      (p) => p.status === "Processing" || p.status === "Pending"
    ).length;
    const failed = projects.filter((p) => p.status === "Failed").length;
    const rate = total > 0 ? Math.round((deployed / total) * 100) : 0;

    return { total, deployed, processing, failed, rate };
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

  return (
    <main id="main-content" className="relative min-h-screen bg-[#09090b] text-zinc-100 selection:bg-zinc-800 selection:text-white">
      <Navbar />

      <div className="relative z-10 mx-auto max-w-[1440px] px-4 pb-20 sm:px-6">
        {/* 1. Hero Header Section */}
        <section className="flex flex-col justify-between gap-5 pb-8 pt-8 sm:pt-12 lg:flex-row lg:items-end">
          <div className="max-w-2xl">
            <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900/80 px-3.5 py-1 font-mono text-[11px] uppercase tracking-wider text-zinc-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
              Autonomous Deployment Control Centre
            </div>

            <h1 className="font-heading text-3xl font-extrabold tracking-tight text-white sm:text-5xl">
              PROJECTS &amp; DEPLOYMENTS.
            </h1>

            <p className="mt-2.5 text-xs leading-relaxed text-zinc-400 sm:text-base">
              Deploy any repository with static AST checks, isolated 512 MB sandboxes, autonomous AI repair, and real HTTP 2xx verification.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadProjects()}
              disabled={isLoading}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-zinc-800 bg-[#121215] px-4 py-2.5 font-mono text-xs font-medium text-zinc-300 transition-all hover:border-zinc-700 hover:text-white disabled:opacity-50 cursor-pointer"
              title="Refresh projects list"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>

            <Link
              href="/projects/new"
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-indigo-400/30 bg-indigo-500 px-5 py-2.5 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition-colors hover:bg-indigo-400 active:scale-[0.99]"
            >
              <Plus className="h-4 w-4" />
              <span>New Project</span>
            </Link>
          </div>
        </section>

        {/* 2. Responsive Stat Cards Grid */}
        <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <StatCard
            label="Total projects"
            value={stats.total}
            description="In your workspace"
            accent="text-white"
            icon={<FolderGit2 className="h-4 w-4" />}
            loading={isLoading}
          />
          <StatCard
            label="Live & Healthy"
            value={stats.deployed}
            description="HTTP 2xx verified"
            accent="text-emerald-400"
            icon={<ShieldCheck className="h-4 w-4 text-emerald-400" />}
            loading={isLoading}
          />
          <StatCard
            label="In progress"
            value={stats.processing}
            description="Scanning or building"
            accent="text-indigo-400"
            icon={<Clock className="h-4 w-4 text-indigo-400" />}
            loading={isLoading}
          />
          <StatCard
            label="Needs attention"
            value={stats.failed}
            description="Halted or awaiting fix"
            accent="text-rose-400"
            icon={<AlertTriangle className="h-4 w-4 text-rose-400" />}
            loading={isLoading}
          />
        </section>

        {/* 3. Bento Overview & Quick Actions */}
        <section className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="flex flex-col justify-between rounded-2xl border border-zinc-800 bg-[#121215] p-5 sm:p-6 lg:col-span-7">
            <div>
              <p className="font-mono text-xs uppercase tracking-wider text-zinc-400">
                Fleet Health
              </p>
              <h2 className="mt-1 font-heading text-lg font-bold tracking-tight text-white sm:text-xl">
                Live deployment readiness
              </h2>
            </div>

            <div className="my-6 grid grid-cols-1 items-center gap-6 md:grid-cols-2">
              <SemiCircleGauge
                value={stats.rate}
                label="Live Ratio"
                detail={
                  stats.total > 0
                    ? `${stats.deployed} of ${stats.total} projects verified live`
                    : "Deploy a repository to track live health"
                }
              />

              <div className="space-y-4">
                <div>
                  <div className="flex items-center justify-between font-mono text-xs">
                    <span className="inline-flex items-center gap-2 text-zinc-300">
                      <span className="h-2 w-2 rounded-full bg-emerald-400" />
                      Live in production
                    </span>
                    <span className="font-bold text-white">
                      {stats.deployed}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-zinc-800">
                    <div
                      className="h-full rounded-full bg-emerald-400 transition-all duration-700"
                      style={{
                        width: `${
                          stats.total > 0
                            ? (stats.deployed / stats.total) * 100
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between font-mono text-xs">
                    <span className="inline-flex items-center gap-2 text-zinc-300">
                      <span className="h-2 w-2 rounded-full bg-indigo-400" />
                      Building or healing
                    </span>
                    <span className="font-bold text-white">
                      {stats.processing}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-zinc-800">
                    <div
                      className="h-full rounded-full bg-indigo-400 transition-all duration-700"
                      style={{
                        width: `${
                          stats.total > 0
                            ? (stats.processing / stats.total) * 100
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between font-mono text-xs">
                    <span className="inline-flex items-center gap-2 text-zinc-300">
                      <span className="h-2 w-2 rounded-full bg-rose-400" />
                      Needs attention
                    </span>
                    <span className="font-bold text-white">{stats.failed}</span>
                  </div>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-zinc-800">
                    <div
                      className="h-full rounded-full bg-rose-400 transition-all duration-700"
                      style={{
                        width: `${
                          stats.total > 0
                            ? (stats.failed / stats.total) * 100
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>

            <p className="border-t border-zinc-800/80 pt-3.5 text-xs text-zinc-500">
              Deployments are marked Live only after passing container startup and HTTP 2xx probes.
            </p>
          </div>

          <div className="flex flex-col justify-between rounded-2xl border border-zinc-800 bg-[#121215] p-5 sm:p-6 lg:col-span-5">
            <div>
              <p className="font-mono text-xs uppercase tracking-wider text-zinc-400">
                Quick Actions
              </p>
              <h2 className="mt-1 font-heading text-lg font-bold tracking-tight text-white sm:text-xl">
                What would you like to do?
              </h2>
              <p className="mt-1 text-xs text-zinc-400">
                Launch a new repository or inspect the live service bus.
              </p>
            </div>

            <div className="my-5 space-y-3">
              <Link
                href="/projects/new"
                className="group flex items-center justify-between rounded-xl border border-zinc-800 bg-[#0d0d10] p-4 transition-all hover:border-emerald-500/40 hover:bg-[#15151a]"
              >
                <div className="flex items-center gap-3.5">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                    <Plus className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      Deploy a repository
                    </h3>
                    <p className="text-xs text-zinc-400">
                      GitHub App, public Git URL, or 1-click demo repo
                    </p>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-zinc-500 transition-transform group-hover:translate-x-1 group-hover:text-white" />
              </Link>

              <Link
                href="/services"
                className="group flex items-center justify-between rounded-xl border border-zinc-800 bg-[#0d0d10] p-4 transition-all hover:border-zinc-700 hover:bg-[#15151a]"
              >
                <div className="flex items-center gap-3.5">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-indigo-300">
                    <Network className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      Interactive Service Map
                    </h3>
                    <p className="text-xs text-zinc-400">
                      Explore AST scanner, sandbox &amp; AI repair engines
                    </p>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-zinc-500 transition-transform group-hover:translate-x-1 group-hover:text-white" />
              </Link>

              <Link
                href="/features"
                className="group flex items-center justify-between rounded-xl border border-zinc-800 bg-[#0d0d10] p-3.5 transition-all hover:border-zinc-700 hover:bg-[#15151a]"
              >
                <div className="flex items-center gap-3.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-300">
                    <Sparkles className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="text-xs font-semibold text-white">
                      Platform Capabilities
                    </h3>
                    <p className="text-[11px] text-zinc-500">
                      Architecture deep dive &amp; security guarantees
                    </p>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-zinc-500 transition-transform group-hover:translate-x-1 group-hover:text-white" />
              </Link>
            </div>
          </div>
        </section>

        {/* 4. Projects Catalog Grid */}
        <section className="mt-10 space-y-5">
          <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
            <div>
              <p className="font-mono text-xs uppercase tracking-wider text-zinc-400">
                Your Workspace
              </p>
              <h2 className="mt-1 font-heading text-2xl font-bold tracking-tight text-white">
                Recent projects
              </h2>
            </div>

            <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
              <div className="relative w-full sm:w-60">
                <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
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
                  className="h-9 w-full rounded-xl border border-zinc-800 bg-[#121215] pl-9 pr-3 font-mono text-xs text-zinc-200 placeholder:text-zinc-500 focus:border-zinc-700 focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1 overflow-x-auto rounded-xl border border-zinc-800 bg-[#121215] p-1 font-mono text-xs">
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
                    className={`relative shrink-0 rounded-lg px-3 py-1.5 transition-colors cursor-pointer ${
                      selectedStatus === opt.key
                        ? "font-bold text-white"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {selectedStatus === opt.key && (
                      <span
                        ref={filterFlip.indicatorRef}
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 rounded-lg bg-zinc-800 shadow-sm"
                      />
                    )}
                    <span className="relative z-10">{opt.label}</span>
                  </button>
                ))}
              </div>

              <select
                aria-label="Sort projects"
                value={sortBy}
                onChange={(e) =>
                  handleSortChange(e.target.value as "updated" | "name" | "status")
                }
                className="h-9 rounded-xl border border-zinc-800 bg-[#121215] px-3 font-mono text-xs text-zinc-200 focus:border-zinc-700 focus:outline-none"
              >
                <option value="updated">Sort: Recently updated</option>
                <option value="name">Sort: Name (A–Z)</option>
                <option value="status">Sort: Attention first</option>
              </select>

              <span className="self-start rounded-full border border-zinc-800 bg-[#121215] px-3.5 py-1.5 font-mono text-xs text-zinc-400 sm:self-auto">
                {filteredProjects.length}{" "}
                {filteredProjects.length === 1 ? "project" : "projects"}
              </span>
            </div>
          </div>

          <CollapseReveal isOpen={!isLoading && !onboardingDismissed && !loadError}>
            <GettingStartedCard
              projects={projects}
              githubConnected={projects.some((p) => Boolean(p.repo))}
              onDismiss={handleDismissOnboarding}
            />
          </CollapseReveal>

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
              <button
                type="button"
                onClick={() => void loadProjects()}
                className="rounded-lg border border-rose-500/40 bg-rose-500/20 px-3 py-1 font-semibold text-rose-100 hover:bg-rose-500/30 cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {deleteError && (
            <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 px-4 py-3 font-mono text-xs text-rose-400">
              {deleteError}
            </div>
          )}

          {!isLoading && filteredProjects.length > 0 && (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {filteredProjects.map((project, index) => (
                <ProjectCard
                  key={project.id}
                  project={project}
                  cardRef={gridFlip.register(project.id)}
                  staggerIndex={index}
                  onRequestDelete={setProjectPendingDelete}
                  onRedeploy={handleRedeployProject}
                  isDeleting={deletingId === project.id}
                  isRedeploying={redeployingId === project.id}
                />
              ))}
            </div>
          )}

          {/* Animated SVG Empty Workspace State */}
          {!isLoading && !loadError && projects.length === 0 && (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 bg-[#121215]/60 px-6 py-12 text-center">
              <div className="w-full max-w-[260px] rounded-xl border border-zinc-800/80 bg-[#09090b] px-3 py-1">
                <AstScannerGraphic />
              </div>
              <h3 className="mt-5 font-heading text-lg font-bold text-white">
                Deploy your first repository
              </h3>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-zinc-400">
                Connect GitHub or pick a 1-click demo repository to watch AgentCloud scan your stack, build in an isolated sandbox, and launch a verified HTTPS endpoint.
              </p>
              <Link
                href="/projects/new"
                className="mt-5 inline-flex items-center gap-2 rounded-lg border border-indigo-400/30 bg-indigo-500 px-5 py-2.5 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition-colors hover:bg-indigo-400 active:scale-[0.99]"
              >
                <Plus className="h-4 w-4" />
                <span>Deploy your first repo</span>
              </Link>
            </div>
          )}

          {!isLoading && projects.length > 0 && filteredProjects.length === 0 && (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-zinc-800 bg-[#121215] px-6 py-14 text-center">
              <p className="font-mono text-sm text-zinc-300">
                No projects match your current filter.
              </p>
              <button
                type="button"
                onClick={() => {
                  gridFlip.capture();
                  setSelectedStatus("All");
                  setSearchTerm("");
                }}
                className="mt-4 inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-800 px-3.5 py-1.5 font-mono text-xs text-zinc-200 transition-colors hover:bg-zinc-700 hover:text-white cursor-pointer"
              >
                Reset filters
              </button>
            </div>
          )}
        </section>

        {/* Bottom Workflow Banner */}
        <section className="mt-12 overflow-hidden rounded-2xl border border-zinc-800 bg-[#121215] p-6 sm:p-8">
          <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
            <div>
              <p className="font-mono text-xs uppercase tracking-widest text-zinc-400">
                The AgentCloud Pipeline
              </p>
              <h2 className="mt-1.5 font-heading text-xl font-bold tracking-tight text-white sm:text-2xl">
                Scan. Sandbox. Self-Heal. Go Live.
              </h2>
              <p className="mt-1.5 max-w-xl text-xs leading-relaxed text-zinc-400 sm:text-sm">
                Every repository goes through a 7-item readiness check and real HTTP 2xx container verification before receiving live traffic.
              </p>
            </div>

            <Link
              href="/projects/new"
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-xs font-semibold text-black shadow-sm transition-all hover:bg-zinc-200 sm:text-sm"
            >
              <span>Start New Deployment</span>
              <ArrowUpRight className="h-4 w-4" />
            </Link>
          </div>
        </section>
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
    </main>
  );
}
