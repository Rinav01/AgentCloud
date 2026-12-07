"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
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
} from "lucide-react";
import Navbar from "@/components/layout/Navbar";
import { Project } from "@/lib/api/types";
import { projectsApi } from "@/lib/api/projectsApi";

type ProjectStatus = "Deployed" | "Processing" | "Failed" | "Pending";

const statusStyles: Record<string, { bg: string; text: string; border: string; dot: string }> = {
  Deployed: {
    bg: "bg-emerald-500/10",
    text: "text-emerald-400",
    border: "border-emerald-500/20",
    dot: "bg-emerald-400 shadow-[0_0_8px_#34d399]",
  },
  Processing: {
    bg: "bg-indigo-500/10",
    text: "text-indigo-400",
    border: "border-indigo-500/20",
    dot: "bg-indigo-400 shadow-[0_0_8px_#818cf8]",
  },
  Pending: {
    bg: "bg-indigo-500/10",
    text: "text-indigo-400",
    border: "border-indigo-500/20",
    dot: "bg-indigo-400 shadow-[0_0_8px_#818cf8]",
  },
  Failed: {
    bg: "bg-rose-500/10",
    text: "text-rose-400",
    border: "border-rose-500/20",
    dot: "bg-rose-400 shadow-[0_0_8px_#f87171]",
  },
};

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
      <div className="relative w-full max-w-[280px]">
        <svg
          viewBox="0 0 200 120"
          className="w-full overflow-visible"
          role="img"
          aria-label={`${label}: ${progress}%`}
        >
          <defs>
            <linearGradient id="dashboardGauge" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#34d399" />
              <stop offset="100%" stopColor="#10b981" />
            </linearGradient>
            <filter id="dashboardGlow">
              <feGaussianBlur stdDeviation="3" result="glow" />
              <feComposite in="SourceGraphic" in2="glow" operator="over" />
            </filter>
          </defs>

          {/* Background track (semi-circle) */}
          <path
            d="M 20 105 A 80 80 0 0 1 180 105"
            fill="none"
            stroke="#27272a"
            strokeWidth="12"
            strokeLinecap="round"
          />

          {/* Value arc */}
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

        {/* Center Readout */}
        <div className="absolute inset-x-0 bottom-1 flex flex-col items-center justify-center text-center">
          <span className="font-heading text-4xl font-extrabold tracking-tight text-white">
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
    <div className="group relative overflow-hidden rounded-2xl border border-zinc-800 bg-[#121215] p-5 transition-all duration-300 hover:border-zinc-700 sm:p-6">
      <div className="relative flex items-center justify-between">
        <span className="font-mono text-xs uppercase tracking-wider text-zinc-400">
          {label}
        </span>
        <span className="text-zinc-500 group-hover:text-zinc-300 transition-colors">
          {icon}
        </span>
      </div>

      <div className={`relative mt-4 font-heading text-3xl font-extrabold tracking-tight ${accent}`}>
        {loading ? (
          <span className="inline-block h-8 w-12 animate-pulse rounded bg-zinc-800" />
        ) : (
          value
        )}
      </div>

      <p className="relative mt-2 text-xs text-zinc-500">
        {description}
      </p>
    </div>
  );
}

