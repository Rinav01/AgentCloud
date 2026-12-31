import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import RemediationAgentView from "../../components/remediation/RemediationAgentView";
import GitDiffStudio from "../../components/remediation/GitDiffStudio";
import { deploymentsApi } from "../../lib/api/deploymentsApi";
import { RemediationChangesResponse, RemediationJobResult } from "../../lib/api/types";

vi.mock("../../lib/api/deploymentsApi", () => ({
  deploymentsApi: {
    approve: vi.fn(),
    reject: vi.fn(),
    rerunRemediation: vi.fn(),
    openPr: vi.fn(),
  },
}));

describe("RemediationAgentView Component", () => {
  const mockChanges: RemediationChangesResponse = {
    deployment_id: "dep-test",
    state: "AWAITING_APPROVAL",
    summary: {
      files_added: 1,
      files_modified: 1,
      files_deleted: 0,
      total_insertions: 15,
      total_deletions: 2,
    },
    changes: [
      {
        file_path: "Dockerfile",
        change_type: "added",
        insertions: 13,
        deletions: 0,
        diff: "+FROM python:3.12-slim\n+WORKDIR /app\n+COPY . .",
      },
      {
        file_path: "main.py",
        change_type: "modified",
        insertions: 2,
        deletions: 2,
        diff: "-uvicorn.run(app, host='127.0.0.1')\n+uvicorn.run(app, host='0.0.0.0')",
      },
    ],
  };

  const mockResult: RemediationJobResult = {
    status: "SUCCESS",
    attempt: 1,
    files_changed: ["Dockerfile", "main.py"],
    git_diff: "+FROM python:3.12-slim",
    tool_calls: [
      {
        tool: "read_file",
        arguments: { path: "main.py" },
        output: "Found host loopback bind",
        timestamp: "10:14:00",
      },
      {
        tool: "write_file",
        arguments: { path: "Dockerfile" },
        output: "Created production container spec",
        timestamp: "10:14:05",
      },
    ],
    issues_resolved: ["DOCKERFILE_MISSING"],
    issues_skipped: [],
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders agent header, attempt counter, and insertions/deletions stats", () => {
    render(
      <RemediationAgentView
        deploymentId="dep-test"
        pipelineState="AWAITING_APPROVAL"
        remediationChanges={mockChanges}
        remediationResult={mockResult}
      />
    );

    expect(screen.getByText("Remediation Agent")).toBeInTheDocument();
    expect(screen.getByText("Attempt 1 of 3")).toBeInTheDocument();
    expect(screen.getByText(/15 insertions, 2 deletions/)).toBeInTheDocument();
  });

  it("renders tool audit timeline items", () => {
    render(
      <RemediationAgentView
        deploymentId="dep-test"
        remediationChanges={mockChanges}
        remediationResult={mockResult}
      />
    );

    expect(screen.getByText("Agent Audit Stream")).toBeInTheDocument();
    expect(screen.getByText("read_file")).toBeInTheDocument();
    expect(screen.getByText("write_file")).toBeInTheDocument();
    expect(screen.getByText("Found host loopback bind")).toBeInTheDocument();
  });

  it("allows switching between file diff tabs", () => {
    render(
      <RemediationAgentView
        deploymentId="dep-test"
        remediationChanges={mockChanges}
        remediationResult={mockResult}
      />
    );

    expect(screen.getByText("+FROM python:3.12-slim")).toBeInTheDocument();

    const mainPyTab = screen.getByRole("button", { name: /main\.py/i });
    fireEvent.click(mainPyTab);

    expect(screen.getByText("-uvicorn.run(app, host='127.0.0.1')")).toBeInTheDocument();
    expect(screen.getByText("+uvicorn.run(app, host='0.0.0.0')")).toBeInTheDocument();
  });

  it("still allows approving repairs before any build digest exists", async () => {
    // The main pipeline asks for approval right after AI repairs, before a build
    // (and therefore a digest) exists, and GET /deployments/{id} has no digest.
    vi.mocked(deploymentsApi.approve).mockReset();
    vi.mocked(deploymentsApi.approve).mockResolvedValue({ deployment_id: "dep-test", state: "CONFIGURATION_READY" });
    render(
      <RemediationAgentView
        deploymentId="dep-test"
        pipelineState="AWAITING_APPROVAL"
        remediationChanges={mockChanges}
      />
    );

    const approveBtn = screen.getByRole("button", { name: /Approve & Continue Pipeline/i });
    expect(approveBtn).toBeEnabled();
    fireEvent.click(approveBtn);
    await waitFor(() =>
      expect(deploymentsApi.approve).toHaveBeenCalledWith("dep-test", "Web User", {
        artifactHash: undefined,
        repairsFingerprint: undefined,
      })
    );
  });

  it("handles approve button click and optimistically transitions", async () => {
    vi.mocked(deploymentsApi.approve).mockResolvedValue({
      deployment_id: "dep-test",
      state: "DEPLOYING",
    });

    const onActionComplete = vi.fn();
    render(
      <RemediationAgentView
        deploymentId="dep-test"
        pipelineState="AWAITING_APPROVAL"
        remediationChanges={{ ...mockChanges, fingerprint: "sha256:reviewed-repairs" }}
        onActionComplete={onActionComplete}
        artifactHash="sha256-sealed-build"
      />
    );

    const approveBtn = screen.getByRole("button", { name: /Approve & Continue Pipeline/i });
    fireEvent.click(approveBtn);

    await waitFor(() => {
      expect(deploymentsApi.approve).toHaveBeenCalledWith("dep-test", "Web User", {
        artifactHash: "sha256-sealed-build",
        repairsFingerprint: "sha256:reviewed-repairs",
      });
      expect(screen.getByText("Approved & Applied")).toBeInTheDocument();
      expect(onActionComplete).toHaveBeenCalled();
    });
  });

  it("handles reject button click after confirmation", async () => {
    vi.mocked(deploymentsApi.reject).mockResolvedValue({
      deployment_id: "dep-test",
      state: "FAILED",
    });

    const onActionComplete = vi.fn();
    render(
      <RemediationAgentView
        deploymentId="dep-test"
        remediationChanges={mockChanges}
        onActionComplete={onActionComplete}
      />
    );

    const rejectBtn = screen.getByRole("button", { name: /Reject Fixes/i });
    fireEvent.click(rejectBtn);

    const confirmBtn = screen.getByRole("button", {
      name: /Reject & Halt Pipeline/i,
    });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(deploymentsApi.reject).toHaveBeenCalledWith("dep-test");
      expect(onActionComplete).toHaveBeenCalled();
    });
  });

  it("handles re-run button click", async () => {
    vi.mocked(deploymentsApi.rerunRemediation).mockResolvedValue({
      deployment_id: "dep-test",
      status: "pending",
      attempt: 2,
      issues_resolved: [],
      issues_skipped: [],
      files_changed: [],
      tool_calls_count: 0,
      result_available: false,
    });

    render(
      <RemediationAgentView
        deploymentId="dep-test"
        remediationChanges={mockChanges}
      />
    );

    const rerunBtn = screen.getByRole("button", { name: /Re-run Agent/i });
    fireEvent.click(rerunBtn);

    await waitFor(() => {
      expect(deploymentsApi.rerunRemediation).toHaveBeenCalledWith("dep-test");
    });
  });

  describe("failure card actions (D1)", () => {
    const STRIPE = "Container exited: ModuleNotFoundError: No module named 'stripe'";

    it("for a missing package: names the package, no Fix database or Edit secrets", () => {
      render(
        <RemediationAgentView
          deploymentId="dep-test"
          pipelineState="FAILED"
          failureClass="APP_RUNTIME_ERROR"
          errorMessage={STRIPE}
        />
      );
      expect(screen.getByTestId("missing-module-hint")).toHaveTextContent("stripe");
      expect(screen.queryByTestId("action-edit-secrets")).not.toBeInTheDocument();
      expect(screen.getByTestId("action-retry-deployment")).toBeInTheDocument();
    });

    it("for an unexplained failure: keeps Edit secrets and shows no package hint", () => {
      render(
        <RemediationAgentView
          deploymentId="dep-test"
          pipelineState="FAILED"
          failureClass="APP_RUNTIME_ERROR"
          errorMessage="Process exited with code 1"
        />
      );
      expect(screen.getByTestId("action-edit-secrets")).toBeInTheDocument();
      expect(screen.queryByTestId("missing-module-hint")).not.toBeInTheDocument();
    });

    it("never claims a clean build when no fix exists", () => {
      render(
        <RemediationAgentView deploymentId="dep-test" pipelineState="FAILED" errorMessage="boom" />
      );
      expect(screen.queryByText(/Clean Build/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/verification gates passed/i)).not.toBeInTheDocument();
    });

    it("before the first AI attempt: diagnosis and the fix button, no empty panels (D5)", () => {
      render(
        <RemediationAgentView deploymentId="dep-test" pipelineState="FAILED" errorMessage="boom" />
      );
      expect(screen.getByTestId("what-to-do-next-card")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Run remediation/i })).toBeInTheDocument();
      expect(screen.queryByTestId("agent-reasoning-flow")).not.toBeInTheDocument();
      expect(screen.queryByText(/No remediation runs recorded yet/i)).not.toBeInTheDocument();
      expect(screen.queryByText("Agent Audit Stream")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Open Pull Request/i })).not.toBeInTheDocument();
      // The fix animation runs only while the AI is working.
      expect(screen.queryByTestId("remediation-activity-graphic")).not.toBeInTheDocument();
      // No attempt has run, so no attempt counter or diff stats.
      expect(screen.queryByText(/Attempt 1 of 3/)).not.toBeInTheDocument();
      expect(screen.queryByText(/insertions/)).not.toBeInTheDocument();
    });
  });

  it("offers Open Pull Request only when there is a change to propose (D5)", () => {
    const { rerender } = render(<GitDiffStudio changes={[]} onOpenPr={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /Open Pull Request/i })).not.toBeInTheDocument();
    rerender(<GitDiffStudio changes={mockChanges.changes} onOpenPr={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Open Pull Request/i })).toBeInTheDocument();
  });
});
