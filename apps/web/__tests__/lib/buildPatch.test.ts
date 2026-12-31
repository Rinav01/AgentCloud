import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildPatch } from "../../lib/remediation/buildPatch";

let repo: string;
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: repo, encoding: "utf8" });

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "patch-"));
  git("init", "-q");
  writeFileSync(join(repo, "app.py"), "import flask\n\nport = 80\n");
  writeFileSync(join(repo, "old.txt"), "bye\n");
  git("add", ".");
  git("commit", "-qm", "start");
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("buildPatch", () => {
  it("makes one file that git apply accepts, for changed, new and deleted files", () => {
    writeFileSync(join(repo, "app.py"), "import flask\n\nport = 8080\n");
    writeFileSync(join(repo, "Dockerfile"), "FROM python:3.12\n");
    rmSync(join(repo, "old.txt"));
    git("add", "-A");
    const diffOf = (file: string) => git("diff", "--cached", "--", file);
    // The backend adds blank lines after the last file.
    const changes = [
      { file_path: "app.py", diff: diffOf("app.py") },
      { file_path: "Dockerfile", diff: diffOf("Dockerfile") },
      { file_path: "logo.png", diff: "diff --git a/logo.png b/logo.png\nBinary files a/logo.png and b/logo.png differ\n" },
      { file_path: "gone.txt", diff: "--- gone.txt\n+++ /dev/null\n" },
      { file_path: "old.txt", diff: `${diffOf("old.txt")}\n\n` },
    ];
    git("reset", "-q", "--hard");

    const { patch, skipped } = buildPatch(changes);
    writeFileSync(join(repo, "fix.patch"), patch);
    git("apply", "fix.patch");

    expect(readFileSync(join(repo, "app.py"), "utf8")).toContain("port = 8080");
    expect(readFileSync(join(repo, "Dockerfile"), "utf8")).toBe("FROM python:3.12\n");
    expect(() => readFileSync(join(repo, "old.txt"))).toThrow();
    expect(skipped).toEqual(["logo.png", "gone.txt"]);
  });
});