function ProjectCard({
  project,
  onDelete,
  isDeleting = false,
}: {
  project: Project;
  onDelete: (project: Project) => void;
  isDeleting?: boolean;
}) {
  const style = statusStyles[project.status] || statusStyles.Processing;

  return (
    <div className="group relative flex min-h-[220px] flex-col justify-between overflow-hidden rounded-2xl border border-zinc-800 bg-[#121215] p-6 transition-all duration-300 hover:border-zinc-700 hover:bg-[#16161a]">
      <div>
        <div className="flex items-center justify-between gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-300 font-mono text-sm">
            ◈
          </div>

          <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[11px] font-medium ${style.border} ${style.bg} ${style.text}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
            {project.status}
          </span>
        </div>

        <h3 className="mt-5 font-heading text-lg font-bold tracking-tight text-white group-hover:text-zinc-200 transition-colors">
          {project.name}
        </h3>

        <p className="mt-1.5 text-xs leading-relaxed text-zinc-400 line-clamp-2">
          {project.description}
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] font-mono">
          <span
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 border ${
              project.status === "Deployed"
                ? "border-emerald-500/25 bg-emerald-950/30 text-emerald-300"
                : project.status === "Failed"
                ? "border-rose-500/25 bg-rose-950/30 text-rose-300"
                : "border-zinc-800 bg-zinc-900 text-zinc-400"
            }`}
          >
            <HeartPulse className="h-3 w-3" />
            {project.status === "Deployed"
              ? "Health 2xx Verified"
              : project.status === "Failed"
              ? "Auto-Remediation"
              : project.state || "Provisioning"}
          </span>

          {project.url && project.status === "Deployed" && (
            <a
              href={project.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-zinc-200 hover:border-emerald-500/40 hover:text-emerald-300"
            >
              <span className="max-w-[140px] truncate">{project.url.replace(/^https?:\/\//, "")}</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      </div>

      <div className="mt-6 flex items-center justify-between gap-2 border-t border-zinc-800/80 pt-4 font-mono text-xs">
        <span className="truncate text-zinc-500">Updated {project.updated}</span>
        <div className="flex shrink-0 items-center gap-3">
          <button
            type="button"
            onClick={() => onDelete(project)}
            disabled={isDeleting}
            aria-label={`Delete ${project.name}`}
            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/20 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-400 transition-colors hover:bg-rose-500/20 disabled:opacity-50"
          >
            <Trash2 className="h-3 w-3" />
            <span>{isDeleting ? "Deleting..." : "Delete"}</span>
          </button>
          <Link
            href={`/projects/${project.deployment_id || project.id}`}
            className="inline-flex items-center gap-1 text-zinc-300 transition-colors group-hover:text-white"
          >
            <span>Open project</span>
            <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function ProjectsPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedStatus, setSelectedStatus] = useState<string>("All");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const loadProjects = async () => {
    setIsLoading(true);
    try {
      const list = await projectsApi.list();
      setProjects(list || []);
    } catch {
      setProjects([]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleDeleteProject = async (project: Project) => {
    setDeletingId(project.id);
    setDeleteError(null);
    try {
      await projectsApi.delete(project.id, project.deployment_id);
      setProjects((prev) => prev.filter((p) => p.id !== project.id));
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : `Failed to delete ${project.name}`
      );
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
    const processing = projects.filter((p) => p.status === "Processing" || p.status === "Pending").length;
    const failed = projects.filter((p) => p.status === "Failed").length;
    const rate = total > 0 ? Math.round((deployed / total) * 100) : 0;

    return { total, deployed, processing, failed, rate };
  }, [projects]);

  const filteredProjects = useMemo(() => {
    return projects.filter((p) => {
      const matchesSearch =
        p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        p.description.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (p.repo && p.repo.toLowerCase().includes(searchTerm.toLowerCase()));
      const matchesStatus =
        selectedStatus === "All" || p.status === selectedStatus;
      return matchesSearch && matchesStatus;
    });
  }, [projects, searchTerm, selectedStatus]);

  return (
    <main className="relative min-h-screen bg-[#09090b] text-zinc-100 selection:bg-zinc-800 selection:text-white">
      <div className="relative z-10 mx-auto max-w-[1380px] px-5 pb-20 sm:px-8 lg:px-12">
        <Navbar />

        {/* 1. Header Section */}
        <section className="flex flex-col justify-between gap-6 pb-10 pt-12 sm:pt-16 lg:flex-row lg:items-end">
          <div className="max-w-2xl">
            <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900/80 px-3.5 py-1.5 font-mono text-xs uppercase tracking-wider text-zinc-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
              Your Control Centre
            </div>

            <h1 className="font-heading text-4xl font-extrabold tracking-tight text-white sm:text-5xl">
              PROJECTS &amp; DEPLOYMENTS.
            </h1>

            <p className="mt-3 text-sm leading-relaxed text-zinc-400 sm:text-base">
              Manage live repositories, track continuous AST scan readiness, and observe containerized runtime instances.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => loadProjects()}
              disabled={isLoading}
              className="inline-flex items-center gap-2 rounded-xl border border-zinc-800 bg-[#121215] px-4 py-3 text-xs font-mono font-medium text-zinc-300 transition-all hover:border-zinc-700 hover:text-white disabled:opacity-50"
              title="Refresh projects list"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>

            <Link
              href="/projects/new"
              className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-xs font-semibold text-black transition-all hover:bg-zinc-200 active:scale-[0.99] shadow-sm"
            >
              <Plus className="h-4 w-4" />
              <span>New Project</span>
            </Link>
          </div>
        </section>

        {/* 2. Stat Cards Grid (4 Columns) */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Total projects"
            value={stats.total}
            description="Projects in your workspace"
            accent="text-white"
            icon={<FolderGit2 className="h-4 w-4" />}
            loading={isLoading}
          />
          <StatCard
            label="Deployed"
            value={stats.deployed}
            description="Successfully deployed projects"
            accent="text-emerald-400"
            icon={<ShieldCheck className="h-4 w-4 text-emerald-400" />}
            loading={isLoading}
          />
          <StatCard
            label="In progress"
            value={stats.processing}
            description="Projects being processed"
            accent="text-indigo-400"
            icon={<Clock className="h-4 w-4 text-indigo-400" />}
            loading={isLoading}
          />
          <StatCard
            label="Failed"
            value={stats.failed}
            description="Projects needing attention"
            accent="text-rose-400"
            icon={<AlertTriangle className="h-4 w-4 text-rose-400" />}
            loading={isLoading}
          />
        </section>

        {/* 3. Middle Section: Deployment Overview & What's Next */}
        <section className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Deployment Analytics with Gauge */}
          <div className="rounded-2xl border border-zinc-800 bg-[#121215] p-6 lg:col-span-7 flex flex-col justify-between">
            <div>
              <p className="font-mono text-xs uppercase tracking-wider text-zinc-400">
                Deployment Analytics
              </p>
              <h2 className="mt-1 font-heading text-xl font-bold tracking-tight text-white">
                Deployment overview
              </h2>
            </div>

            <div className="my-8 grid grid-cols-1 items-center gap-8 md:grid-cols-2">
              <SemiCircleGauge
                value={stats.rate}
                label="Deployed"
                detail={
                  stats.total > 0
                    ? `${stats.deployed} out of ${stats.total} projects deployed`
                    : "No active projects in workspace"
                }
              />

              <div className="space-y-4">
                {/* Deployed */}
                <div>
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="inline-flex items-center gap-2 text-zinc-300">
                      <span className="h-2 w-2 rounded-full bg-emerald-400" />
                      Successfully deployed
                    </span>
                    <span className="font-bold text-white">{stats.deployed}</span>
                  </div>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-zinc-800">
                    <div
                      className="h-full rounded-full bg-emerald-400 transition-all duration-700"
                      style={{ width: `${stats.total > 0 ? (stats.deployed / stats.total) * 100 : 0}%` }}
                    />
                  </div>
                </div>

                {/* Processing */}
                <div>
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="inline-flex items-center gap-2 text-zinc-300">
                      <span className="h-2 w-2 rounded-full bg-indigo-400" />
                      Currently processing
                    </span>
                    <span className="font-bold text-white">{stats.processing}</span>
                  </div>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-zinc-800">
                    <div
                      className="h-full rounded-full bg-indigo-400 transition-all duration-700"
                      style={{ width: `${stats.total > 0 ? (stats.processing / stats.total) * 100 : 0}%` }}
                    />
                  </div>
                </div>

                {/* Failed */}
                <div>
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="inline-flex items-center gap-2 text-zinc-300">
                      <span className="h-2 w-2 rounded-full bg-rose-400" />
                      Needs attention
                    </span>
                    <span className="font-bold text-white">{stats.failed}</span>
                  </div>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-zinc-800">
                    <div
                      className="h-full rounded-full bg-rose-400 transition-all duration-700"
                      style={{ width: `${stats.total > 0 ? (stats.failed / stats.total) * 100 : 0}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>

            <p className="border-t border-zinc-800/80 pt-4 text-xs text-zinc-500">
              Deployment rate represents the percentage of projects currently marked as deployed.
            </p>
          </div>

          {/* Right: Quick Access & Actions */}
          <div className="rounded-2xl border border-zinc-800 bg-[#121215] p-6 lg:col-span-5 flex flex-col justify-between">
            <div>
              <p className="font-mono text-xs uppercase tracking-wider text-zinc-400">
                Quick Access
              </p>
              <h2 className="mt-1 font-heading text-xl font-bold tracking-tight text-white">
                What&apos;s next?
              </h2>
              <p className="mt-1 text-xs text-zinc-400">
                Jump straight into your next development task.
              </p>
            </div>

            <div className="my-6 space-y-3.5">
              <Link
                href="/projects/new"
                className="group flex items-center justify-between rounded-xl border border-zinc-800 bg-[#0d0d10] p-4 transition-all hover:border-zinc-700 hover:bg-[#16161a]"
              >
                <div className="flex items-center gap-3.5">
                  <span className="flex h-10 w-10 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800 text-white">
                    <Plus className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold text-white group-hover:text-zinc-200 transition-colors">
                      Create a project
                    </h3>
                    <p className="text-xs text-zinc-500">
                      Start with a new repository
                    </p>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 text-zinc-500 transition-transform group-hover:translate-x-1 group-hover:text-white" />
              </Link>

              <Link
                href="/features"
                className="group flex items-center justify-between rounded-xl border border-zinc-800 bg-[#0d0d10] p-4 transition-all hover:border-zinc-700 hover:bg-[#16161a]"
              >
                <div className="flex items-center gap-3.5">
                  <span className="flex h-10 w-10 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-300">
                    <Sparkles className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold text-white group-hover:text-zinc-200 transition-colors">
                      Explore AgentCloud
                    </h3>
                    <p className="text-xs text-zinc-500">
                      Learn about the platform &amp; specs
                    </p>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 text-zinc-500 transition-transform group-hover:translate-x-1 group-hover:text-white" />
              </Link>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3 text-center">
              <p className="font-mono text-[11px] text-zinc-400">
                16-state optimistic concurrency engine active
              </p>
            </div>
          </div>
        </section>

        {/* 4. Bottom Section: Recent Projects Grid */}
        <section className="mt-12 space-y-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <p className="font-mono text-xs uppercase tracking-wider text-zinc-400">
                Your Workspace
              </p>
              <h2 className="mt-1 font-heading text-2xl font-bold tracking-tight text-white">
                Recent projects.
              </h2>
              <p className="mt-1 text-xs text-zinc-400">
                Pick up where you left off.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {/* Search Bar */}
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <input
                  type="text"
                  placeholder="Filter projects..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-48 sm:w-60 rounded-xl border border-zinc-800 bg-[#121215] py-1.5 pl-9 pr-3 font-mono text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-zinc-700 focus:outline-none"
                />
              </div>

              {/* Filter Pills */}
              <div className="flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-[#121215] p-1 font-mono text-xs">
                {["All", "Deployed", "Processing", "Failed"].map((status) => (
                  <button
                    key={status}
                    onClick={() => setSelectedStatus(status)}
                    className={`rounded-lg px-3 py-1.5 transition-colors ${
                      selectedStatus === status
                        ? "bg-zinc-800 font-bold text-white"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {status}
                  </button>
                ))}
              </div>

              <span className="rounded-full border border-zinc-800 bg-[#121215] px-3.5 py-1.5 font-mono text-xs text-zinc-400">
                {filteredProjects.length} {filteredProjects.length === 1 ? "project" : "projects"}
              </span>
            </div>
          </div>

          {/* Loading Skeleton */}
          {isLoading && (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="flex min-h-[220px] flex-col justify-between rounded-2xl border border-zinc-800 bg-[#121215] p-6 animate-pulse"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <div className="h-10 w-10 rounded-xl bg-zinc-800" />
                      <div className="h-6 w-20 rounded-full bg-zinc-800" />
                    </div>
                    <div className="mt-5 h-5 w-36 rounded bg-zinc-800" />
                    <div className="mt-3 h-3 w-4/5 rounded bg-zinc-800" />
                    <div className="mt-1.5 h-3 w-3/5 rounded bg-zinc-800" />
                  </div>
                  <div className="mt-6 flex items-center justify-between border-t border-zinc-800/80 pt-4">
                    <div className="h-3 w-20 rounded bg-zinc-800" />
                    <div className="h-3 w-24 rounded bg-zinc-800" />
                  </div>
                </div>
              ))}
            </div>
          )}

          {deleteError && (
            <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 px-4 py-3 font-mono text-xs text-rose-400">
              {deleteError}
            </div>
          )}

          {/* Real Projects Grid */}
          {!isLoading && filteredProjects.length > 0 && (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {filteredProjects.map((project) => (
                <ProjectCard
                  key={project.id}
                  project={project}
                  onDelete={handleDeleteProject}
                  isDeleting={deletingId === project.id}
                />
              ))}
            </div>
          )}

          {/* Clean Empty Workspace State */}
          {!isLoading && projects.length === 0 && (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 bg-[#121215]/50 py-16 px-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-zinc-800 bg-zinc-900 text-zinc-400">
                <FolderGit2 className="h-6 w-6 text-zinc-400" />
              </div>
              <h3 className="mt-4 font-heading text-lg font-bold text-white">
                No projects deployed yet
              </h3>
              <p className="mt-1 max-w-md text-xs leading-relaxed text-zinc-400">
                Connect your GitHub repository or enter a Git repository URL to begin automated AST scanning, containerization, and production deployment.
              </p>
              <Link
                href="/projects/new"
                className="mt-6 inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-xs font-semibold text-black transition-all hover:bg-zinc-200 active:scale-[0.99] shadow-sm"
              >
                <Plus className="h-4 w-4" />
                <span>Create your first project</span>
              </Link>
            </div>
          )}

          {/* Filter Mismatch State */}
          {!isLoading && projects.length > 0 && filteredProjects.length === 0 && (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-zinc-800 bg-[#121215] py-14 px-6 text-center">
              <p className="font-mono text-sm text-zinc-300">
                No projects found matching the filter criteria.
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Try selecting &ldquo;All&rdquo; or clearing your search term.
              </p>
              <button
                onClick={() => {
                  setSelectedStatus("All");
                  setSearchTerm("");
                }}
                className="mt-4 inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-800 px-3.5 py-1.5 font-mono text-xs text-zinc-200 transition-colors hover:bg-zinc-700 hover:text-white"
              >
                Reset filters
              </button>
            </div>
          )}
        </section>

        {/* 5. Bottom Workflow Banner */}
        <section className="mt-14 overflow-hidden rounded-2xl border border-zinc-800 bg-[#121215] p-8 sm:p-10">
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
            <div>
              <p className="font-mono text-xs uppercase tracking-widest text-zinc-400">
                The AgentCloud Workflow
              </p>
              <h2 className="mt-2 font-heading text-2xl font-bold tracking-tight text-white sm:text-3xl">
                Build. Analyze. Deploy.
              </h2>
              <p className="mt-2 max-w-xl text-xs sm:text-sm text-zinc-400 leading-relaxed">
                Bring your repositories into one workspace and take your projects from code to verified production deployment.
              </p>
            </div>

            <div>
              <Link
                href="/projects/new"
                className="inline-flex items-center gap-2 rounded-xl bg-white px-6 py-3.5 text-sm font-semibold text-black transition-all hover:bg-zinc-200 active:scale-[0.99] shadow-sm"
              >
                <span>Get started</span>
                <ArrowUpRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </section>

        {/* Minimal Footer */}
        <footer className="mt-14 flex flex-col items-center justify-between gap-4 border-t border-zinc-800/80 pt-8 sm:flex-row font-mono text-xs text-zinc-500">
          <div className="flex items-center gap-2">
            <span className="font-heading font-bold text-zinc-300">AgentCloud</span>
          </div>
          <div>
            Build. Analyze. Deploy. All in one place.
          </div>
        </footer>
      </div>
    </main>
  );
}
