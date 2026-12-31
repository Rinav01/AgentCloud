import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, screen, waitFor, fireEvent } from "@testing-library/react";
import { deploymentsApi } from "../../lib/api/deploymentsApi";
import { projectsApi } from "../../lib/api/projectsApi";
import { ApiError } from "../../lib/api/client";
import {
  deploymentKeys,
  useProjectRecord,
} from "../../lib/hooks/useDeploymentQueries";
import {
  deploymentFromProject,
  detectedPort,
  projectFromDeployment,
  sandboxIdFor,
} from "../../lib/deployment/projectRecord";
import type { DeploymentRecord } from "../../lib/api/types";
import { createTestQueryClient, renderWithClient, TestQueryProvider } from "../testUtils";

// Every project tab reads one shared record, so the tabs can't disagree.

const toast = vi.fn();

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "dep-1" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/projects/dep-1",
}));
vi.mock("../../components/ui/ToastProvider", () => ({ useToast: () => ({ toast, dismiss: vi.fn() }) }));
vi.mock("../../lib/api/deploymentsApi", () => ({
  deploymentsApi: {
    getDeployment: vi.fn(),
    getSecrets: vi.fn(),
    getRemediationResult: vi.fn(),
  },
}));
vi.mock("../../lib/api/projectsApi", () => ({ projectsApi: { getById: vi.fn() } }));
vi.mock("../../lib/hooks/useDeploymentStream", () => ({
  useDeploymentStream: () => ({
    logs: [],
    rawLogs: [],
    state: null,
    connectionStatus: "idle",
    sessionClosed: false,
    reconnect: vi.fn(),
  }),
}));
vi.mock("../../components/layout/AppShell", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/deployment/ProjectWorkspaceHeader", () => ({ default: () => null }));
// Each tab shows its missing-secrets count through one of these.
vi.mock("../../components/deployment/overview/ScanSummary", () => ({
  default: ({ missingSecrets }: { missingSecrets?: string[] }) => (
    <p data-testid="overview-missing-count">{missingSecrets?.length}</p>
  ),
}));
vi.mock("../../components/deployment/DeploymentStageCanvas", () => ({
  default: ({ missingSecretsCount }: { missingSecretsCount?: number }) => (
    <p data-testid="settings-missing-count">{missingSecretsCount}</p>
  ),
}));

const DEPLOYMENT = {
  id: "dep-1",
  state: "AWAITING_SECRETS",
  version: 1,
  slug: "app",
  url: "",
  repository: { full_name: "org/app", name: "app" },
} as DeploymentRecord;

const PROJECT = {
  id: "dep-1",
  name: "My App",
  description: "desc",
  repo: "github.com/org/app",
  status: "Stopped",
  updated: "",
} as const;

beforeEach(() => {
  toast.mockReset();
  vi.mocked(deploymentsApi.getDeployment).mockReset();
  vi.mocked(deploymentsApi.getSecrets).mockReset();
  vi.mocked(projectsApi.getById).mockReset();
});

describe("shared project helpers", () => {
  it("names and labels a deployment the same way on every tab", () => {
    const p = projectFromDeployment({ ...DEPLOYMENT, state: "LIVE" });
    expect(p).toMatchObject({ name: "app", status: "Deployed", repo: "github.com/org/app" });
    expect(projectFromDeployment({ ...DEPLOYMENT, state: "BLOCKED" }).status).toBe("Failed");
    expect(projectFromDeployment({ ...DEPLOYMENT, repository: { full_name: "" }, slug: "" }).name).toBe("Project dep-1");
  });

  it("gives a plain project row a minimal deployment", () => {
    expect(deploymentFromProject(PROJECT, "dep-1")).toMatchObject({ id: "dep-1", state: "STOPPED", slug: "my-app" });
  });

  it("reports the port from the test result, then the handle, then the scan, else nothing", () => {
    const scan = { raw_analysis: { components: [{ port: 3000 }] } } as unknown as DeploymentRecord["scan_report"];
    expect(detectedPort({ ...DEPLOYMENT, scan_report: scan })).toBe(3000);
    expect(detectedPort({ ...DEPLOYMENT, scan_report: scan, deployment_handle: { port: 8000 } } as DeploymentRecord)).toBe(8000);
    expect(
      detectedPort({
        ...DEPLOYMENT,
        scan_report: scan,
        deployment_handle: { port: 8000 },
        last_test_result: { port: 8080 },
      } as DeploymentRecord)
    ).toBe(8080);
    expect(detectedPort(DEPLOYMENT)).toBeNull();
    expect(detectedPort(null)).toBeNull();
  });

  it("names the sandbox as reported, never an invented one", () => {
    expect(sandboxIdFor({ ...DEPLOYMENT, sandbox_id: "sbx-1" })).toBe("sbx-1");
    expect(sandboxIdFor({ ...DEPLOYMENT, deployment_handle: { container_id: "abc" } } as DeploymentRecord)).toBe("ctr-abc");
    expect(sandboxIdFor(DEPLOYMENT)).toBeNull();
  });
});

describe("useProjectRecord", () => {
  const renderRecord = (opts?: { notifyRefreshErrors?: boolean }) =>
    renderHook(() => useProjectRecord("dep-1", opts), { wrapper: TestQueryProvider });

  it("uses the deployment and never looks for a project row", async () => {
    vi.mocked(deploymentsApi.getDeployment).mockResolvedValue(DEPLOYMENT);
    const { result } = renderRecord();
    await waitFor(() => expect(result.current.kind).toBe("deployment"));
    expect(result.current.project?.name).toBe("app");
    expect(projectsApi.getById).not.toHaveBeenCalled();
  });

  it("falls back to the project row when there's no deployment", async () => {
    vi.mocked(deploymentsApi.getDeployment).mockRejectedValue(new ApiError("Not found", 404));
    vi.mocked(projectsApi.getById).mockResolvedValue(PROJECT);
    const { result } = renderRecord();
    await waitFor(() => expect(result.current.kind).toBe("project"));
    expect(result.current.deployment).toBeNull();
    expect(result.current.project?.name).toBe("My App");
  });

  it("is 'missing' only when both say not found; any other failure is a load error", async () => {
    vi.mocked(deploymentsApi.getDeployment).mockRejectedValue(new ApiError("Not found", 404));
    vi.mocked(projectsApi.getById).mockRejectedValue(new ApiError("Not found", 404));
    const missing = renderRecord();
    await waitFor(() => expect(missing.result.current.kind).toBe("missing"));
    expect(missing.result.current.loadError).toBeNull();
    missing.unmount();

    vi.mocked(projectsApi.getById).mockRejectedValue(new ApiError("boom", 500));
    const failed = renderRecord();
    await waitFor(() => expect(failed.result.current.kind).toBe("error"));
    expect(failed.result.current.loadError).not.toBeNull();
  });

  it("keeps the record when a refresh fails, and says so once until the next good load", async () => {
    vi.mocked(deploymentsApi.getDeployment).mockResolvedValue(DEPLOYMENT);
    const { result } = renderRecord({ notifyRefreshErrors: true });
    await waitFor(() => expect(result.current.kind).toBe("deployment"));

    // Let React Query report each result before the next fetch, as time between polls does.
    const refetchAndSettle = async () => {
      await act(() => result.current.refetch());
      await act(() => new Promise((r) => setTimeout(r, 5)));
    };

    // A new error each time, as real failed polls give.
    vi.mocked(deploymentsApi.getDeployment).mockImplementation(async () => {
      throw new Error("Failed to fetch");
    });
    await refetchAndSettle();
    await refetchAndSettle();

    expect(result.current.kind).toBe("deployment");
    expect(result.current.deployment?.id).toBe("dep-1");
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ tone: "error", title: "Couldn't refresh this project" })
    );

    vi.mocked(deploymentsApi.getDeployment).mockResolvedValue(DEPLOYMENT);
    await refetchAndSettle();
    vi.mocked(deploymentsApi.getDeployment).mockImplementation(async () => {
      throw new Error("Failed to fetch");
    });
    await refetchAndSettle();
    expect(toast).toHaveBeenCalledTimes(2);
  });
});

