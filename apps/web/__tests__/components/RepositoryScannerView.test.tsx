import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import RepositoryScannerView from "../../components/scanner/RepositoryScannerView";
import { deploymentsApi } from "../../lib/api/deploymentsApi";
import { DeploymentRecord, ScanReport } from "../../lib/api/types";

vi.mock("../../lib/api/deploymentsApi", () => ({
  deploymentsApi: {
    submitSecrets: vi.fn(),
    approve: vi.fn(),
    redeploy: vi.fn(),
  },
}));

describe("RepositoryScannerView Component", () => {
  const mockReport: ScanReport = {
    repository_name: "test-org/fastapi-app",
    commit_sha: "c8e2b14",
    deployment_ready: false,
    blocking_count: 1,
    warning_count: 1,
    issues: [
      {
        id: "DOCKERFILE_MISSING",
        category: "Build",
        severity: "error",
        deployment_blocking: true,
        component: "Backend",
        message: "No Dockerfile found in repository root.",
        remediable_by_agent: true,
        target_path: "Dockerfile",
        line_number: 1,
        actions: ["Generate multi-stage Dockerfile"],
      },
      {
        id: "PORT_BINDING_WARNING",
        category: "Networking",
        severity: "warning",
        deployment_blocking: false,
        component: "Server",
        message: "Server bind address is 127.0.0.1.",
        remediable_by_agent: true,
        target_path: "main.py",
        line_number: 20,
        actions: ["Bind to 0.0.0.0"],
      },
    ],
    raw_analysis: {
      components: [
        {
          name: "FastAPI Backend",
          type: "Backend Web Service",
          framework: "FastAPI",
          language: "Python 3.12",
          port: 8000,
          entry_point: "main.py",
        },
      ],
      database: {
        detected: true,
        type: "PostgreSQL 16",
      },
      environment: {
        required_variables: ["DATABASE_URL"],
        missing_variables: ["DATABASE_URL"],
      },
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders framework classification and database detection correctly", () => {
    render(<RepositoryScannerView deploymentId="dep-1" scanReport={mockReport} />);

    expect(screen.getByText("Repository Scanner")).toBeInTheDocument();
    expect(screen.getByText("FastAPI")).toBeInTheDocument();
    expect(screen.getByText("PostgreSQL 16")).toBeInTheDocument();
    expect(screen.getByText(/SHA: c8e2b14/)).toBeInTheDocument();
    expect(screen.getByText("1 Missing")).toBeInTheDocument();
  });

  it("renders issues and filters by severity", () => {
    render(<RepositoryScannerView deploymentId="dep-1" scanReport={mockReport} />);

    expect(screen.getByText("DOCKERFILE_MISSING")).toBeInTheDocument();
    expect(screen.getByText("PORT_BINDING_WARNING")).toBeInTheDocument();

    // Filter by BLOCKER
    const blockerTab = screen.getByRole("button", { name: /BLOCKER/i });
    fireEvent.click(blockerTab);

    expect(screen.getByText("DOCKERFILE_MISSING")).toBeInTheDocument();
    expect(screen.queryByText("PORT_BINDING_WARNING")).not.toBeInTheDocument();

    // Filter by WARNING
    const warningTab = screen.getByRole("button", { name: /^WARNING/i });
    fireEvent.click(warningTab);

    expect(screen.queryByText("DOCKERFILE_MISSING")).not.toBeInTheDocument();
    expect(screen.getByText("PORT_BINDING_WARNING")).toBeInTheDocument();
  });

  it("expands issue details and shows remediation recommendations on click", () => {
    render(<RepositoryScannerView deploymentId="dep-1" scanReport={mockReport} />);

    const issueCard = screen.getByText("DOCKERFILE_MISSING");
    fireEvent.click(issueCard);

    expect(screen.getByText("Recommended Remediation Steps")).toBeInTheDocument();
    expect(screen.getByText("Generate multi-stage Dockerfile")).toBeInTheDocument();
    expect(
      screen.getByText(/This blocker will be autonomously repaired by the Remediation Agent/)
    ).toBeInTheDocument();
  });

  it("opens secrets drawer and submits encrypted secret", async () => {
    vi.mocked(deploymentsApi.submitSecrets).mockResolvedValue({
      keys: ["DATABASE_URL"],
      missing: [],
      state: "CONFIGURATION_READY",
    });

    const onSecretsUpdated = vi.fn();
    render(
      <RepositoryScannerView
        deploymentId="dep-1"
        scanReport={mockReport}
        onSecretsUpdated={onSecretsUpdated}
      />
    );

    const manageSecretsBtn = screen.getByRole("button", { name: /Manage Secrets/i });
    fireEvent.click(manageSecretsBtn);

    expect(screen.getByText("Add Secret Variable")).toBeInTheDocument();

    const keyInput = screen.getByPlaceholderText("e.g. DATABASE_URL");
    const valInput = screen.getByPlaceholderText("postgresql://user:pass@localhost:5432/db");

    fireEvent.change(keyInput, { target: { value: "DATABASE_URL" } });
    fireEvent.change(valInput, { target: { value: "postgresql://localhost:5432/testdb" } });

    const saveBtn = screen.getByRole("button", { name: /Save Secret/i });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(deploymentsApi.submitSecrets).toHaveBeenCalledWith("dep-1", {
        DATABASE_URL: "postgresql://localhost:5432/testdb",
      });
      expect(onSecretsUpdated).toHaveBeenCalled();
    });
  });

  describe("deployment awaiting approval", () => {
    const awaitingApproval = {
      id: "dep-1",
      state: "AWAITING_APPROVAL",
      version: 3,
      slug: "fastapi-app",
      url: "",
      repository: { full_name: "test-org/fastapi-app" },
    } as unknown as DeploymentRecord;

    it("opens the sign-off dialog instead of approving directly", () => {
      vi.mocked(deploymentsApi.approve).mockClear();
      const onOpenApprovalGate = vi.fn();
      render(
        <RepositoryScannerView
          deploymentId="dep-1"
          deployment={awaitingApproval}
          scanReport={mockReport}
          onOpenApprovalGate={onOpenApprovalGate}
        />
      );

      fireEvent.click(screen.getByRole("button", { name: /Review & Approve Deployment/i }));

      expect(onOpenApprovalGate).toHaveBeenCalledTimes(1);
      expect(deploymentsApi.approve).not.toHaveBeenCalled();
    });

    it("hides the approve button when no sign-off dialog is available", () => {
      render(
        <RepositoryScannerView
          deploymentId="dep-1"
          deployment={awaitingApproval}
          scanReport={mockReport}
        />
      );

      expect(screen.queryByRole("button", { name: /Approve/i })).not.toBeInTheDocument();
      expect(deploymentsApi.approve).not.toHaveBeenCalled();
    });
  });

  describe("blocked deployments", () => {
    const blocked = (block_reason: string, error: string) =>
      ({
        id: "dep-1",
        state: "BLOCKED",
        version: 4,
        slug: "fastapi-app",
        url: "",
        error,
        block_reason,
        repository: { full_name: "test-org/fastapi-app" },
      }) as unknown as DeploymentRecord;

    it("never approves a security finding; explains it and offers a re-run", async () => {
      vi.mocked(deploymentsApi.approve).mockClear();
      vi.mocked(deploymentsApi.redeploy).mockResolvedValue({} as never);
      render(
        <RepositoryScannerView
          deploymentId="dep-1"
          deployment={blocked("security_finding", "Security blocker detected: AWS key in config.py")}
          scanReport={mockReport}
          onOpenApprovalGate={vi.fn()}
        />
      );

      expect(screen.getByTestId("scanner-block-reason")).toHaveTextContent(/security finding/i);
      expect(screen.getByTestId("scanner-block-reason")).toHaveTextContent(/AWS key in config\.py/);
      expect(screen.queryByRole("button", { name: /Approve/i })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /Re-run Pipeline/i }));
      await waitFor(() => expect(deploymentsApi.redeploy).toHaveBeenCalledWith("dep-1"));
      expect(deploymentsApi.approve).not.toHaveBeenCalled();
    });

    it("shows the error if the re-run fails instead of failing silently", async () => {
      vi.mocked(deploymentsApi.redeploy).mockRejectedValue(new Error("Pipeline busy"));
      render(
        <RepositoryScannerView
          deploymentId="dep-1"
          deployment={blocked("tests_failed", "Test suite did not pass against final artifact")}
          scanReport={mockReport}
        />
      );

      fireEvent.click(screen.getByRole("button", { name: /Re-run Pipeline/i }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Pipeline busy");
    });

    it("treats a block that only waits for sign-off as an approval wait", () => {
      const onOpenApprovalGate = vi.fn();
      render(
        <RepositoryScannerView
          deploymentId="dep-1"
          deployment={blocked("awaiting_signoff", "Deployment requires explicit manual approval sign-off")}
          scanReport={mockReport}
          onOpenApprovalGate={onOpenApprovalGate}
        />
      );

      expect(screen.queryByTestId("scanner-block-reason")).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /Review & Approve Deployment/i }));
      expect(onOpenApprovalGate).toHaveBeenCalledTimes(1);
    });
  });

  it("says plainly when blocking issues can't be fixed automatically", () => {
    const report: ScanReport = {
      ...mockReport,
      issues: [
        ...mockReport.issues,
        {
          id: "SECRET_IN_REPO",
          category: "Security",
          severity: "error",
          deployment_blocking: true,
          component: "Backend",
          message: "A secret is committed in config.py.",
          remediable_by_agent: false,
          target_path: "config.py",
          line_number: 3,
          actions: [],
        },
      ],
    };
    render(<RepositoryScannerView deploymentId="dep-1" scanReport={report} />);

    const notice = screen.getByTestId("scanner-unresolved-blockers");
    expect(notice).toHaveTextContent(/1 blocking issue can't be fixed automatically/);
    expect(notice).toHaveTextContent("A secret is committed in config.py.");
    expect(notice).toHaveTextContent(/still deploys for now/);
  });

  it("says so when a new scan can't be started, instead of doing nothing", async () => {
    vi.mocked(deploymentsApi.redeploy).mockRejectedValueOnce(new Error("Failed to fetch"));
    render(
      <RepositoryScannerView
        deploymentId="dep-1"
        deployment={{ id: "dep-1", state: "FAILED", version: 1, repository: { full_name: "o/r" } } as DeploymentRecord}
        scanReport={mockReport}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /Re-Scan Repository/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't start a new scan");
  });

  describe("cards follow the deployment, not only the scan (D1)", () => {
    const cleanReport: ScanReport = {
      ...mockReport,
      blocking_count: 0,
      warning_count: 2,
      issues: [],
      raw_analysis: {
        ...mockReport.raw_analysis,
        environment: { required_variables: [], missing_variables: [] },
      },
    };
    const dep = (state: DeploymentRecord["state"]): DeploymentRecord => ({
      id: "dep-1",
      repository: { full_name: "test-org/fastapi-app" },
      state,
      version: 1,
    });

    it("shows secrets missing right now, even when the scan found none", () => {
      render(
        <RepositoryScannerView
          deploymentId="dep-1"
          deployment={dep("AWAITING_SECRETS")}
          scanReport={cleanReport}
          missingSecrets={["STRIPE_SECRET_KEY", "SMTP_PASSWORD"]}
        />
      );
      expect(screen.getByText("2 Missing")).toBeInTheDocument();
      expect(screen.queryByText("All Secrets Ready")).not.toBeInTheDocument();
      expect(screen.getByTestId("scanner-readiness-state")).toHaveTextContent("Waiting for secrets");
    });

    it("does not say Ready to Deploy on a failed run", () => {
      render(
        <RepositoryScannerView
          deploymentId="dep-1"
          deployment={dep("FAILED")}
          scanReport={cleanReport}
          missingSecrets={[]}
        />
      );
      expect(screen.getByTestId("scanner-readiness-state")).toHaveTextContent("Scan passed, deploy failed");
      expect(screen.queryByText("Ready to Deploy")).not.toBeInTheDocument();
    });

    it("says Ready to Deploy when nothing blocks and nothing is missing", () => {
      render(
        <RepositoryScannerView
          deploymentId="dep-1"
          deployment={dep("CONFIGURATION_READY")}
          scanReport={cleanReport}
          missingSecrets={[]}
        />
      );
      expect(screen.getByTestId("scanner-readiness-state")).toHaveTextContent("Ready to Deploy");
    });

    it("shows no readiness score before the scan has run", () => {
      render(<RepositoryScannerView deploymentId="dep-1" deployment={dep("SCANNING")} scanReport={null} />);
      expect(screen.getByTestId("readiness-score-pending")).toBeInTheDocument();
      expect(screen.getByTestId("scanner-readiness-state")).toHaveTextContent("Scan Queued");
    });
  });
});
