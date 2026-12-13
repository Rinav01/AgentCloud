import { describe, expect, it } from "vitest";
import { parseGitHubRepoInput } from "@/lib/githubUrl";

describe("parseGitHubRepoInput", () => {
  it("parses standard HTTPS URLs with or without trailing slash and .git", () => {
    expect(parseGitHubRepoInput("https://github.com/vercel/next.js")).toEqual({
      owner: "vercel",
      repoName: "next.js",
      fullName: "vercel/next.js",
      cloneUrl: "https://github.com/vercel/next.js.git",
    });

    expect(parseGitHubRepoInput("https://github.com/org/my-repo/")).toEqual({
      owner: "org",
      repoName: "my-repo",
      fullName: "org/my-repo",
      cloneUrl: "https://github.com/org/my-repo.git",
    });

    expect(parseGitHubRepoInput("https://www.github.com/org/my-repo.git?tab=readme#top")).toEqual({
      owner: "org",
      repoName: "my-repo",
      fullName: "org/my-repo",
      cloneUrl: "https://github.com/org/my-repo.git",
    });
  });

  it("extracts branch from /tree/<branch> URLs", () => {
    expect(parseGitHubRepoInput("https://github.com/org/my-repo/tree/develop")).toEqual({
      owner: "org",
      repoName: "my-repo",
      fullName: "org/my-repo",
      cloneUrl: "https://github.com/org/my-repo.git",
      branch: "develop",
    });
  });

  it("parses SSH URLs and owner/repo shorthand", () => {
    expect(parseGitHubRepoInput("git@github.com:org/ssh-repo.git")).toEqual({
      owner: "org",
      repoName: "ssh-repo",
      fullName: "org/ssh-repo",
      cloneUrl: "https://github.com/org/ssh-repo.git",
    });

    expect(parseGitHubRepoInput("org/shorthand-repo")).toEqual({
      owner: "org",
      repoName: "shorthand-repo",
      fullName: "org/shorthand-repo",
      cloneUrl: "https://github.com/org/shorthand-repo.git",
    });
  });

  it("rejects non-GitHub hosts and malformed inputs", () => {
    expect(parseGitHubRepoInput("https://gitlab.com/org/repo")).toBeNull();
    expect(parseGitHubRepoInput("https://github.com/only-owner")).toBeNull();
    expect(parseGitHubRepoInput("")).toBeNull();
    expect(parseGitHubRepoInput(null)).toBeNull();
  });
});
