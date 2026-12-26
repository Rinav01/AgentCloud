import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import GatekeeperModal from "../../components/deployment/GatekeeperModal";
import RepositoryScannerView from "../../components/scanner/RepositoryScannerView";
import { deploymentsApi } from "../../lib/api/deploymentsApi";
import { apiRequest } from "../../lib/api/client";
import { projectsApi } from "../../lib/api/projectsApi";
import { TestQueryProvider } from "../testUtils";

// The UI must show only what the backend reported. Unknown values say so;
// nothing claims success, a port, a framework or a save that didn't happen.

const toast = vi.fn();
let liveDeployment: Record<string, unknown> | null = null;

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "dep-1" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/projects/dep-1",
}));

vi.mock("../../components/ui/ToastProvider", () => ({ useToast: () => ({ toast, dismiss: vi.fn() }) }));

vi.mock("../../lib/api/deploymentsApi", () => ({
  deploymentsApi: {
    approve: vi.fn(),
    reject: vi.fn(),
    getDeployment: vi.fn(),
    getSecrets: vi.fn(),
    deleteSecret: vi.fn(),
    getRemediationChanges: vi.fn(),
    submitSecrets: vi.fn(),
  },
}));
vi.mock("../../lib/api/projectsApi", () => ({ projectsApi: { getById: vi.fn() } }));
vi.mock("../../lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/api/client")>()),
  apiRequest: vi.fn(),
}));

vi.mock("../../lib/hooks/useDeploymentStream", () => ({
  useDeploymentStream: () => ({ state: null, connectionStatus: "idle" }),
}));

vi.mock("../../components/layout/AppShell", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/deployment/ProjectWorkspaceHeader", () => ({ default: () => null }));
// The Live tab's diagram shows the port; render what it is given, to check nothing is invented.
vi.mock("../../components/deployment/DeploymentStageCanvas", () => ({
  default: ({ port }: { port?: number | null }) => <p data-testid="canvas-port">{port ? `:${port}` : "no port"}</p>,
}));
vi.mock("../../components/deployment/FinalDeploymentView", () => ({ default: () => null }));
vi.mock("../../components/services/DeploymentOrchestrationView", () => ({ ConfettiBurst: () => null }));
vi.mock("../../components/ui/TechnicalDetailsDrawer", () => ({
  default: ({ items }: { items: Array<{ label: string; value: string }> }) => (
    <dl>
      {items.map((i) => (
        <div key={i.label}>
          <dt>{i.label}</dt>
          <dd>{i.value}</dd>
        </div>
      ))}
    </dl>
  ),
}));

beforeEach(() => {
  toast.mockReset();
  liveDeployment = null;
});

describe("Live tab", () => {
  async function renderLive() {
    const { default: LivePage } = await import("../../app/(workspace)/projects/[id]/live/page");
    vi.mocked(deploymentsApi.getDeployment).mockResolvedValue(liveDeployment as never);
    render(<LivePage />, { wrapper: TestQueryProvider });
    await screen.findAllByText(/org\/app/);
  }

  it("doesn't invent a health result, port or container when none was reported", async () => {
    liveDeployment = {
      id: "dep-1",
      state: "RUNNING",
      version: 5,
      slug: "app",
      url: "https://app.example.test",
      repository: { full_name: "org/app" },
    };
    await renderLive();

    expect(screen.queryByText(/HTTP 200 OK/)).not.toBeInTheDocument();
    expect(screen.queryByText(/HEALTH VERIFIED/)).not.toBeInTheDocument();
    expect(screen.getAllByText("Health check not reported").length).toBeGreaterThan(0);
    // No port reported: the diagram gets none (no made-up :3000). The container ID is
    // covered by FinalDeploymentView's tests ("Not reported").
    expect(screen.getByTestId("canvas-port")).toHaveTextContent("no port");
    expect(screen.queryByText(":3000")).not.toBeInTheDocument();
  });

  it("shows the reported health check when there is one", async () => {
    liveDeployment = {
      id: "dep-1",
      state: "RUNNING",
      version: 5,
      slug: "app",
      url: "https://app.example.test",
      repository: { full_name: "org/app" },
      last_test_result: { passed: true, probe_status: "HTTP 200 OK", probe_latency_ms: 42, port: 8080 },
    };
    await renderLive();

    expect(screen.getByText(/HEALTH VERIFIED/)).toBeInTheDocument();
    expect(screen.getAllByText("HTTP 200 OK (42ms)").length).toBeGreaterThan(0);
    expect(screen.getByTestId("canvas-port")).toHaveTextContent(":8080");
  });

  it("says so when copying the link fails", async () => {
    liveDeployment = {
      id: "dep-1",
      state: "RUNNING",
      version: 5,
      slug: "app",
      url: "https://app.example.test",
      repository: { full_name: "org/app" },
    };
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
    await renderLive();

    fireEvent.click(screen.getByRole("button", { name: /Copy Live Link/i }));
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ tone: "error", title: "Couldn't copy the link" }))
    );
  });
});

