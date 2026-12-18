import type { ReactElement } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
import { TestQueryProvider } from "../testUtils";
import FinalDeploymentView from "../../components/deployment/FinalDeploymentView";

const render = (ui: ReactElement) => rtlRender(ui, { wrapper: TestQueryProvider });
import { deploymentsApi } from "../../lib/api/deploymentsApi";
import { DeploymentRecord } from "../../lib/api/types";

vi.mock("../../lib/api/deploymentsApi", () => ({
  deploymentsApi: {
    start: vi.fn(),
    stop: vi.fn(),
    redeploy: vi.fn(),
    getLogs: vi.fn().mockResolvedValue(""),
  },
}));

describe("FinalDeploymentView Component", () => {
  const mockDeployment: DeploymentRecord = {
    id: "dep-prod-1",
    repository: { full_name: "test-org/prod-app" },
    state: "RUNNING",
    version: 2,
    slug: "prod-service",
    url: "http://prod-service.apps.localhost:8080",
    deployment_handle: {
      deployment_id: "dep-prod-1",
      artifact_hash: "sha-999",
      container_id: "agentcloud-app-test99",
      url: "http://prod-service.apps.localhost:8080",
      health_status: "HEALTHY",
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders production URL, open application link, and container ID", () => {
    render(<FinalDeploymentView deploymentId="dep-prod-1" deployment={mockDeployment} />);

    expect(screen.getByText("Live Production Deployment")).toBeInTheDocument();
    expect(screen.getByText("http://prod-service.apps.localhost:8080")).toBeInTheDocument();
    expect(screen.getByText("agentcloud-app-test99")).toBeInTheDocument();
    expect(screen.getByText(/HEALTHY/i)).toBeInTheDocument();

    const openLink = screen.getByRole("link", { name: /Open Application/i });
    expect(openLink).toHaveAttribute("href", "http://prod-service.apps.localhost:8080");
  });

  it("copies URL to clipboard on copy button click", async () => {
    render(<FinalDeploymentView deploymentId="dep-prod-1" deployment={mockDeployment} />);

    const copyBtn = screen.getByRole("button", { name: /^Copy$/i });
    fireEvent.click(copyBtn);

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      "http://prod-service.apps.localhost:8080"
    );
    await waitFor(() => {
      expect(screen.getByText("Copied")).toBeInTheDocument();
    });
  });

  it("handles Stop Container and Start Container toggling", async () => {
    vi.mocked(deploymentsApi.stop).mockResolvedValue({ ...mockDeployment, state: "RUNNING" });
    vi.mocked(deploymentsApi.start).mockResolvedValue({ ...mockDeployment, state: "RUNNING" });

    render(<FinalDeploymentView deploymentId="dep-prod-1" deployment={mockDeployment} />);

    const stopBtn = screen.getByRole("button", { name: /Stop Container/i });
    fireEvent.click(stopBtn);

    await waitFor(() => {
      expect(deploymentsApi.stop).toHaveBeenCalledWith("dep-prod-1");
      expect(screen.getByRole("button", { name: /Start Container/i })).toBeInTheDocument();
    });
  });

  it("handles Redeploy button click", async () => {
    vi.mocked(deploymentsApi.redeploy).mockResolvedValue({ ...mockDeployment, state: "CLONING" });

    render(<FinalDeploymentView deploymentId="dep-prod-1" deployment={mockDeployment} />);

    const redeployBtn = screen.getByRole("button", { name: /Redeploy Latest/i });
    fireEvent.click(redeployBtn);

    await waitFor(() => {
      expect(deploymentsApi.redeploy).toHaveBeenCalledWith("dep-prod-1");
    });
  });

  it("filters runtime logs by log level buttons", () => {
    render(<FinalDeploymentView deploymentId="dep-prod-1" deployment={mockDeployment} />);

    expect(screen.getByText("Container Runtime Log Stream")).toBeInTheDocument();

    // Click ERROR filter
    const errorBtn = screen.getByRole("button", { name: "ERROR" });
    fireEvent.click(errorBtn);

    expect(
      screen.queryByText(/Traefik router registered rule/i)
    ).not.toBeInTheDocument();

    // Switch back to ALL
    const allBtn = screen.getByRole("button", { name: "ALL" });
    fireEvent.click(allBtn);

    expect(
      screen.getByText(/Traefik router registered rule/i)
    ).toBeInTheDocument();
  });

  it("shows paused missing-secrets banner instead of Config ready when AWAITING_SECRETS", () => {
    render(
      <FinalDeploymentView
        deploymentId="dep-secrets-1"
        deployment={{ ...mockDeployment, state: "AWAITING_SECRETS" }}
      />
    );

    expect(
      screen.getByText(/Paused: Waiting for Missing Secrets/i)
    ).toBeInTheDocument();
  });
});
