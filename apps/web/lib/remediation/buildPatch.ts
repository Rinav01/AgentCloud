import type { RemediationChangeFile } from "@/lib/api/types";

/**
 * One file that `git apply` accepts. The backend already sends complete git diffs, headers included.
 * Binary files and files without a real diff can't be applied, and one of them would make git refuse
 * the whole patch, so they are left out and named.
 */
export function buildPatch(changes: Pick<RemediationChangeFile, "file_path" | "diff">[]): {
  patch: string;
  skipped: string[];
} {
  const usable = (diff: string) => diff.startsWith("diff --git ") && !/^Binary files .* differ$/m.test(diff);
  return {
    patch: changes
      .filter((c) => usable(c.diff))
      .map((c) => `${c.diff.replace(/\n+$/, "")}\n`)
      .join(""),
    skipped: changes.filter((c) => !usable(c.diff)).map((c) => c.file_path),
  };
}