describe("Overview and Settings", () => {
  it("show the same missing-secrets count, from one shared request, and update together", async () => {
    vi.mocked(deploymentsApi.getDeployment).mockResolvedValue(DEPLOYMENT);
    vi.mocked(deploymentsApi.getSecrets).mockResolvedValue({
      keys: ["API_KEY"],
      missing: ["STRIPE_KEY", "SMTP_PASSWORD"],
      items: [{ key: "API_KEY", masked_value: "••••" }],
    } as never);
    const { default: OverviewPage } = await import("../../app/(workspace)/projects/[id]/page");
    const { default: SettingsPage } = await import("../../app/(workspace)/projects/[id]/settings/page");
    // Like the app's client: fresh data is reused for a few seconds instead of refetched per tab.
    const client = createTestQueryClient();
    client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, staleTime: 10_000 } });
    renderWithClient(
      <>
        <OverviewPage />
        <SettingsPage />
      </>,
      client
    );

    // The count belongs to the code scan, which is one step behind the secrets form.
    fireEvent.click(await screen.findByRole("button", { name: /Analyse/ }));
    await waitFor(() => expect(screen.getByTestId("overview-missing-count")).toHaveTextContent("2"));
    expect(screen.getByTestId("settings-missing-count")).toHaveTextContent("2");
    expect(deploymentsApi.getSecrets).toHaveBeenCalledTimes(1);

    // One secret gets saved somewhere: both tabs follow the same reload.
    vi.mocked(deploymentsApi.getSecrets).mockResolvedValue({
      keys: ["API_KEY", "STRIPE_KEY"],
      missing: ["SMTP_PASSWORD"],
      items: [],
    } as never);
    await act(() => client.invalidateQueries({ queryKey: deploymentKeys.secrets("dep-1") }));

    await waitFor(() => expect(screen.getByTestId("overview-missing-count")).toHaveTextContent("1"));
    expect(screen.getByTestId("settings-missing-count")).toHaveTextContent("1");
  });
});
