import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { deploymentsApi } from "../../lib/api/deploymentsApi";
import { API_BASE_URL } from "../../lib/api/client";

describe("Deployments API (deploymentsApi.ts)", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("orchestrate() sends POST request with correct payload", async () => {
    const mockResponse = {
      deployment_id: "dep-12345",
      state: "QUEUED",
      version: 1,
      stream_url: "/deployments/dep-12345/stream",
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 202,
      json: async () => mockResponse,
    });

    const res = await deploymentsApi.orchestrate({
      repository: { full_name: "test-org/test-repo", name: "test-repo" },
      require_manual_approval: true,
    });

    expect(global.fetch).toHaveBeenCalledWith(
      `${API_BASE_URL}/deployments/orchestrate`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          repository: { full_name: "test-org/test-repo", name: "test-repo" },
          access_token: "dummy-token",
          target_revision: undefined,
          require_manual_approval: true,
        }),
      })
    );
    expect(res).toEqual(mockResponse);
  });

  it("approve() sends POST request to /deployments/{id}/approve", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ deployment_id: "dep-1", state: "DEPLOYING" }),
    });

    const res = await deploymentsApi.approve("dep-1", "Admin");

    expect(global.fetch).toHaveBeenCalledWith(
      `${API_BASE_URL}/deployments/dep-1/approve`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ approver: "Admin" }),
      })
    );
    expect(res.state).toBe("DEPLOYING");
  });

  it("approve() includes the reviewed digest and repairs fingerprint when given", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ deployment_id: "dep-1", state: "DEPLOYING" }),
    });

    await deploymentsApi.approve("dep-1", "Admin", {
      artifactHash: "abc123",
      repairsFingerprint: "sha256:fix",
    });

    expect(global.fetch).toHaveBeenCalledWith(
      `${API_BASE_URL}/deployments/dep-1/approve`,
      expect.objectContaining({
        body: JSON.stringify({
          approver: "Admin",
          artifact_hash: "abc123",
          repairs_fingerprint: "sha256:fix",
        }),
      })
    );
  });

  it("reject() sends POST request to /deployments/{id}/reject", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ deployment_id: "dep-1", state: "FAILED" }),
    });

    const res = await deploymentsApi.reject("dep-1");

    expect(global.fetch).toHaveBeenCalledWith(
      `${API_BASE_URL}/deployments/dep-1/reject`,
      expect.objectContaining({ method: "POST" })
    );
    expect(res.state).toBe("FAILED");
  });

  it("submitSecrets() sends POST request with encrypted secrets", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ keys: ["DATABASE_URL"], missing: [], state: "CONFIGURATION_READY" }),
    });

    const res = await deploymentsApi.submitSecrets("dep-1", {
      DATABASE_URL: "postgresql://localhost/db",
    });

    expect(global.fetch).toHaveBeenCalledWith(
      `${API_BASE_URL}/deployments/dep-1/secrets`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ values: { DATABASE_URL: "postgresql://localhost/db" } }),
      })
    );
    expect(res.keys).toContain("DATABASE_URL");
  });

  it("redeploy() calls POST /deployments/{id}/redeploy", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 202,
      json: async () => ({ id: "dep-1", state: "CLONING" }),
    });

    const res = await deploymentsApi.redeploy("dep-1");
    expect(global.fetch).toHaveBeenCalledWith(
      `${API_BASE_URL}/deployments/dep-1/redeploy`,
      expect.objectContaining({ method: "POST" })
    );
    expect(res.state).toBe("CLONING");
  });

  it("getRemediationChanges() fetches changes for diff inspector", async () => {
    const mockChanges = {
      deployment_id: "dep-1",
      state: "AWAITING_APPROVAL",
      summary: { files_added: 1, files_modified: 0, files_deleted: 0, total_insertions: 10, total_deletions: 0 },
      changes: [{ file_path: "Dockerfile", change_type: "added", insertions: 10, deletions: 0, diff: "..." }],
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockChanges,
    });

    const res = await deploymentsApi.getRemediationChanges("dep-1");
    expect(res.summary.files_added).toBe(1);
    expect(res.changes[0].file_path).toBe("Dockerfile");
  });

  it("orchestrate() forwards dual_repo fields when provided", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 202,
      json: async () => ({ deployment_id: "dep-dual", state: "CLONING" }),
    });

    await deploymentsApi.orchestrate({
      repository: { full_name: "org/backend" },
      target_revision: "main",
      require_manual_approval: true,
      architecture: "dual_repo",
      frontend_repository: { full_name: "org/frontend" },
      frontend_revision: "main",
    });

    expect(global.fetch).toHaveBeenCalledWith(
      `${API_BASE_URL}/deployments/orchestrate`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          repository: { full_name: "org/backend" },
          access_token: "dummy-token",
          target_revision: "main",
          require_manual_approval: true,
          architecture: "dual_repo",
          frontend_repository: { full_name: "org/frontend" },
          frontend_revision: "main",
        }),
      })
    );
  });
});

