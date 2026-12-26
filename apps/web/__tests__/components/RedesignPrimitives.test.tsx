import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import StatusBadge from "../../components/ui/StatusBadge";
import PipelineStageStepper from "../../components/deployment/PipelineStageStepper";
import AnsiTerminal from "../../components/sandbox/AnsiTerminal";
import GitDiffStudio from "../../components/remediation/GitDiffStudio";
import GatekeeperModal from "../../components/deployment/GatekeeperModal";
import SecretsTable from "../../components/settings/SecretsTable";
import RemediationAgentView from "../../components/remediation/RemediationAgentView";

vi.mock("../../lib/api/deploymentsApi", () => ({
  deploymentsApi: {
    approve: vi.fn(),
    reject: vi.fn(),
  },
}));

describe("Redesign Real-World UI Primitives", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("StatusBadge renders semantic state label accurately", () => {
    render(<StatusBadge state="REMEDIATING" />);
    expect(screen.getByTestId("status-badge")).toHaveTextContent("REMEDIATING");
  });

  it("PipelineStageStepper groups states into 4 milestone stages and handles gate action", () => {
    const onOpenGate = vi.fn();
    render(
      <PipelineStageStepper
        currentState="AWAITING_APPROVAL"
        onOpenGateModal={onOpenGate}
      />
    );

    expect(screen.getByText("1. Repository Scan")).toBeInTheDocument();
    expect(screen.getByText("2. Sandbox & Tests")).toBeInTheDocument();
    expect(screen.getByText("3. AI Remediation")).toBeInTheDocument();
    expect(screen.getByText("4. Production Deploy")).toBeInTheDocument();

    const gateBtn = screen.getByRole("button", { name: /Review Gate/i });
    fireEvent.click(gateBtn);
    expect(onOpenGate).toHaveBeenCalledTimes(1);
  });

  it("AnsiTerminal filters logs and shows occurrence counter [1/1]", () => {
    const logs = [
      "14:02:18.100 INFO Cloning git repo",
      "14:02:19.200 ERROR Connection refused on 5432",
    ];
    render(<AnsiTerminal title="Sandbox Console" logs={logs} />);

    expect(screen.getByText(/Cloning git repo/)).toBeInTheDocument();
    const searchInput = screen.getByPlaceholderText("Filter logs...");
    fireEvent.change(searchInput, { target: { value: "Connection refused" } });

    expect(screen.getByTestId("terminal-match-counter")).toHaveTextContent(
      "[1/1]"
    );
  });

  it("GitDiffStudio toggles between Unified and Split modes", () => {
    const changes = [
      {
        file_path: "Dockerfile",
        change_type: "added" as const,
        insertions: 4,
        deletions: 1,
        diff: "@@ -1,1 +1,4 @@\n-EXPOSE 80\n+EXPOSE 8000",
      },
    ];
    render(<GitDiffStudio changes={changes} />);

    expect(screen.getByText("MODIFIED FILES (1)")).toBeInTheDocument();
    const splitBtn = screen.getByRole("button", { name: /Split/i });
    fireEvent.click(splitBtn);

    expect(screen.getByText("Original (Before)")).toBeInTheDocument();
    expect(screen.getByText("Patched (After AI Fix)")).toBeInTheDocument();
  });

  it("GatekeeperModal displays cryptographic SHA-256 digest and triggers approval", async () => {
    const onApproved = vi.fn();
    const onClose = vi.fn();
    render(
      <GatekeeperModal
        isOpen={true}
        deploymentId="dep-gate-1"
        artifactHash="sha256:998877665544332211"
        commitSha="c123456"
        onClose={onClose}
        onApproved={onApproved}
      />
    );

    expect(
      screen.getByText("sha256:998877665544332211")
    ).toBeInTheDocument();

    const approveBtn = screen.getByRole("button", {
      name: /Approve & Deploy/i,
    });
    fireEvent.click(approveBtn);

    await waitFor(() => {
      expect(onApproved).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("SecretsTable strictly masks values, omits plaintext reveal, and supports bulk .env import", async () => {
    const onSave = vi.fn();
    render(
      <SecretsTable
        initialSecrets={[
          {
            key: "DATABASE_URL",
            value: "••••loud",
            environments: ["Production", "Preview"],
            description: "PostgreSQL database connection URI",
          },
        ]}
        onSaveSecrets={onSave}
      />
    );

    expect(screen.getByText("DATABASE_URL")).toBeInTheDocument();
    expect(screen.getByText("••••loud")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Reveal DATABASE_URL/i })
    ).not.toBeInTheDocument();

    // Open Bulk .env paste drawer
    const bulkBtn = screen.getByRole("button", { name: /Paste \.env/i });
    fireEvent.click(bulkBtn);

    const textarea = screen.getByPlaceholderText(/DATABASE_URL=/i);
    fireEvent.change(textarea, {
      target: { value: "OPENAI_API_KEY=sk_test_999" },
    });

    const importBtn = screen.getByRole("button", { name: /Import Variables/i });
    fireEvent.click(importBtn);

    await waitFor(() => {
      expect(screen.getByText("OPENAI_API_KEY")).toBeInTheDocument();
      expect(onSave).toHaveBeenCalledWith({ OPENAI_API_KEY: "sk_test_999" });
    });
  });

  it("PipelineStageStepper keeps Sandbox & Tests pending during REMEDIATING", () => {
    render(<PipelineStageStepper currentState="REMEDIATING" />);

    expect(screen.getByText("1. Repository Scan")).toBeInTheDocument();
    const sandboxTitle = screen.getByText("2. Sandbox & Tests");
    const sandboxCard = sandboxTitle.closest("div.rounded-lg");
    expect(sandboxCard?.className).not.toContain("border-emerald-500/30");
    expect(screen.getByText(/Attempt 1\/3: REMEDIATING/i)).toBeInTheDocument();
  });

  it("AnsiTerminal filters logs by severity chips and surfaces Next Error button", () => {
    const logs = [
      "14:02:18.100 INFO Cloning git repo",
      "14:02:19.200 WARN Missing lockfile cache",
      "14:02:20.300 ERROR Connection refused on 5432",
      "14:02:21.400 HTTP 200 OK Ready",
    ];
    render(<AnsiTerminal title="Sandbox Console" logs={logs} />);

    const nextErrorBtn = screen.getByTestId("terminal-next-error");
    expect(nextErrorBtn).toBeInTheDocument();
    fireEvent.click(nextErrorBtn);

    fireEvent.click(screen.getByRole("button", { name: /^Error/i }));
    expect(screen.getByText(/Connection refused on 5432/)).toBeInTheDocument();
    expect(screen.queryByText(/Cloning git repo/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^All/i }));
    expect(screen.getByText(/Cloning git repo/)).toBeInTheDocument();
  });

  it("RemediationAgentView displays the 4-stage reasoning summary strip", () => {
    render(
      <RemediationAgentView
        deploymentId="dep-agent-1"
        pipelineState="AWAITING_APPROVAL"
        failureClass="PORT_BIND_ERROR"
        errorMessage="Container bound to 127.0.0.1 instead of 0.0.0.0"
        // The strip shows once there is an AI attempt to summarise.
        remediationChanges={{
          deployment_id: "dep-agent-1",
          state: "AWAITING_APPROVAL",
          summary: { files_added: 0, files_modified: 1, files_deleted: 0, total_insertions: 1, total_deletions: 1 },
          changes: [{ file_path: "main.py", change_type: "modified", insertions: 1, deletions: 1, diff: "-a\n+b" }],
        }}
      />
    );

    const flow = screen.getByTestId("agent-reasoning-flow");
    expect(flow).toHaveTextContent("PORT_BIND_ERROR");
    expect(flow).toHaveTextContent("Passed Sandbox Gate");
  });
});

