import { parseGitHubRepoInput } from "@/lib/githubUrl";

/**
 * Validation for the deploy wizard. Each function returns a plain-language
 * message for the user, or null when the value is fine.
 */

/** A manually entered repository: a GitHub URL or owner/repo. Empty is "not entered yet". */
export function validateManualRepo(input: string): string | null {
  if (!input.trim()) return null;
  return parseGitHubRepoInput(input)
    ? null
    : "Enter a GitHub repository like https://github.com/owner/repo or owner/repo.";
}

/** A git branch name (the common rules from git check-ref-format). */
export function validateBranch(name: string): string | null {
  const b = name.trim();
  if (!b) return "Enter a branch name, for example main.";
  if (/\s/.test(b)) return "Branch names can't contain spaces.";
  if (/[~^:?*[\\]/.test(b) || b.includes("..") || b.includes("@{") || b.includes("//")) {
    return "That isn't a valid branch name. Check for characters like ~ ^ : ? * [ or ..";
  }
  if (b.startsWith("-") || b.startsWith("/") || b.endsWith("/") || b.endsWith(".") || b.endsWith(".lock")) {
    return "That isn't a valid branch name. It can't start with - or /, or end with /, . or .lock.";
  }
  return null;
}

/** An optional folder inside the repository, such as apps/backend. Empty means "detect automatically". */
export function validateRepoFolder(path: string): string | null {
  const p = path.trim();
  if (!p || p === "./" || p === ".") return null;
  if (p.startsWith("/") || /^[a-zA-Z]:/.test(p)) return "Use a folder inside the repository, like apps/backend (not an absolute path).";
  if (p.includes("\\")) return "Use forward slashes, like apps/backend.";
  if (p.split("/").some((seg) => seg === "..")) return "The folder must be inside the repository, so .. isn't allowed.";
  if (!/^[A-Za-z0-9._\-/]+$/.test(p)) return "Folder names can only use letters, numbers, dots, dashes, underscores and /.";
  return null;
}