describe("Sign-off dialog release checklist", () => {
  it("shows reported results instead of fixed success values", () => {
    render(
      <GatekeeperModal
        isOpen
        deploymentId="dep-1"
        artifactHash="sha256-abc"
        testsPassed={false}
        blockingCount={2}
        onClose={vi.fn()}
      />
    );
    const rows = screen.getAllByTestId("gate-check-row").map((r) => r.textContent);
    expect(rows).toEqual(["Sandbox testsFailed", "AI repairsNot reported", "Blocking scan issues2"]);
    expect(screen.queryByText("100% Passed")).not.toBeInTheDocument();
    expect(screen.queryByText("0 Critical Blockers")).not.toBeInTheDocument();
  });

  it("says 'Not reported' for every check it has no data for", () => {
    render(<GatekeeperModal isOpen deploymentId="dep-1" artifactHash="sha256-abc" onClose={vi.fn()} />);
    expect(screen.getAllByText("Not reported")).toHaveLength(3);
  });
});

describe("Scanner with no detected components", () => {
  it("says 'Not detected' instead of guessing Express on Node", () => {
    render(
      <RepositoryScannerView
        deploymentId="dep-1"
        scanReport={{
          repository_name: "org/app",
          commit_sha: "abc1234",
          deployment_ready: true,
          blocking_count: 0,
          warning_count: 0,
          issues: [],
          raw_analysis: { components: [] },
        }}
      />
    );
    expect(screen.queryByText(/Express/)).not.toBeInTheDocument();
    expect(screen.queryByText(/mongoose/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/JavaScript \(Node\.js\)/)).not.toBeInTheDocument();
  });
});

describe("Secrets & Settings", () => {
  async function renderSettings() {
    const { default: SettingsPage } = await import("../../app/(workspace)/projects/[id]/settings/page");
    render(<SettingsPage />, { wrapper: TestQueryProvider });
  }

  beforeEach(() => {
    vi.mocked(deploymentsApi.getSecrets).mockResolvedValue({ keys: [], missing: [], items: [] } as never);
    vi.mocked(apiRequest).mockReset();
  });

  it("for a deployment: the name is read-only, there's no fake save, and rules are read-only facts", async () => {
    vi.mocked(deploymentsApi.getDeployment).mockResolvedValue({
      id: "dep-1",
      state: "AWAITING_APPROVAL",
      version: 2,
      slug: "app",
      url: "",
      requires_manual_approval: true,
      repository: { full_name: "org/app" },
    } as never);
    await renderSettings();

    await waitFor(() =>
      expect(screen.getByTestId("deployment-rules")).toHaveTextContent("Manual sign-off before going liveOn")
    );
    expect(screen.getByTestId("name-not-editable")).toBeInTheDocument();
    // Read-only facts are text, not inputs that look editable (D5).
    expect(screen.getByTestId("general-readonly")).toHaveTextContent("org/app");
    expect(document.getElementById("settings-name")).toBeNull();
    expect(document.getElementById("settings-repo")).toBeNull();
    expect(screen.queryByRole("button", { name: /Save Changes/i })).not.toBeInTheDocument();
    expect(screen.getByTestId("deployment-rules")).toHaveTextContent("Not available yet");
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("for a project: a failed save says it failed instead of 'saved'", async () => {
    vi.mocked(deploymentsApi.getDeployment).mockRejectedValue(new Error("not a deployment"));
    vi.mocked(projectsApi.getById).mockResolvedValue({
      id: "dep-1",
      name: "My App",
      description: "desc",
      repo: "github.com/org/app",
      status: "Processing",
      updated: "",
    } as never);
    vi.mocked(apiRequest).mockRejectedValue(new Error("Project not found"));
    await renderSettings();

    fireEvent.click(await screen.findByRole("button", { name: /Save Changes/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Project not found");
    expect(screen.queryByText("Changes saved.")).not.toBeInTheDocument();
    expect(screen.queryByText(/configuration saved/i)).not.toBeInTheDocument();
  });

  it("shows an error when deleting a secret fails", async () => {
    vi.mocked(deploymentsApi.getDeployment).mockResolvedValue({
      id: "dep-1",
      state: "RUNNING",
      version: 2,
      slug: "app",
      url: "",
      repository: { full_name: "org/app" },
    } as never);
    vi.mocked(deploymentsApi.getSecrets).mockResolvedValue({
      keys: ["API_KEY"],
      missing: [],
      items: [{ key: "API_KEY", masked_value: "••••" }],
    } as never);
    vi.mocked(deploymentsApi.deleteSecret).mockRejectedValue(new Error("Vault locked"));
    await renderSettings();

    fireEvent.click(await screen.findByRole("button", { name: "Delete API_KEY" }));
    expect(await screen.findByText(/Couldn't delete API_KEY: Vault locked/)).toBeInTheDocument();
    // The secret still exists, so its row comes back.
    expect(await screen.findByRole("button", { name: "Delete API_KEY" })).toBeInTheDocument();
  });
});
