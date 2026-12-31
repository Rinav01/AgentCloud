import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { describeDeploymentState } from "../../lib/deployment/stateCopy";
import { clearWizardDraft, loadWizardDraft, saveWizardDraft, type WizardDraft } from "../../lib/projects/wizardDraft";
import GatekeeperModal from "../../components/deployment/GatekeeperModal";
import SecretsTable from "../../components/settings/SecretsTable";
import PipelineStageStepper from "../../components/deployment/PipelineStageStepper";
import { TestQueryProvider } from "../testUtils";

// Plain-language and accessibility pass from the project-flow UX audit.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/projects/new",
}));
vi.mock("../../lib/api/servicesApi", () => ({
  servicesApi: {
    getGithubWhoami: vi.fn().mockRejectedValue(new Error("not connected")),
    listGithubRepositories: vi.fn().mockResolvedValue([]),
    getGithubInstallUrl: vi.fn(() => "/github/install"),
    disconnectGithub: vi.fn(),
    exchangeLoginCode: vi.fn(),
    getGithubTokenStatus: vi.fn().mockRejectedValue(new Error("not connected")),
  },
}));
vi.mock("../../lib/api/projectsApi", () => ({ projectsApi: { listRepositories: vi.fn().mockResolvedValue([]) } }));
vi.mock("../../lib/api/deploymentsApi", () => ({
  deploymentsApi: { orchestrate: vi.fn(), approve: vi.fn(), reject: vi.fn(), getRemediationChanges: vi.fn() },
}));
vi.mock("../../components/layout/AppShell", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const ALL_STATES = [
  "QUEUED", "REPOSITORIES_UPLOADED", "CLONING", "INSTALLING", "SCANNING", "SCAN_COMPLETED", "AWAITING_SECRETS",
  "CONFIGURATION_READY", "SANDBOX_PROVISIONING", "BUILDING", "TESTING", "REMEDIATION_REQUIRED", "REMEDIATING",
  "RE_TESTING", "AWAITING_APPROVAL", "PASSED", "DEPLOYING", "HEALTH_CHECKING", "RUNNING", "LIVE", "STOPPED",
  "BLOCKED", "FAILED", "ERROR", "CANCELLING", "CANCELLED",
];

const draft: WizardDraft = {
  step: 3,
  archMode: "MONO",
  inputMode: "MANUAL",
  manualRepoUrl: "https://github.com/octo/app",
  selectedRepo: null,
  frontendInputMode: "SELECT",
  manualFrontendUrl: "",
  selectedFrontendRepo: null,
  branch: "feature/login",
  frontendBranch: "main",
  rootDir: "./",
  backendDir: "api",
  frontendDir: "",
  requireManualGate: false,
};

beforeEach(() => {
  window.sessionStorage.clear();
});

describe("status copy", () => {
  it("explains every state without infrastructure jargon", () => {
    const jargon = /\bAST\b|cgroup|ingress|SHA-256|AES-256|enclave|probe|manifest|cutover|syntax/i;
    for (const state of ALL_STATES) {
      const d = describeDeploymentState(state);
      for (const text of [d.headline, d.explanation, d.badgeLabel, d.stepLabel]) {
        expect(text, `${state}: ${text}`).not.toMatch(jargon);
      }
    }
  });
});

describe("wizard draft", () => {
  it("round-trips, rejects tampered data, and clears", () => {
    saveWizardDraft(draft);
    expect(loadWizardDraft()).toEqual(draft);

    window.sessionStorage.setItem("agentcloud_wizard_draft", JSON.stringify({ ...draft, branch: 42 }));
    expect(loadWizardDraft()).toBeNull();
    window.sessionStorage.setItem("agentcloud_wizard_draft", "{not json");
    expect(loadWizardDraft()).toBeNull();

    saveWizardDraft(draft);
    clearWizardDraft();
    expect(loadWizardDraft()).toBeNull();
  });

  it("brings the wizard back where you left it after a refresh", async () => {
    saveWizardDraft(draft);
    const { default: NewProjectPage } = await import("../../app/(workspace)/projects/new/page");
    render(<NewProjectPage />, { wrapper: TestQueryProvider });

    // Step 3 (Review) with sign-off off, as saved. Sign-off is on the Review step (D7).
    const toggle = await screen.findByRole("checkbox", { name: /Ask me to approve before it goes live/i });
    expect(toggle).not.toBeChecked();

    // The one "what happens" panel matches the setting and names the real button.
    expect(screen.getByText(/What happens when you click Start deployment/i)).toBeInTheDocument();
    expect(screen.getByText(/It goes live as soon as the tests pass/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start deployment" })).toBeInTheDocument();
    expect(screen.getAllByText(/What happens when you click/i)).toHaveLength(1);

    // Turning sign-off on updates the panel in place, on the same step.
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
    expect(screen.getByText(/It waits for you to approve before going live/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Review Configuration/i })).not.toBeInTheDocument();
  });

  it("opens a draft saved by the old four-step wizard on Review (D7)", () => {
    for (const old of [3, 4]) {
      window.sessionStorage.setItem("agentcloud_wizard_draft", JSON.stringify({ ...draft, step: old }));
      expect(loadWizardDraft()?.step).toBe(3);
    }
    window.sessionStorage.setItem("agentcloud_wizard_draft", JSON.stringify({ ...draft, step: 2 }));
    expect(loadWizardDraft()?.step).toBe(2);
    window.sessionStorage.setItem("agentcloud_wizard_draft", JSON.stringify({ ...draft, step: 9 }));
    expect(loadWizardDraft()?.step).toBe(1);
  });
});

describe("sign-off dialog focus", () => {
  it("moves focus in, keeps Tab inside, and returns focus on close", async () => {
    function Harness() {
      const [open, setOpen] = React.useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open gate
          </button>
          <GatekeeperModal
            isOpen={open}
            deploymentId="dep-1"
            artifactHash="sha256:abc"
            onClose={() => setOpen(false)}
            testsPassed={true}
            blockingCount={0}
          />
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Open gate" });
    opener.focus();
    fireEvent.click(opener);

    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    const buttons = Array.from(dialog.querySelectorAll<HTMLElement>("button:not([disabled]), a[href]"));
    const last = buttons[buttons.length - 1];
    last.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument(), { timeout: 2000 });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(document.activeElement).toBe(opener);
  });
});

describe("form labels", () => {
  it("every secrets field can be found by its visible label", () => {
    render(<SecretsTable initialSecrets={[]} onSaveSecrets={vi.fn()} onDeleteSecret={vi.fn()} />);
    expect(screen.getByLabelText("Key")).toBeInTheDocument();
    expect(screen.getByLabelText("Value")).toBeInTheDocument();
  });
});

describe("pipeline stepper", () => {
  it("says each stage's status in words, not only with icons", () => {
    render(<PipelineStageStepper currentState="BUILDING" />);
    expect(screen.getAllByText("completed").length).toBeGreaterThan(0);
    expect(screen.getAllByText("in progress").length).toBeGreaterThan(0);
    expect(screen.getAllByText("not started").length).toBeGreaterThan(0);
  });
});

