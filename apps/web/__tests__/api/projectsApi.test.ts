import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { projectsApi } from "../../lib/api/projectsApi";

describe("Projects API (projectsApi.ts)", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    document.cookie = "agentcloud_csrf=test-csrf-token; path=/";
    vi.restoreAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("list() returns mapped projects from /api/projects", async () => {
    const mockProjects = [
      {
        id: "proj-1",
        name: "Test App",
        description: "A test project",
        status: "ACTIVE",
        created_at: "2026-11-01T10:00:00Z",
        updated_at: "2026-11-02T10:00:00Z",
        repositories: [{ name: "repo", url: "github.com/org/repo" }],
      },
    ];

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockProjects,
    });

    const list = await projectsApi.list();
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe("proj-1");
    expect(list[0].status).toBe("Deployed");
    expect(list[0].repo).toBe("github.com/org/repo");
  });

  it("list() maps STOPPED deployment_state to Stopped", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [
        {
          id: "proj-stopped",
          name: "Stopped App",
          status: "STOPPED",
          deployment_id: "dep-stopped",
          deployment_state: "STOPPED",
          url: "https://stopped.example.com",
          repo_full_name: "org/stopped-app",
        },
      ],
    });

    const list = await projectsApi.list();
    expect(list).toHaveLength(1);
    expect(list[0].status).toBe("Stopped");
    expect(list[0].state).toBe("STOPPED");
  });

  it("list() propagates API errors without injecting mock demo projects", async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error("Network Error"));

    await expect(projectsApi.list()).rejects.toThrow("Network Error");
  });

  it("listRepositories() returns repository list or fallback defaults", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [
        { id: 1, full_name: "custom/repo", private: false, default_branch: "main" },
      ],
    });

    const repos = await projectsApi.listRepositories();
    expect(repos).toHaveLength(1);
    expect(repos[0].full_name).toBe("custom/repo");
  });

  it("delete() calls /api/projects first when deploymentId is provided and skips /deployments on 204", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 204,
      json: async () => ({}),
    });

    await expect(projectsApi.delete("proj-1", "dep-123")).resolves.toBeUndefined();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining("/api/projects/proj-1"),
      expect.objectContaining({ method: "DELETE" })
    );
  });

  it("delete() falls back to /deployments when /api/projects returns 404", async () => {
    global.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/projects/proj-1")) {
        return {
          ok: false,
          status: 404,
          json: async () => ({ detail: "Project not found" }),
        };
      }
      return { ok: true, status: 204, json: async () => ({}) };
    });

    await expect(projectsApi.delete("proj-1", "dep-123")).resolves.toBeUndefined();
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(global.fetch).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining("/api/projects/proj-1"),
      expect.objectContaining({ method: "DELETE" })
    );
    expect(global.fetch).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("/deployments/dep-123"),
      expect.objectContaining({ method: "DELETE" })
    );
  });

  it("delete() calls /api/projects first when deploymentId is omitted", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 204,
      json: async () => ({}),
    });

    await expect(projectsApi.delete("proj-1")).resolves.toBeUndefined();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining("/api/projects/proj-1"),
      expect.objectContaining({ method: "DELETE" })
    );
  });

  it("delete() throws when both /api/projects and /deployments fail", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ detail: "Internal server error" }),
    });

    await expect(projectsApi.delete("dep-missing")).rejects.toThrow("Internal server error");
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
});

