import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describeDeploymentState } from "../../lib/deployment/stateCopy";
import DeploymentProgressHero from "../../components/deployment/DeploymentProgressHero";
import TechnicalDetailsDrawer from "../../components/ui/TechnicalDetailsDrawer";
import PipelineStageStepper from "../../components/deployment/PipelineStageStepper";
import WizardTopologySvg from "../../components/projects/new/WizardTopologySvg";
import Navbar from "../../components/layout/Navbar";

const pushMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
    replace: vi.fn(),
  }),
  usePathname: () => "/projects/dep-123/deploy",
  useSearchParams: () => new URLSearchParams(),
}));

describe("Deployment UX Upgrade — State Intelligence, SVG Scenes & Responsive Navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("maps every critical DeploymentState to human-friendly copy and bespoke SVG scene", () => {
    const scan = describeDeploymentState("SCANNING");
    expect(scan.scene).toBe("ast-scan");
    expect(scan.stageIndex).toBe(1);
    expect(scan.headline).toMatch(/Scanning framework/i);

    const secrets = describeDeploymentState("AWAITING_SECRETS");
    expect(secrets.scene).toBe("secrets-vault");
    expect(secrets.isActionRequired).toBe(true);
    expect(secrets.primaryAction?.kind).toBe("configure-secrets");

    const building = describeDeploymentState("BUILDING");
    expect(building.scene).toBe("sandbox-enclave");
    expect(building.stageIndex).toBe(2);

    const repair = describeDeploymentState("REMEDIATING");
    expect(repair.scene).toBe("ai-remediation");
    expect(repair.stageIndex).toBe(3);

    const gate = describeDeploymentState("AWAITING_APPROVAL");
    expect(gate.scene).toBe("gatekeeper-seal");
    expect(gate.primaryAction?.kind).toBe("review-gate");

    const live = describeDeploymentState("LIVE");
    expect(live.scene).toBe("live-ingress");
    expect(live.progressPct).toBe(100);
    expect(live.isTerminal).toBe(true);

    const failed = describeDeploymentState("FAILED");
    expect(failed.scene).toBe("fault-diagnostic");
    expect(failed.primaryAction?.kind).toBe("retry");
  });

  it("renders DeploymentProgressHero with its primary gate action and no second progress display", () => {
    const onOpenGate = vi.fn();
    render(
      <DeploymentProgressHero
        projectId="dep-123"
        overrideState="AWAITING_APPROVAL"
        elapsedSeconds={42}
        onOpenGateModal={onOpenGate}
      />
    );

    expect(
      screen.getByRole("heading", { name: /Ready to launch — awaiting your sign-off/i })
    ).toBeInTheDocument();
    // State changes are announced through a dedicated status region, not the whole (ticking) card.
    expect(screen.getByTestId("hero-status-announcer")).toHaveTextContent(/Ready to launch/i);
    // The header's stage cards are the one progress display: no picture, no % meter here.
    expect(screen.queryByTestId("stage-canvas-gatekeeper-seal")).not.toBeInTheDocument();
    expect(screen.queryByText(/%$/)).not.toBeInTheDocument();

    const cta = screen.getByRole("button", {
      name: /Review & Approve Deploy/i,
    });
    fireEvent.click(cta);
    expect(onOpenGate).toHaveBeenCalledTimes(1);
  });

  it("guards Cancel Run inside DeploymentProgressHero with ConfirmDialog", async () => {
    const onCancel = vi.fn().mockResolvedValue(undefined);
    render(
      <DeploymentProgressHero
        projectId="dep-123"
        overrideState="BUILDING"
        onCancel={onCancel}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Cancel Run/i }));
    expect(
      screen.getByText(/Cancel active deployment run\?/i)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Cancel Deployment/i }));
    await waitFor(() => {
      expect(onCancel).toHaveBeenCalledTimes(1);
    });
  });

  it("collapses low-level SSE and container metadata inside TechnicalDetailsDrawer by default", () => {
    const onReconnect = vi.fn();
    render(
      <TechnicalDetailsDrawer
        streamStatus="connected"
        onReconnectStream={onReconnect}
        items={[
          { label: "Sandbox / Container", value: "sbx-cnt-777" },
          { label: "Target Port", value: ":8000" },
        ]}
      />
    );

    expect(screen.queryByText("sbx-cnt-777")).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: /Technical Telemetry & Stream Diagnostics/i,
      })
    );
    expect(screen.getByText("sbx-cnt-777")).toBeInTheDocument();
    expect(screen.getByText(":8000")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Reconnect SSE/i }));
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });

  it("links PipelineStageStepper cards directly to matching workspace views", () => {
    render(
      <PipelineStageStepper
        currentState="BUILDING"
        projectId="dep-123"
        activeTab="overview"
      />
    );

    const remediationLink = screen.getByRole("link", {
      name: /3\. AI Remediation/i,
    });
    expect(remediationLink).toHaveAttribute("href", "/projects/dep-123/fixes");

    const deployLink = screen.getByRole("link", {
      name: /4\. Production Deploy/i,
    });
    expect(deployLink).toHaveAttribute("href", "/projects/dep-123/live");
  });

  it("renders WizardTopologySvg dynamically for MONO and DUAL repository layouts", () => {
    const { rerender } = render(
      <WizardTopologySvg
        step={1}
        archMode="MONO"
        targetRepo="agentcloud/demo-fastapi"
        branch="main"
        frontendBranch="main"
        frameworkPreset="FASTAPI"
        requireManualGate={true}
      />
    );

    expect(screen.getByText("Single / Monorepo")).toBeInTheDocument();
    expect(screen.getByText("FASTAPI")).toBeInTheDocument();

    rerender(
      <WizardTopologySvg
        step={2}
        archMode="DUAL"
        targetRepo="acme/api-service"
        targetFrontendRepo="acme/web-ui"
        branch="main"
        frontendBranch="develop"
        frameworkPreset="NEXTJS"
        requireManualGate={false}
      />
    );

    expect(screen.getByText("Dual-Repo Bridge")).toBeInTheDocument();
    expect(screen.getByText("AUTO-PROMOTE", { exact: false })).toBeTruthy();
  });

  it("toggles responsive mobile navigation drawer in Navbar", () => {
    render(<Navbar />);

    expect(screen.queryByTestId("mobile-nav-drawer")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("mobile-nav-toggle"));
    expect(screen.getByTestId("mobile-nav-drawer")).toBeInTheDocument();
  });
});
