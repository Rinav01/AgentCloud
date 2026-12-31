"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Search } from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import Button from "@/components/ui/Button";
import { ProjectListRow } from "@/components/projects/ProjectListRow";
import ProjectCardGridSkeleton from "@/components/skeletons/ProjectCardGridSkeleton";
import { Project } from "@/lib/api/types";
import { authApi } from "@/lib/api/authApi";
import { ApiError } from "@/lib/api/client";
import { toFriendlyError } from "@/lib/errors/friendlyError";
import { useProjectsListQuery } from "@/lib/hooks/useDeploymentQueries";
import { useAuth } from "@/context/AuthContext";
import { useWorkspaceStore } from "@/lib/stores/workspaceStore";
import { useHotkeys } from "@/hooks/useHotkeys";

/** Search, filter and sort appear only once the list is long enough to need them. */
const CONTROLS_FROM = 6;

const needsAttention = (p: Project) =>
  p.status === "Failed" ||
  p.state === "AWAITING_SECRETS" ||
  p.state === "AWAITING_APPROVAL" ||
  p.state === "BLOCKED";

const newProjectClass =
  "inline-flex h-9 items-center gap-2 rounded-lg border border-indigo-400/30 bg-indigo-500 px-4 text-xs font-semibold text-white transition-colors hover:bg-indigo-400";

const fieldClass =
  "h-9 rounded-lg border border-line bg-surface px-3 text-xs text-zinc-200 focus:border-indigo-500/60 focus:outline-none";

export default function ProjectsPage() {
  const router = useRouter();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchTerm = useWorkspaceStore((s) => s.projectsSearchTerm);
  const setSearchTerm = useWorkspaceStore((s) => s.setProjectsSearchTerm);
  const [status, setStatus] = useState("All");
  const [sortBy, setSortBy] = useState("updated");

  useHotkeys({ onSearch: () => searchInputRef.current?.focus() });

  // Not remembered on purpose: administrators always start with their own apps.
  const { isAdmin } = useAuth();
  const [wantsEveryone, setWantsEveryone] = useState(false);
  const everyone = isAdmin && wantsEveryone;
  const query = useProjectsListQuery(everyone);
  const projects = query.data ?? [];

  useEffect(() => {
    if (query.error instanceof ApiError && query.error.status === 401) {
      authApi.logout();
      router.push("/login?next=/projects");
    }
  }, [query.error, router]);

  const loadError =
    query.error && !(query.error instanceof ApiError && query.error.status === 401)
      ? toFriendlyError(query.error)
      : null;

  const showControls = projects.length >= CONTROLS_FROM;
  let visible = projects;
  if (showControls) {
    const term = searchTerm.toLowerCase();
    visible = projects.filter(
      (p) =>
        [p.name, p.description, p.repo, p.owner?.name].some((v) => v?.toLowerCase().includes(term)) &&
        (status === "All" || (status === "NeedsAttention" ? needsAttention(p) : p.status === status))
    );
    if (sortBy === "name") visible = [...visible].sort((a, b) => a.name.localeCompare(b.name));
  }

  const isEmpty = !query.isLoading && !loadError && projects.length === 0;

  return (
    <AppShell>
      <div className="mx-auto w-full max-w-4xl space-y-4 px-4 py-6 sm:px-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-heading text-xl font-semibold tracking-tight text-zinc-100 sm:text-2xl">
            Projects
          </h1>
          {!isEmpty && (
            <Link href="/projects/new" className={newProjectClass}>
              <Plus className="h-3.5 w-3.5" />
              <span>New project</span>
            </Link>
          )}
        </header>

        {isAdmin && (
          <div role="group" aria-label="Whose projects" className="flex w-fit gap-1 rounded-lg border border-line bg-surface p-1 text-xs">
            {[
              { label: "Mine", value: false },
              { label: "Everyone", value: true },
            ].map((opt) => (
              <button
                key={opt.label}
                type="button"
                aria-pressed={everyone === opt.value}
                onClick={() => setWantsEveryone(opt.value)}
                className={`rounded-md px-3 py-1 cursor-pointer ${
                  everyone === opt.value ? "bg-line font-semibold text-white" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}

        {showControls && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
              <input
                ref={searchInputRef}
                aria-label="Filter projects"
                type="text"
                placeholder="Search projects"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className={`${fieldClass} w-full pl-9`}
              />
            </div>
            <select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)} className={fieldClass}>
              <option value="All">All statuses</option>
              <option value="NeedsAttention">Needs attention</option>
              <option value="Deployed">Live</option>
              <option value="Processing">Deploying</option>
              <option value="Stopped">Stopped</option>
              <option value="Failed">Failed</option>
            </select>
            <select aria-label="Sort projects" value={sortBy} onChange={(e) => setSortBy(e.target.value)} className={fieldClass}>
              <option value="updated">Recently updated</option>
              <option value="name">Name</option>
            </select>
          </div>
        )}

        {query.isLoading && (
          <div role="status" aria-live="polite" aria-busy="true">
            <span className="sr-only">Loading your projects</span>
            <ProjectCardGridSkeleton count={3} />
          </div>
        )}

        {loadError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
            <span>
              Could not load projects: {loadError.title}: {loadError.message}
            </span>
            <Button variant="danger" size="sm" onClick={() => void query.refetch()}>
              Retry
            </Button>
          </div>
        )}

        {visible.length > 0 && (
          <ul aria-label="Projects" className="divide-y divide-line-subtle overflow-hidden rounded-xl border border-line bg-surface">
            {visible.map((project) => (
              <ProjectListRow key={project.id} project={project} />
            ))}
          </ul>
        )}

        {isEmpty && (
          <div className="space-y-4 rounded-2xl border border-line bg-surface px-6 py-14 text-center">
            <h2 className="font-heading text-lg font-semibold text-zinc-100">Deploy your first app</h2>
            <p className="text-sm text-zinc-400">Pick a GitHub repository and get a web address for it.</p>
            <Link href="/projects/new" className={newProjectClass}>
              <Plus className="h-4 w-4" />
              <span>Deploy your first app</span>
            </Link>
          </div>
        )}

        {projects.length > 0 && visible.length === 0 && (
          <p className="text-sm text-zinc-400">
            No projects match.{" "}
            <button
              type="button"
              onClick={() => {
                setStatus("All");
                setSearchTerm("");
              }}
              className="text-indigo-300 underline underline-offset-4 cursor-pointer"
            >
              Show all
            </button>
          </p>
        )}
      </div>
    </AppShell>
  );
}
