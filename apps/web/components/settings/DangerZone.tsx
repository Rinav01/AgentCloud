"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { projectsApi } from "@/lib/api/projectsApi";
import type { DeploymentRecord, Project } from "@/lib/api/types";

/** Permanent deletion, confirmed by typing the project's ID (or name, or slug). */
export default function DangerZone({
  projectId,
  project,
  deployment,
}: {
  projectId: string;
  project: Project | null;
  deployment: DeploymentRecord | null;
}) {
  const router = useRouter();
  const [confirmDeleteText, setConfirmDeleteText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleDelete = async () => {
    const typed = confirmDeleteText.trim();
    const acceptedTargets = [projectId, project?.id, project?.name, deployment?.slug].filter(
      (v): v is string => Boolean(v && v.trim())
    );
    if (!typed || !acceptedTargets.includes(typed)) {
      setDeleteError(`Please type "${projectId}"${project?.name ? ` or "${project.name}"` : ""} to confirm permanent deletion.`);
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await projectsApi.delete(project?.id || projectId, deployment?.id || projectId);
      router.push("/projects");
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : "Failed to delete project or deployment. Please try again."
      );
      setDeleting(false);
    }
  };

  return (
    <div className="rounded-xl border border-rose-500/30 bg-rose-950/10 p-5">
      <h3 className="text-sm font-semibold text-rose-300">Danger Zone</h3>
      <p className="mt-1 text-xs text-zinc-400">
        This permanently stops your app, removes its web address and deletes its history. Type{" "}
        <code className="break-all font-mono text-zinc-200">{projectId}</code> below to confirm.
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <input
          aria-label="Type the project ID to confirm deletion"
          type="text"
          value={confirmDeleteText}
          onChange={(e) => setConfirmDeleteText(e.target.value)}
          placeholder={`Type "${projectId}" to confirm`}
          className="h-9 w-full rounded-lg border border-zinc-800 bg-canvas px-3 font-mono text-xs text-zinc-200 placeholder-zinc-600 focus:border-rose-500/50 focus:outline-none sm:w-72"
        />
        <button
          type="button"
          onClick={handleDelete}
          disabled={deleting}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>{deleting ? "Deleting..." : "Delete Project"}</span>
        </button>
      </div>
      {deleteError && (
        <p role="alert" className="mt-2.5 font-mono text-xs text-rose-300">
          {deleteError}
        </p>
      )}
    </div>
  );
}
