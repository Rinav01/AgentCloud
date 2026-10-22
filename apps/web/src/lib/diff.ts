import type { ChangeManifest, FileChange } from "../api/types";

/**
 * Parse a unified `git diff` into per-file changes with real line counts.
 * The backend's /changes endpoint currently reports 0 insertions/deletions per
 * file ("will be refined"), so the UI computes them from full_diff itself.
 */
export function parseDiff(full: string): FileChange[] {
  const files: FileChange[] = [];
  let cur: FileChange | null = null;
  for (const line of full.split("\n")) {
    if (line.startsWith("diff --git")) {
      const m = /diff --git a\/(.+?) b\/(.+)$/.exec(line);
      cur = { file_path: m ? m[2] : line.slice(11), change_type: "modified", insertions: 0, deletions: 0, diff: "" };
      files.push(cur);
    }
    if (!cur) continue;
    cur.diff += line + "\n";
    if (line.startsWith("new file mode")) cur.change_type = "added";
    else if (line.startsWith("deleted file mode")) cur.change_type = "deleted";
    else if (line.startsWith("+") && !line.startsWith("+++")) cur.insertions++;
    else if (line.startsWith("-") && !line.startsWith("---")) cur.deletions++;
  }
  return files;
}

export function buildManifest(full: string): Omit<ChangeManifest, "sandbox_id" | "user_actions"> {
  const changes = parseDiff(full);
  return {
    summary: {
      files_added: changes.filter((c) => c.change_type === "added").length,
      files_modified: changes.filter((c) => c.change_type === "modified").length,
      files_deleted: changes.filter((c) => c.change_type === "deleted").length,
      total_insertions: changes.reduce((a, c) => a + c.insertions, 0),
      total_deletions: changes.reduce((a, c) => a + c.deletions, 0),
    },
    changes,
    full_diff: full,
  };
}

/** Prefer the parsed diff when it has more information than the server manifest. */
export function enrichManifest(m: ChangeManifest): ChangeManifest {
  if (!m.full_diff) return m;
  const parsed = buildManifest(m.full_diff);
  return parsed.changes.length ? { ...m, ...parsed } : m;
}
