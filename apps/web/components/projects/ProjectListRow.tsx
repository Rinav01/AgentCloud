import Link from "next/link";
import StatusBadge from "@/components/ui/StatusBadge";
import { Project } from "@/lib/api/types";

/** One project: name, status, address when live, and the way in. */
export function ProjectListRow({ project }: { project: Project }) {
  const href = `/projects/${project.deployment_id || project.id}`;
  const state =
    project.state ||
    (project.status === "Deployed"
      ? "LIVE"
      : project.status === "Stopped"
        ? "STOPPED"
        : project.status === "Failed"
          ? "FAILED"
          : "BUILDING");

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 transition-colors hover:bg-raised">
      <div className="min-w-0 flex-1 basis-48 space-y-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <Link href={href} className="truncate font-heading text-sm font-semibold text-zinc-100 hover:underline">
            {project.name}
          </Link>
          <StatusBadge state={state} size="sm" />
        </div>
        {project.url && project.status === "Deployed" && (
          <a
            href={project.url}
            target="_blank"
            rel="noopener noreferrer"
            className="block truncate font-mono text-xs text-emerald-300 hover:underline"
          >
            {project.url.replace(/^https?:\/\//, "")}
          </a>
        )}
        {project.owner && (
          <p className={`text-xs ${project.owner.isMe ? "text-zinc-500" : "text-amber-300"}`}>
            Owner: {project.owner.isMe ? "you" : project.owner.name}
          </p>
        )}
      </div>
      <Link
        href={href}
        aria-label={`Open ${project.name}`}
        className="inline-flex h-8 shrink-0 items-center rounded-lg border border-line bg-sidebar px-3 text-xs font-medium text-zinc-300 hover:border-line-hover hover:text-white"
      >
        Open
      </Link>
    </li>
  );
}
