import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { isMissingResource } from "../../lib/errors/isMissingResource";
import { ApiError } from "../../lib/api/client";
import { servicesApi } from "../../lib/api/servicesApi";
import { projectsApi } from "../../lib/api/projectsApi";
import { deploymentsApi } from "../../lib/api/deploymentsApi";
import GatekeeperModal from "../../components/deployment/GatekeeperModal";
import { TestQueryProvider } from "../testUtils";

// P1 #7: when something fails, the user is told. A failure is never shown as
// "not found", "no repositories", "no secrets" or "disconnected".

const toast = vi.fn();
const push = vi.fn();

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "dep-1" }),
  useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/projects/dep-1",
}));
vi.mock("../../components/ui/ToastProvider", () => ({ useToast: () => ({ toast, dismiss: vi.fn() }) }));
vi.mock("../../lib/api/servicesApi", () => ({
  servicesApi: {
    getGithubWhoami: vi.fn(),
    listGithubRepositories: vi.fn(),
    getGithubInstallUrl: vi.fn(() => "/github/install"),
    disconnectGithub: vi.fn(),
    exchangeLoginCode: vi.fn(),
    getGithubTokenStatus: vi.fn().mockRejectedValue(new Error("not connected")),
  },
}));
vi.mock("../../lib/api/projectsApi", () => ({ projectsApi: { listRepositories: vi.fn(), getById: vi.fn() } }));
vi.mock("../../lib/api/deploymentsApi", () => ({
  deploymentsApi: {
    orchestrate: vi.fn(),
    getDeployment: vi.fn(),
    getSecrets: vi.fn(),
    getRemediationChanges: vi.fn(),
    getRemediationResult: vi.fn(),
    approve: vi.fn(),
    reject: vi.fn(),
  },
}));
vi.mock("../../lib/hooks/useDeploymentQueries", () => ({
  useDeploymentQuery: () => ({ data: undefined, isError: false, refetch: vi.fn() }),
}));
vi.mock("../../lib/hooks/useDeploymentStream", () => ({
  useDeploymentStream: () => ({ state: null, connectionStatus: "idle", logs: [], rawLogs: [], reconnect: vi.fn() }),
}));
vi.mock("../../components/layout/AppShell", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/deployment/ProjectWorkspaceHeader", () => ({ default: () => null }));

const networkError = () => new Error("Failed to fetch");
const notFound = () => new ApiError("Not found", 404);

beforeEach(() => {
  toast.mockReset();
  push.mockReset();
  vi.mocked(deploymentsApi.getDeployment).mockReset();
  vi.mocked(projectsApi.getById).mockReset();
  vi.mocked(projectsApi.listRepositories).mockReset();
  vi.mocked(servicesApi.getGithubWhoami).mockReset();
  vi.mocked(servicesApi.listGithubRepositories).mockReset().mockResolvedValue([]);
  vi.mocked(servicesApi.disconnectGithub).mockReset();
});

describe("isMissingResource", () => {
  it("treats only 403, 404 and 410 as 'not there'", () => {
    expect(isMissingResource(new ApiError("x", 404))).toBe(true);
    expect(isMissingResource(new ApiError("x", 403))).toBe(true);
    expect(isMissingResource(new ApiError("x", 410))).toBe(true);
    expect(isMissingResource(new ApiError("x", 500))).toBe(false);
    expect(isMissingResource(networkError())).toBe(false);
    expect(isMissingResource(null)).toBe(false);
  });
});

describe("Overview", () => {
  async function renderOverview() {
    const { default: OverviewPage } = await import("../../app/(workspace)/projects/[id]/page");
    render(<OverviewPage />);
  }

  it("a network error says it couldn't load, with Try again, instead of 'doesn't exist'", async () => {
    vi.mocked(deploymentsApi.getDeployment).mockRejectedValue(networkError());
    vi.mocked(projectsApi.getById).mockRejectedValue(networkError());
    await renderOverview();

    expect(await screen.findByTestId("project-load-error")).toHaveTextContent("Couldn't load this project");
    expect(screen.queryByText("Project Not Found")).not.toBeInTheDocument();

    vi.mocked(deploymentsApi.getDeployment).mockRejectedValue(notFound());
    vi.mocked(projectsApi.getById).mockRejectedValue(notFound());
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Project Not Found")).toBeInTheDocument();
  });

  it("still says 'not found' when the server says so", async () => {
    vi.mocked(deploymentsApi.getDeployment).mockRejectedValue(notFound());
    vi.mocked(projectsApi.getById).mockRejectedValue(notFound());
    await renderOverview();
    expect(await screen.findByText("Project Not Found")).toBeInTheDocument();
    expect(screen.queryByTestId("project-load-error")).not.toBeInTheDocument();
  });
});

describe("Settings", () => {
  it("says the secrets couldn't be loaded instead of showing an empty list", async () => {
    vi.mocked(deploymentsApi.getDeployment).mockResolvedValue({
      id: "dep-1",
      state: "AWAITING_SECRETS",
      version: 1,
      repository: { full_name: "org/app" },
    } as never);
    vi.mocked(deploymentsApi.getSecrets).mockRejectedValue(networkError());
    const { default: SettingsPage } = await import("../../app/(workspace)/projects/[id]/settings/page");
    render(<SettingsPage />);

    expect(await screen.findByTestId("secrets-load-error")).toHaveTextContent("Couldn't load your secrets");
  });

  it("says the settings couldn't be loaded when neither lookup works", async () => {
    vi.mocked(deploymentsApi.getDeployment).mockRejectedValue(new ApiError("boom", 500));
    vi.mocked(projectsApi.getById).mockRejectedValue(new ApiError("boom", 500));
    vi.mocked(deploymentsApi.getSecrets).mockResolvedValue({ keys: [], missing: [], items: [] } as never);
    const { default: SettingsPage } = await import("../../app/(workspace)/projects/[id]/settings/page");
    render(<SettingsPage />);

    expect(await screen.findByTestId("settings-load-error")).toHaveTextContent("Couldn't load this project's settings");
  });
});

describe("Deploy wizard", () => {
  async function renderWizard() {
    const { default: NewProjectPage } = await import("../../app/(workspace)/projects/new/page");
    render(<NewProjectPage />, { wrapper: TestQueryProvider });
  }

  it("a failed repository list says so, with Try again, instead of looking empty", async () => {
    vi.mocked(servicesApi.getGithubWhoami).mockRejectedValue(new ApiError("no session", 401));
    vi.mocked(projectsApi.listRepositories).mockRejectedValue(new ApiError("boom", 500));
    await renderWizard();

    expect(await screen.findByTestId("repo-load-error")).toHaveTextContent("Couldn't load your repositories");

    vi.mocked(projectsApi.listRepositories).mockResolvedValue([
      { id: 7, full_name: "org/app", private: false, default_branch: "main" },
    ] as never);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByTestId("repo-load-error")).not.toBeInTheDocument());
    expect(await screen.findByText("org/app")).toBeInTheDocument();
  });

  it("no saved repositories (404) is not an error", async () => {
    vi.mocked(servicesApi.getGithubWhoami).mockRejectedValue(new ApiError("no session", 401));
    vi.mocked(projectsApi.listRepositories).mockRejectedValue(notFound());
    await renderWizard();

    expect(await screen.findByText(/Connect your GitHub Account/i)).toBeInTheDocument();
    expect(screen.queryByTestId("repo-load-error")).not.toBeInTheDocument();
  });

  it("a failed Disconnect says GitHub is still connected", async () => {
    vi.mocked(servicesApi.getGithubWhoami).mockResolvedValue({ installation_id: 1, github_login: "octo" } as never);
    vi.mocked(servicesApi.listGithubRepositories).mockResolvedValue([
      { id: 7, full_name: "org/app", private: false, default_branch: "main" },
    ] as never);
    vi.mocked(servicesApi.disconnectGithub).mockRejectedValue(new ApiError("boom", 500));
    await renderWizard();

    fireEvent.click(await screen.findByRole("button", { name: /Disconnect/i }));

    expect(await screen.findByTestId("wizard-error")).toHaveTextContent("Couldn't disconnect GitHub");
    expect(screen.queryByText(/GitHub disconnected/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Connected as @octo/)).toBeInTheDocument();
  });
});

describe("Copy buttons", () => {
  it("say so when the browser blocks the clipboard", async () => {
    vi.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(new Error("denied"));
    render(
      <GatekeeperModal
        isOpen
        deploymentId="dep-1"
        artifactHash="sha256:abc"
        onClose={vi.fn()}
        testsPassed={true}
        blockingCount={0}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /copy/i }));
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ tone: "error", title: "Couldn't copy the digest" }))
    );
  });
});
