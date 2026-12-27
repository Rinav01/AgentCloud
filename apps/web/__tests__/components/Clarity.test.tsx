import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, renderHook, act, waitFor } from "@testing-library/react";
import { deployedBranch, deployedBranchLabel, deployedCommit } from "../../lib/deployment/revision";
import { formatDuration } from "../../lib/deployment/formatDuration";
import { useCelebrateOnce } from "../../lib/deployment/useCelebrateOnce";
import { githubConnectionErrorMessage } from "../../lib/github/connectionErrors";
import PipelineStatusStrip from "../../components/deployment/PipelineStatusStrip";
import { deploymentsApi } from "../../lib/api/deploymentsApi";
import { renderWithClient, TestQueryProvider } from "../testUtils";
import { deploymentKeys } from "../../lib/hooks/useDeploymentQueries";

// Clarity fixes from the project-flow UX audit (P1 #6, #8, #9, #10, #12, #14):
// show the deployed branch, don't celebrate a failed deploy, celebrate once,
// don't navigate away by yourself, give each tab one job, and explain errors.

const push = vi.fn();
let queryDeployment: Record<string, unknown> | null = null;

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "dep-1" }),
  useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/projects/dep-1",
}));
vi.mock("../../components/ui/ToastProvider", () => ({ useToast: () => ({ toast: vi.fn(), dismiss: vi.fn() }) }));
vi.mock("../../lib/api/deploymentsApi", () => ({
  deploymentsApi: { getDeployment: vi.fn(), getSecrets: vi.fn(), submitSecrets: vi.fn(), deleteSecret: vi.fn() },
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
vi.mock("../../components/deployment/DeploymentStageCanvas", () => ({ default: () => null }));
vi.mock("../../components/deployment/FinalDeploymentView", () => ({ default: () => null }));
vi.mock("../../components/ui/TechnicalDetailsDrawer", () => ({ default: () => null }));
vi.mock("../../components/services/DeploymentOrchestrationView", () => ({
  ConfettiBurst: ({ active }: { active: boolean }) => (active ? <div data-testid="confetti" /> : null),
}));

beforeEach(() => {
  push.mockReset();
  queryDeployment = null;
  window.localStorage.clear();
});

describe("deployed branch and commit", () => {
  it("shows the branch picked in the wizard, not the repo's default", () => {
    const dep = { initial_commit_sha: "feature/login", repository: { full_name: "o/r", default_branch: "main" } };
    expect(deployedBranch(dep)).toBe("feature/login");
  });

  it("falls back to the repo's default branch, then to a plain label: never a guessed 'main'", () => {
    expect(deployedBranch({ initial_commit_sha: "HEAD", repository: { full_name: "o/r", default_branch: "trunk" } })).toBe("trunk");
    expect(deployedBranch({ initial_commit_sha: null, repository: { full_name: "o/r" } })).toBeNull();
    expect(deployedBranchLabel({ initial_commit_sha: "HEAD", repository: { full_name: "o/r" } })).toBe("Default branch");
  });

  it("never shows a branch name as a commit", () => {
    expect(deployedCommit({ initial_commit_sha: "main", repository: { full_name: "o/r" } })).toBeNull();
    // A short hex-looking branch name isn't a commit either.
    expect(deployedCommit({ initial_commit_sha: "cafe123", repository: { full_name: "o/r" } })).toBeNull();
    const sha = "0123456789abcdef0123456789abcdef01234567";
    expect(
      deployedCommit({ initial_commit_sha: "main", repository: { full_name: "o/r" }, scan_report: { commit_sha: sha } })
    ).toBe(sha);
  });
});

describe("formatDuration", () => {
  it("reads like a clock instead of raw seconds", () => {
    expect(formatDuration(45)).toBe("45s");
    expect(formatDuration(754)).toBe("12m 34s");
    expect(formatDuration(3725)).toBe("1h 02m");
    expect(formatDuration(null)).toBeNull();
    expect(formatDuration(-1)).toBeNull();
  });
});

describe("useCelebrateOnce", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("celebrates the first time a deployment is seen live, then never again", () => {
    const first = renderHook(() => useCelebrateOnce("dep-1", true));
    act(() => vi.advanceTimersByTime(1));
    expect(first.result.current).toBe(true);
    act(() => vi.advanceTimersByTime(5000));
    expect(first.result.current).toBe(false);
    first.unmount();

    const again = renderHook(() => useCelebrateOnce("dep-1", true));
    act(() => vi.advanceTimersByTime(1));
    expect(again.result.current).toBe(false);
  });

  it("doesn't celebrate while the deployment isn't live", () => {
    const { result } = renderHook(() => useCelebrateOnce("dep-2", false));
    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toBe(false);
    expect(window.localStorage.getItem("agentcloud:celebrated:dep-2")).toBeNull();
  });
});

describe("GitHub connection errors", () => {
  it("explains each reason code in plain words, with no raw codes", () => {
    const msg = githubConnectionErrorMessage("oauth_not_configured");
    expect(msg).toMatch(/isn't set up on this AgentCloud server/);
    expect(msg).not.toMatch(/_/);
    expect(githubConnectionErrorMessage("app_not_installed")).toMatch(/Connect GitHub App/);
  });

  it("uses a generic sentence for unknown codes", () => {
    expect(githubConnectionErrorMessage("some_new_code")).toBe("We couldn't connect to GitHub. Please try again.");
    expect(githubConnectionErrorMessage(null)).toBeNull();
  });
});

describe("Pipeline & Logs status strip", () => {
  it("while building: shows the elapsed time and a working Cancel, but no next-step link", async () => {
    const onCancel = vi.fn().mockResolvedValue(undefined);
    render(<PipelineStatusStrip projectId="dep-1" state="BUILDING" elapsedSeconds={754} onCancel={onCancel} onRetry={vi.fn()} />);
    expect(screen.getByText("12m 34s")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Cancel deployment/i }));
    await waitFor(() => expect(onCancel).toHaveBeenCalledTimes(1));
  });

  it("when you need to act: sends you to Overview instead of repeating the action", () => {
    render(<PipelineStatusStrip projectId="dep-1" state="AWAITING_APPROVAL" />);
    expect(screen.getByRole("link", { name: /on Overview/i })).toHaveAttribute("href", "/projects/dep-1");
  });

  it("after a failure: offers Retry and no Cancel", () => {
    const onRetry = vi.fn();
    render(<PipelineStatusStrip projectId="dep-1" state="FAILED" onRetry={onRetry} onCancel={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /Cancel deployment/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Redeploy|Retry/i }));
    expect(onRetry).toHaveBeenCalled();
  });
});

