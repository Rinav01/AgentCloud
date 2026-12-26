import Link from "next/link";
import { AlertTriangle, ArrowLeft, Plus } from "lucide-react";

/** Loading failed for a reason other than "not found" (network, server error). */
export function ProjectLoadError({
  title,
  message,
  onRetry,
}: {
  title: string;
  message: string;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      data-testid="project-load-error"
      className="my-12 flex min-h-[360px] flex-col items-center justify-center rounded-2xl border border-rose-500/30 bg-surface p-10 text-center"
    >
      <AlertTriangle className="h-7 w-7 text-rose-400" aria-hidden="true" />
      <h2 className="mt-5 font-heading text-2xl font-bold text-white">Couldn&apos;t load this project</h2>
      <p className="mt-2 max-w-md text-sm text-zinc-400 leading-relaxed">
        {title}: {message}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-6 inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-xs font-semibold text-black hover:bg-zinc-200 cursor-pointer"
      >
        Try again
      </button>
    </div>
  );
}

/** Neither a deployment nor a project row exists. */
export function ProjectNotFound() {
  return (
    <div className="my-12 flex min-h-[460px] flex-col items-center justify-center rounded-2xl border border-zinc-800 bg-surface p-10 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-zinc-700 bg-zinc-900 text-indigo-400">
        <AlertTriangle className="h-7 w-7 text-indigo-400" />
      </div>
      <h2 className="mt-5 font-heading text-2xl font-bold text-white">Project Not Found</h2>
      <p className="mt-2 max-w-md text-xs sm:text-sm text-zinc-400 leading-relaxed">
        This project doesn&apos;t exist or was deleted. It may also belong to a different account.
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/projects"
          className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-zinc-700"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Projects</span>
        </Link>
        <Link
          href="/projects/new"
          className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-xs font-semibold text-black transition-[color,background-color,transform] duration-150 hover:bg-zinc-200 active:scale-[0.97]"
        >
          <Plus className="h-4 w-4" />
          <span>Create New Project</span>
        </Link>
      </div>
    </div>
  );
}

/** The stream said a newer session replaced this one. */
export function SessionClosedBanner() {
  return (
    <div
      data-testid="session-closed-banner"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-xs text-amber-200"
    >
      <span>
        This session was closed because a newer session was started. Start a fresh deployment to continue.
      </span>
      <Link
        href="/projects/new"
        className="rounded-md bg-amber-400 px-3 py-1 font-semibold text-zinc-950 hover:bg-amber-300"
      >
        Start New Deployment
      </Link>
    </div>
  );
}
