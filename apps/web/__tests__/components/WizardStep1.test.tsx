import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import WizardNotices from "../../components/projects/new/WizardNotices";
import type { GithubConnection } from "../../lib/projects/useGithubConnection";
import { TestQueryProvider } from "../testUtils";

// D4: the repository picker comes first. Diagrams stay where they react to the user:
// the live topology beside the form, and the GitHub diagram while connecting or on request.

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
vi.mock("../../lib/api/projectsApi", () => ({
  projectsApi: { listRepositories: vi.fn().mockResolvedValue([]) },
}));
vi.mock("../../lib/api/deploymentsApi", () => ({ deploymentsApi: { orchestrate: vi.fn() } }));
vi.mock("../../components/layout/AppShell", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

async function renderWizard() {
  const { default: NewProjectPage } = await import("../../app/(workspace)/projects/new/page");
  render(<NewProjectPage />, { wrapper: TestQueryProvider });
  await screen.findByRole("button", { name: "Git URL" });
}

beforeEach(() => window.sessionStorage.clear());

describe("wizard step 1 after decluttering", () => {
  it("puts the repository picker first: no protocol card, no layout card, no how-it-works strip", async () => {
    await renderWizard();
    expect(screen.queryByText(/RS256/)).not.toBeInTheDocument();
    expect(screen.queryByText(/HANDSHAKE_PENDING|INSTALLATION_ACTIVE/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Simulate Disconnect/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Repository Layout")).not.toBeInTheDocument();
    expect(screen.queryByText(/Auto-detects language/)).not.toBeInTheDocument();
    // The topology diagram waits for step 2, when there is a repository to show.
    expect(screen.queryByTestId("wizard-topology-blueprint")).not.toBeInTheDocument();
  });

  it("keeps the introduction behind the help button", async () => {
    await renderWizard();
    expect(screen.queryByText(/before it goes live/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /help|what happens here/i }));
    expect(screen.getByText(/before it goes live/)).toBeInTheDocument();
  });

  it("asks about a separate frontend repository only when the user opts in", async () => {
    await renderWizard();
    expect(screen.queryByText("Select Frontend Repository")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("toggle-separate-frontend"));
    expect(screen.getByText("Select Frontend Repository")).toBeInTheDocument();
    expect(screen.getByTestId("toggle-separate-frontend")).toHaveTextContent("Use a single repository instead");
    fireEvent.click(screen.getByTestId("toggle-separate-frontend"));
    expect(screen.queryByText("Select Frontend Repository")).not.toBeInTheDocument();
  });

  it("explains the GitHub connection on request, in plain words", async () => {
    await renderWizard();
    expect(screen.queryByTestId("github-connection-diagram")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /How the GitHub connection works/i }));
    const diagram = screen.getByTestId("github-connection-diagram");
    expect(diagram).toHaveAttribute("data-phase", "explain");
    expect(diagram).toHaveTextContent(/expires within an hour/);
  });
});

describe("GitHub connection diagram at the moment it describes", () => {
  const github = (patch: Partial<GithubConnection>) =>
    ({
      connectSuccessNotice: null,
      error: "",
      isExchangingCode: false,
      dismissConnectNotice: vi.fn(),
      handleTransferGithub: vi.fn(),
      ...patch,
    }) as unknown as GithubConnection;

  it("animates while connecting", () => {
    render(<WizardNotices github={github({ isExchangingCode: true })} showTransfer={false} />);
    expect(screen.getByRole("status")).toHaveTextContent("Connecting to GitHub");
    expect(screen.getByTestId("github-connection-diagram")).toHaveAttribute("data-phase", "connecting");
  });

  it("confirms success in one line, without the diagram", () => {
    render(<WizardNotices github={github({ connectSuccessNotice: "GitHub connected." })} showTransfer={false} />);
    expect(screen.getByText("GitHub connected.")).toBeInTheDocument();
    expect(screen.queryByTestId("github-connection-diagram")).not.toBeInTheDocument();
  });

  it("is absent otherwise", () => {
    render(<WizardNotices github={github({})} showTransfer={false} />);
    expect(screen.queryByTestId("github-connection-diagram")).not.toBeInTheDocument();
  });
});
