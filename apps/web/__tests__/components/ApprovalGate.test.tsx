import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import GatekeeperModal from "../../components/deployment/GatekeeperModal";
import { deploymentsApi } from "../../lib/api/deploymentsApi";
import { TestQueryProvider } from "../testUtils";

// Approval is a sign-off on one exact sealed build. These tests pin down that
// no screen can approve a deployment without that build's digest.

const push = vi.fn();
let deploymentState = "AWAITING_APPROVAL";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "dep-1" }),
  useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/projects/dep-1/settings",
}));

vi.mock("../../lib/api/deploymentsApi", () => ({
  deploymentsApi: {
    approve: vi.fn(),
    reject: vi.fn(),
    start: vi.fn(),
    getDeployment: vi.fn(),
    getSecrets: vi.fn(),
    getRemediationChanges: vi.fn(),
  },
}));

vi.mock("../../lib/api/projectsApi", () => ({
  projectsApi: { getById: vi.fn().mockRejectedValue(new Error("not found")) },
}));

vi.mock("../../lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/api/client")>()),
  apiRequest: vi.fn(),
}));


vi.mock("../../lib/hooks/useDeploymentStream", () => ({
  useDeploymentStream: () => ({ state: null, connectionStatus: "idle" }),
}));

// Page chrome is irrelevant here and pulls in unrelated providers.
vi.mock("../../components/layout/AppShell", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/deployment/ProjectWorkspaceHeader", () => ({ default: () => null }));
vi.mock("../../components/deployment/DeploymentStageCanvas", () => ({ default: () => null }));

describe("GatekeeperModal (sign-off dialog)", () => {
  beforeEach(() => {
    vi.mocked(deploymentsApi.approve).mockReset();
  });

  it("sends the reviewed artifact hash with the approval", async () => {
    vi.mocked(deploymentsApi.approve).mockResolvedValue({
      deployment_id: "dep-1",
      state: "DEPLOYING",
    });
    const onApproved = vi.fn();
    const onClose = vi.fn();
    render(
      <GatekeeperModal
        isOpen
        deploymentId="dep-1"
        artifactHash="sha256-abc"
        onClose={onClose}
        onApproved={onApproved}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Approve & Deploy/i }));

    await waitFor(() => {
      expect(deploymentsApi.approve).toHaveBeenCalledWith("dep-1", "Web Operator", {
        artifactHash: "sha256-abc",
        repairsFingerprint: undefined,
      });
      expect(onApproved).toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
    });
  });

  it("without a build digest, shows the AI repairs and approves exactly those", async () => {
    // Real repos reach approval right after AI repairs, before any build
    // exists. The dialog must show the repairs and bind approval to them.
    vi.mocked(deploymentsApi.getRemediationChanges).mockResolvedValue({
      deployment_id: "dep-1",
      state: "AWAITING_APPROVAL",
      summary: { files_added: 1, files_modified: 1, files_deleted: 0, total_insertions: 9, total_deletions: 2 },
      changes: [
        { file_path: "Dockerfile", change_type: "added", insertions: 7, deletions: 0, diff: "" },
        { file_path: "main.py", change_type: "modified", insertions: 2, deletions: 2, diff: "" },
      ],
      fingerprint: "sha256:reviewed",
    });
    vi.mocked(deploymentsApi.approve).mockResolvedValue({ deployment_id: "dep-1", state: "CONFIGURATION_READY" });
    render(<GatekeeperModal isOpen deploymentId="dep-1" artifactHash={null} onClose={vi.fn()} />);

    expect(screen.getByRole("dialog", { name: /Approve AI Repairs/i })).toBeInTheDocument();
    expect(await screen.findByText(/2 files changed/)).toBeInTheDocument();
    expect(screen.getByText(/main\.py/)).toBeInTheDocument();
    // No build exists yet, so no made-up build checklist.
    expect(screen.queryByText(/100% Passed/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Approve Repairs & Continue/i }));
    await waitFor(() =>
      expect(deploymentsApi.approve).toHaveBeenCalledWith("dep-1", "Web Operator", {
        artifactHash: null,
        repairsFingerprint: "sha256:reviewed",
      })
    );
  });

  it("still allows approving repairs if they could not be loaded (server logs it)", async () => {
    vi.mocked(deploymentsApi.getRemediationChanges).mockRejectedValue(new Error("offline"));
    vi.mocked(deploymentsApi.approve).mockResolvedValue({ deployment_id: "dep-1", state: "CONFIGURATION_READY" });
    render(<GatekeeperModal isOpen deploymentId="dep-1" artifactHash={null} onClose={vi.fn()} />);

    expect(await screen.findByText(/Couldn't load the repairs/)).toBeInTheDocument();
    const approve = screen.getByRole("button", { name: /Approve Repairs & Continue/i });
    expect(approve).toBeEnabled();
  });

  it("is announced as a modal dialog named by its title", () => {
    render(<GatekeeperModal isOpen deploymentId="dep-1" artifactHash="sha256-abc" onClose={vi.fn()} />);

    const dialog = screen.getByRole("dialog", { name: /Pre-Deployment Sign-Off Gate/i });
    expect(dialog).toHaveAttribute("aria-modal", "true");
  });

  it("closes on Escape", () => {
    const onClose = vi.fn();
    render(<GatekeeperModal isOpen deploymentId="dep-1" artifactHash="sha256-abc" onClose={onClose} />);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("Secrets & Settings page", () => {
  beforeEach(() => {
    push.mockReset();
    vi.mocked(deploymentsApi.approve).mockReset();
    vi.mocked(deploymentsApi.start).mockReset();
    vi.mocked(deploymentsApi.getSecrets).mockResolvedValue({
      keys: [],
      missing: [],
      items: [],
    } as never);
    vi.mocked(deploymentsApi.getDeployment).mockImplementation(async () => ({
      id: "dep-1",
      state: deploymentState,
      version: 2,
      slug: "app",
      url: "",
      approved_artifact_hash: "sha256-abc",
      repository: { full_name: "org/app" },
    }) as never);
  });

  async function renderSettings() {
    const { default: SettingsPage } = await import(
      "../../app/(workspace)/projects/[id]/settings/page"
    );
    render(<SettingsPage />, { wrapper: TestQueryProvider });
    await waitFor(() => expect(deploymentsApi.getDeployment).toHaveBeenCalled());
  }

  it("never approves or starts a deployment awaiting sign-off; it opens the pipeline page", async () => {
    deploymentState = "AWAITING_APPROVAL";
    await renderSettings();

    fireEvent.click(await screen.findByRole("button", { name: /Continue to Deploy Pipeline/i }));

    expect(push).toHaveBeenCalledWith("/projects/dep-1/deploy");
    expect(deploymentsApi.approve).not.toHaveBeenCalled();
    expect(deploymentsApi.start).not.toHaveBeenCalled();
  });

  it("goes to the live page when the app is already running", async () => {
    deploymentState = "RUNNING";
    await renderSettings();

    fireEvent.click(await screen.findByRole("button", { name: /View Live Link Confirmation/i }));

    expect(push).toHaveBeenCalledWith("/projects/dep-1/live");
    expect(deploymentsApi.approve).not.toHaveBeenCalled();
  });
});
