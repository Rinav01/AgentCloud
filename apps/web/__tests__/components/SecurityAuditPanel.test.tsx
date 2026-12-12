import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import SecurityAuditPanel from "@/components/admin/SecurityAuditPanel";
import { adminApi } from "@/lib/api/adminApi";

vi.mock("@/lib/api/adminApi", () => ({
  adminApi: {
    listSecurityAuditEvents: vi.fn(),
    verifySecurityAuditChain: vi.fn(),
  },
}));

describe("SecurityAuditPanel", () => {
  it("renders verified hash-chain status and audit events", async () => {
    vi.mocked(adminApi.listSecurityAuditEvents).mockResolvedValue({
      total: 2,
      events: [
        {
          id: "evt-1",
          correlation_id: "corr-1",
          user_id: "user:alice",
          project_id: "proj-1",
          action: "deployment.approve",
          policy_decision: "ALLOW",
          details: { approved_by: "alice" },
          prev_hash: "GENESIS",
          entry_hash: "abcdef1234567890abcdef",
          timestamp_utc: "2026-12-13T00:00:00Z",
        },
        {
          id: "evt-2",
          correlation_id: "corr-2",
          user_id: "user:bob",
          project_id: "proj-2",
          action: "tool.read_file",
          policy_decision: "BLOCK",
          details: { path: ".env" },
          prev_hash: "abcdef1234567890abcdef",
          entry_hash: "9876543210fedcba987654",
          timestamp_utc: "2026-12-13T00:01:00Z",
        },
      ],
    });
    vi.mocked(adminApi.verifySecurityAuditChain).mockResolvedValue({
      intact: true,
      checked_count: 2,
      error: null,
    });

    render(<SecurityAuditPanel />);

    await waitFor(() => {
      expect(screen.getByText(/Audit Chain Intact \(2 verified events\)/i)).toBeInTheDocument();
    });
    expect(screen.getByText("deployment.approve")).toBeInTheDocument();
    expect(screen.getByText("tool.read_file")).toBeInTheDocument();
    expect(screen.getByText("Showing 2 of 2 events")).toBeInTheDocument();
  });
});
