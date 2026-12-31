import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { deploymentsApi } from "../../lib/api/deploymentsApi";
import type { DeploymentRecord } from "../../lib/api/types";
import { createTestQueryClient, renderWithClient } from "../testUtils";

// D2: Overview shows one state card, the one-line scan summary, and what's needed
// for the current state. Expert panels live on their own tabs.

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "dep-1" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/projects/dep-1",
}));
vi.mock("../../components/ui/ToastProvider", () => ({ useToast: () => ({ toast: vi.fn(), dismiss: vi.fn() }) }));
vi.mock("../../lib/api/deploymentsApi", () => ({
  deploymentsApi: {
    getDeployment: vi.fn(),
    getSecrets: vi.fn(),
    getRemediationResult: vi.fn(),
    redeploy: vi.fn(),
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

const BASE = {
  id: "dep-1",
  version: 1,
  slug: "app",
  url: "",
  repository: { full_name: "org/app", name: "app" },
} as const;

function deployment(patch: Partial<DeploymentRecord>): DeploymentRecord {
  return { ...BASE, state: "BUILDING", ...patch } as DeploymentRecord;
}

async function renderOverview(dep: DeploymentRecord, secrets: Record<string, unknown> = { keys: [], missing: [], items: [] }) {
  vi.mocked(deploymentsApi.getDeployment).mockResolvedValue(dep);
  vi.mocked(deploymentsApi.getSecrets).mockResolvedValue(secrets as never);
  const { default: OverviewPage } = await import("../../app/(workspace)/projects/[id]/page");
  renderWithClient(<OverviewPage />, createTestQueryClient());
  await screen.findByTestId("deployment-progress-hero");
}

function expectNoExpertPanels() {
  expect(screen.queryByText(/Hindsight Persistent Memory/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/Run 5-Deploy Demo/i)).not.toBeInTheDocument();
  expect(screen.queryByText("Remediation Agent")).not.toBeInTheDocument();
  expect(screen.queryByText("Repository Scanner")).not.toBeInTheDocument();
  expect(screen.queryByText(/Deployment in progress/i)).not.toBeInTheDocument();
  expect(screen.queryByTestId("live-pipeline-progress")).not.toBeInTheDocument();
}

beforeEach(() => {
  vi.mocked(deploymentsApi.getDeployment).mockReset();
  vi.mocked(deploymentsApi.getSecrets).mockReset();
});

describe("Overview after decluttering", () => {
  it("while building: the state card alone, with the scan one step back", async () => {
    await renderOverview(deployment({ state: "BUILDING" }));
    expect(screen.queryByTestId("scan-summary")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Analyse/ }));
    expect(screen.getByTestId("scan-summary-line")).toHaveTextContent(
      "Scan results aren't available for this deployment"
    );
    expectNoExpertPanels();
  });

  it("while scanning: says so instead of showing an empty score", async () => {
    await renderOverview(deployment({ state: "SCANNING" }));
    expect(screen.getByTestId("scan-summary-line")).toHaveTextContent("Scanning your code");
    expect(screen.queryByText(/Readiness Score/i)).not.toBeInTheDocument();
  });

  it("when failed: one failure card linking to AI Fixes, not the whole AI-fix workspace", async () => {
    await renderOverview(
      deployment({
        state: "FAILED",
        failure_class: "APP_RUNTIME_ERROR",
        error: "Container exited: ModuleNotFoundError: No module named 'stripe'",
      })
    );
    const card = await screen.findByTestId("failure-next-steps");
    expect(within(card).getByTestId("missing-module-hint")).toHaveTextContent("stripe");
    expect(within(card).getByTestId("action-see-ai-fix")).toHaveAttribute("href", "/projects/dep-1/fixes");
    // A missing package: neither the database nor a secret can fix it.
    expect(within(card).queryByTestId("action-fix-database")).not.toBeInTheDocument();
    expect(within(card).queryByTestId("action-edit-secrets")).not.toBeInTheDocument();
    // The error is shown once (in the state card); Retry once, in the action bar (D3).
    expect(screen.getAllByText(/No module named 'stripe'/)).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /Retry Deployment/i })).toHaveLength(1);
    expect(screen.getByTestId("next-action-button")).toHaveTextContent("Retry Deployment");
    expect(screen.queryByTestId("what-to-do-next-card")).not.toBeInTheDocument();
    expectNoExpertPanels();
  });

  it("keeps blocking issues the AI can't fix visible without opening the scan", async () => {
    await renderOverview(
      deployment({
        state: "AWAITING_APPROVAL",
        scan_report: {
          repository_name: "org/app",
          commit_sha: "abc1234",
          deployment_ready: false,
          blocking_count: 1,
          warning_count: 0,
          issues: [
            {
              id: "HARDCODED_SECRET",
              severity: "error",
              deployment_blocking: true,
              component: "app",
              message: "A secret is hard-coded in config.py.",
              remediable_by_agent: false,
            },
          ],
        },
      })
    );
    expect(screen.getByTestId("scanner-unresolved-blockers")).toHaveTextContent("hard-coded in config.py");
    expect(screen.getByTestId("scan-summary-line")).toHaveTextContent("1 blocking · 0 warnings");
    expect(screen.queryByText("Repository Scanner")).not.toBeInTheDocument();
  });

  it("keeps the localhost address warning that used to sit in the activity card", async () => {
    await renderOverview(deployment({ state: "BUILDING" }), {
      keys: ["DATABASE_URL"],
      missing: [],
      items: [],
      warnings: [{ id: "w1", message: "DATABASE_URL points to localhost." }],
    });
    expect(await screen.findByTestId("localhost-url-warning")).toHaveTextContent("points to localhost");
  });

  it("when live: the address once, no second Open Live App button, no live card", async () => {
    await renderOverview(deployment({ state: "LIVE", url: "https://app.example.test" }));
    await waitFor(() =>
      expect(screen.getByTestId("hero-live-url")).toHaveTextContent("app.example.test")
    );
    // The header (mocked out here) owns "Open Live App".
    expect(screen.queryByRole("link", { name: /Open Live App/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Live Production Deployment")).not.toBeInTheDocument();
    expect(screen.queryByText(/is live in production/i)).not.toBeInTheDocument();
    expectNoExpertPanels();
  });

  describe("one primary action per state (D3)", () => {
    it("failed: the bar's Retry really retries (it used to open AI Fixes)", async () => {
      vi.mocked(deploymentsApi.redeploy).mockResolvedValue({} as never);
      await renderOverview(deployment({ state: "FAILED", error: "exited with code 1" }));
      fireEvent.click(screen.getByTestId("next-action-button"));
      await waitFor(() => expect(deploymentsApi.redeploy).toHaveBeenCalledWith("dep-1"));
    });

    it("awaiting sign-off: one Review & Approve button", async () => {
      await renderOverview(deployment({ state: "AWAITING_APPROVAL" }));
      expect(screen.getAllByRole("button", { name: /Review & Approve/i })).toHaveLength(1);
    });

    it("needs secrets: the bar points to the form; the hero adds no second button", async () => {
      await renderOverview(deployment({ state: "AWAITING_SECRETS" }), {
        keys: [],
        missing: ["STRIPE_SECRET_KEY"],
        items: [],
      });
      expect(screen.getAllByRole("button", { name: /Configure App Secrets/i })).toHaveLength(1);
      expect(screen.getByTestId("next-action-button")).toHaveTextContent("Configure App Secrets");
    });

    it("blocked by a finding: offers a re-run, never an approval", async () => {
      await renderOverview(deployment({ state: "BLOCKED", block_reason: "security_finding" }));
      expect(screen.getByTestId("next-action-button")).toHaveTextContent("Re-run pipeline");
      expect(screen.queryByRole("button", { name: /Approve/i })).not.toBeInTheDocument();
    });

    it("blocked awaiting sign-off: one approval button", async () => {
      await renderOverview(deployment({ state: "BLOCKED", block_reason: "awaiting_signoff" }));
      expect(screen.getAllByRole("button", { name: /Review & Approve/i })).toHaveLength(1);
    });

    it("while running, with no bar: the state card keeps its own action", async () => {
      await renderOverview(deployment({ state: "BUILDING" }));
      expect(screen.queryByTestId("next-action-button")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Cancel Run/i })).toBeInTheDocument();
    });

    it("the opened scan details add no state buttons of their own", async () => {
      await renderOverview(deployment({ state: "AWAITING_SECRETS" }), {
        keys: [],
        missing: ["STRIPE_SECRET_KEY"],
        items: [],
      });
      fireEvent.click(screen.getByRole("button", { name: /Analyse/ }));
      fireEvent.click(screen.getByRole("button", { name: /View scan details/i }));
      expect(await screen.findByText("Repository Scanner")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Manage Secrets/i })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Provide Required Secrets/i })).not.toBeInTheDocument();
      expect(screen.queryByTestId("scanner-skip-db-btn")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Re-Scan Repository/i })).toBeInTheDocument();
    });
  });
});