describe("Live tab", () => {
  async function renderLive() {
    const { default: LivePage } = await import("../../app/(workspace)/projects/[id]/live/page");
    vi.mocked(deploymentsApi.getDeployment).mockResolvedValue(queryDeployment as never);
    const view = render(<LivePage />, { wrapper: TestQueryProvider });
    await screen.findAllByText(/org\/app/);
    return view;
  }

  it("when the new deploy failed: says the previous version is still live, with no confetti or 'is live!'", async () => {
    queryDeployment = {
      id: "dep-1",
      state: "FAILED",
      version: 3,
      repository: { full_name: "org/app" },
      url: "",
      live_url: "https://app.example.test",
      live_container_running: true,
    };
    await renderLive();

    expect(screen.getByTestId("prev-revision-banner")).toHaveTextContent(/didn.t go live/i);
    expect(screen.getByTestId("prev-revision-banner")).not.toHaveTextContent(/cutover/i);
    expect(screen.getByRole("link", { name: /See what went wrong/i })).toHaveAttribute("href", "/projects/dep-1");
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("org/app: previous version still live");
    expect(screen.queryByText(/is live!/)).not.toBeInTheDocument();
    // The previous version's address is shown even though `url` is blank.
    expect(screen.getAllByRole("link", { name: /Open Live Application|app\.example\.test/i }).length).toBeGreaterThan(0);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
    expect(screen.queryByTestId("confetti")).not.toBeInTheDocument();
  });

  it("celebrates a live deployment on the first visit only", async () => {
    queryDeployment = { id: "dep-1", state: "RUNNING", version: 3, repository: { full_name: "org/app" }, url: "https://a.test" };
    const first = await renderLive();
    expect(await screen.findByTestId("confetti")).toBeInTheDocument();
    first.unmount();

    await renderLive();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
    expect(screen.queryByTestId("confetti")).not.toBeInTheDocument();
  });
});

describe("Secrets & Settings", () => {
  it("shows a 'your app is live' banner instead of navigating away mid-edit", async () => {
    vi.mocked(deploymentsApi.getSecrets).mockResolvedValue({ keys: [], missing: [], items: [] } as never);
    vi.mocked(deploymentsApi.getDeployment).mockResolvedValue({
      id: "dep-1",
      state: "BUILDING",
      version: 1,
      repository: { full_name: "org/app" },
    } as never);
    const { default: SettingsPage } = await import("../../app/(workspace)/projects/[id]/settings/page");
    const { client } = renderWithClient(<SettingsPage />);
    await waitFor(() => expect(client.getQueryData(deploymentKeys.detail("dep-1"))).toBeTruthy());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });

    // A poll (or the live stream) brings the new state into the shared record.
    act(() => {
      client.setQueryData(deploymentKeys.detail("dep-1"), {
        id: "dep-1",
        state: "RUNNING",
        version: 2,
        repository: { full_name: "org/app" },
      });
    });

    const banner = await screen.findByTestId("went-live-banner");
    expect(banner).toHaveTextContent("Your app is live.");
    expect(screen.getByRole("link", { name: /View it/i })).toHaveAttribute("href", "/projects/dep-1/live");
    expect(push).not.toHaveBeenCalled();
  });
});
