"use client";

import { useState } from "react";
import { Save } from "lucide-react";
import { apiRequest } from "@/lib/api/client";
import type { Project } from "@/lib/api/types";

/**
 * Name, repository and description. Only a real project row can be renamed
 * (PATCH /api/projects/{id}); a deployment's name comes from its repository.
 */
export default function GeneralSection({
  projectId,
  project,
  editable,
}: {
  projectId: string;
  project: Project | null;
  editable: boolean;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);

  // Fill the form from the record in the same render it arrives (so it's never briefly empty);
  // never overwrite what the user has typed.
  const [formSeededFrom, setFormSeededFrom] = useState<Project | null>(null);
  if (project && project !== formSeededFrom) {
    setFormSeededFrom(project);
    setName((prev) => prev || project.name);
    setDescription((prev) => prev || project.description);
    setRepoUrl(project.repo);
  }

  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editable) return;
    setSaving(true);
    setSuccessMsg("");
    setSaveError(null);
    try {
      await apiRequest(`/api/projects/${projectId}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
        }),
      });
      setSuccessMsg("Changes saved.");
      setTimeout(() => setSuccessMsg(""), 3000);
    } catch (err) {
      // Say it failed. This used to report "saved" whatever happened.
      setSaveError(err instanceof Error ? err.message : "Couldn't save your changes. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-lg border border-zinc-800 bg-surface p-5">
      <h3 className="border-b border-zinc-800 pb-3 text-sm font-semibold text-zinc-100">
        General
      </h3>

      {saveError && (
        <div role="alert" className="mt-3 rounded-md border border-rose-500/30 bg-rose-950/20 px-3 py-2 text-xs text-rose-200">
          {saveError}
        </div>
      )}

      {!editable && (
        <>
          {/* Nothing here can be changed, so show it as text rather than as inputs. */}
          <dl data-testid="general-readonly" className="mt-4 grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
            <div>
              <dt className="mb-1 font-medium text-zinc-400">Name</dt>
              <dd className="break-words text-zinc-100">{name || "—"}</dd>
            </div>
            <div>
              <dt className="mb-1 font-medium text-zinc-400">GitHub repository</dt>
              <dd className="break-all font-mono text-zinc-200">{repoUrl || "—"}</dd>
            </div>
          </dl>
          <p data-testid="name-not-editable" className="mt-3 text-xs text-zinc-500">
            The name comes from the repository. Renaming isn&apos;t available yet.
          </p>
        </>
      )}

      {successMsg && (
        <div className="mt-3 rounded border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
          {successMsg}
        </div>
      )}

      {editable && (
        <form onSubmit={handleSaveGeneral} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="settings-name" className="mb-1 block text-xs font-medium text-zinc-300">
                Name
              </label>
              <input
                id="settings-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-9 w-full rounded-md border border-zinc-800 bg-canvas px-3 text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="settings-repo" className="mb-1 block text-xs font-medium text-zinc-300">
                GitHub repository
              </label>
              <input
                id="settings-repo"
                type="text"
                readOnly
                value={repoUrl}
                className="h-9 w-full rounded-md border border-zinc-800 bg-canvas px-3 font-mono text-xs text-zinc-200 focus:border-zinc-600 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="settings-description" className="mb-1 block text-xs font-medium text-zinc-300">
              Description
            </label>
            <textarea
              id="settings-description"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-md border border-zinc-800 bg-canvas p-2.5 text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-zinc-100 px-3.5 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? "Saving..." : "Save Changes"}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
