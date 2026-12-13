export interface ParsedGitHubRepo {
  owner: string;
  repoName: string;
  fullName: string;
  cloneUrl: string;
  branch?: string;
}

const SEGMENT_RE = /^[A-Za-z0-9_.-]{1,100}$/;

/**
 * Parse any common GitHub repository input into canonical owner/repo + HTTPS clone URL.
 * Supports:
 *  - https://github.com/owner/repo
 *  - https://github.com/owner/repo/
 *  - https://github.com/owner/repo.git
 *  - https://github.com/owner/repo/tree/develop
 *  - https://www.github.com/owner/repo?tab=readme-ov-file
 *  - git@github.com:owner/repo.git
 *  - github.com/owner/repo
 *  - owner/repo
 */
export function parseGitHubRepoInput(raw: string | null | undefined): ParsedGitHubRepo | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let pathPart = trimmed;
  let branch: string | undefined;

  const sshMatch = trimmed.match(/^git@github\.com:([^/\s]+\/[^/\s#?]+?)(?:\.git)?\/?$/i);
  if (sshMatch) {
    pathPart = sshMatch[1];
  } else if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const host = parsed.hostname.toLowerCase();
      if (host !== "github.com" && host !== "www.github.com") {
        return null;
      }
      pathPart = parsed.pathname.replace(/^\/+/, "");
    } catch {
      return null;
    }
  } else if (/^(?:www\.)?github\.com\//i.test(trimmed)) {
    pathPart = trimmed.replace(/^(?:www\.)?github\.com\//i, "");
  }

  // Strip query string / fragment and trailing slashes
  pathPart = pathPart.split("?")[0].split("#")[0].replace(/^\/+|\/+$/g, "");

  // Extract optional /tree/<branch> or /blob/<branch>/...
  const treeMatch = pathPart.match(/^([^/]+\/[^/]+)\/(?:tree|blob)\/([^/]+)(?:\/.*)?$/);
  if (treeMatch) {
    pathPart = treeMatch[1];
    branch = decodeURIComponent(treeMatch[2]);
  }

  if (pathPart.endsWith(".git")) {
    pathPart = pathPart.slice(0, -4);
  }
  pathPart = pathPart.replace(/\/+$/, "");

  const parts = pathPart.split("/").filter(Boolean);
  if (parts.length < 2) return null;

  const [owner, repoName] = parts;
  if (!SEGMENT_RE.test(owner) || !SEGMENT_RE.test(repoName)) return null;
  if (owner === "." || owner === ".." || repoName === "." || repoName === "..") return null;

  const fullName = `${owner}/${repoName}`;
  return {
    owner,
    repoName,
    fullName,
    cloneUrl: `https://github.com/${fullName}.git`,
    ...(branch ? { branch } : {}),
  };
}
