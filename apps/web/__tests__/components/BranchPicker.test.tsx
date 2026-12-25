import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { useState } from "react";
import { TestQueryProvider } from "../testUtils";
import BranchPicker from "../../components/projects/new/BranchPicker";
import { servicesApi } from "../../lib/api/servicesApi";
import { deploymentsApi } from "../../lib/api/deploymentsApi";

const push = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/projects/new",
}));
vi.mock("../../lib/api/servicesApi", () => ({
  servicesApi: {
    listRepositoryBranches: vi.fn(),
    getGithubWhoami: vi.fn(),
    listGithubRepositories: vi.fn(),
    getGithubInstallUrl: vi.fn(() => "/github/install"),
    disconnectGithub: vi.fn(),
    exchangeLoginCode: vi.fn(),
    getGithubTokenStatus: vi.fn().mockRejectedValue(new Error("n/a")),
  },
}));
vi.mock("../../lib/api/projectsApi", () => ({ projectsApi: { listRepositories: vi.fn().mockResolvedValue([]) } }));
vi.mock("../../lib/api/deploymentsApi", () => ({ deploymentsApi: { orchestrate: vi.fn() } }));
vi.mock("../../components/layout/AppShell", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const BRANCHES = { branches: ["main", "develop", "feature/login"], default_branch: "main", truncated: false, connected: true };

function Harness(props: { canList?: boolean; initial?: string }) {
  const [value, setValue] = useState(props.initial ?? "main");
  return (
    <>
      <BranchPicker
        id="wizard-branch"
        label="Production Branch"
        value={value}
        onChange={setValue}
        repositoryId={7}
        canList={props.canList ?? true}
      />
      <output data-testid="value">{value}</output>
    </>
  );
}

const renderPicker = (props: { canList?: boolean; initial?: string } = {}) =>
  render(<Harness {...props} />, { wrapper: TestQueryProvider });

beforeEach(() => {
  window.sessionStorage.clear();
  vi.mocked(servicesApi.listRepositoryBranches).mockReset();
  vi.mocked(deploymentsApi.orchestrate).mockReset();
  push.mockReset();
});

describe("BranchPicker", () => {
  it("lists the repository's branches, default first and marked", async () => {
    vi.mocked(servicesApi.listRepositoryBranches).mockResolvedValue(BRANCHES);
    renderPicker();

    const select = await screen.findByRole("combobox", { name: "Production Branch" });
    const options = Array.from((select as HTMLSelectElement).options).map((o) => o.text);
    expect(options).toEqual(["main (default)", "develop", "feature/login", "Type a branch name…"]);

    fireEvent.change(select, { target: { value: "develop" } });
    expect(screen.getByTestId("value")).toHaveTextContent("develop");
  });

  it("'Type a branch name…' switches to a text box with focus", async () => {
    vi.mocked(servicesApi.listRepositoryBranches).mockResolvedValue(BRANCHES);
    renderPicker();
    const select = await screen.findByRole("combobox", { name: "Production Branch" });
    fireEvent.change(select, { target: { value: "__type_branch_name__" } });

    const input = screen.getByRole("textbox", { name: "Production Branch" });
    await waitFor(() => expect(input).toHaveFocus());
    fireEvent.change(input, { target: { value: "release/2.0" } });
    expect(screen.getByTestId("value")).toHaveTextContent("release/2.0");
    // And back to the list.
    fireEvent.click(screen.getByRole("button", { name: /Choose from the branch list/i }));
    expect(screen.getByRole("combobox", { name: "Production Branch" })).toBeInTheDocument();
    expect(screen.getByTestId("value")).toHaveTextContent("main");
  });

  it("falls back to the text box with a note when the list can't load", async () => {
    vi.mocked(servicesApi.listRepositoryBranches).mockRejectedValue(new Error("Failed to fetch"));
    renderPicker();
    expect(await screen.findByText(/Couldn't load the branch list/)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Production Branch" })).toHaveValue("main");
  });

  it("uses the text box for pasted URLs and demo repos, without calling GitHub", () => {
    renderPicker({ canList: false });
    expect(screen.getByRole("textbox", { name: "Production Branch" })).toBeInTheDocument();
    expect(servicesApi.listRepositoryBranches).not.toHaveBeenCalled();
  });

  it("keeps a saved branch that isn't in the list instead of replacing it", async () => {
    vi.mocked(servicesApi.listRepositoryBranches).mockResolvedValue(BRANCHES);
    renderPicker({ initial: "hotfix/old" });
    await waitFor(() => expect(servicesApi.listRepositoryBranches).toHaveBeenCalled());
    expect(await screen.findByRole("button", { name: /Choose from the branch list/i })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Production Branch" })).toHaveValue("hotfix/old");
  });

  it("says when the list was cut short", async () => {
    vi.mocked(servicesApi.listRepositoryBranches).mockResolvedValue({ ...BRANCHES, truncated: true });
    renderPicker();
    expect(await screen.findByText(/Only the first branches are listed/)).toBeInTheDocument();
  });
});

describe("wizard with the branch picker", () => {
  it("deploys the branch chosen from the list", async () => {
    vi.mocked(servicesApi.getGithubWhoami).mockResolvedValue({ installation_id: 1, github_login: "octo" } as never);
    vi.mocked(servicesApi.listGithubRepositories).mockResolvedValue([
      { id: 7, full_name: "org/app", private: false, default_branch: "main" },
    ] as never);
    vi.mocked(servicesApi.listRepositoryBranches).mockResolvedValue(BRANCHES);
    vi.mocked(deploymentsApi.orchestrate).mockResolvedValue({ deployment_id: "dep-9" } as never);

    const { default: NewProjectPage } = await import("../../app/(workspace)/projects/new/page");
    render(<NewProjectPage />, { wrapper: TestQueryProvider });

    fireEvent.click(await screen.findByRole("button", { name: /org\/app/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));

    const select = await screen.findByRole("combobox", { name: "Production Branch" });
    expect(servicesApi.listRepositoryBranches).toHaveBeenCalledWith(7, expect.anything());
    fireEvent.change(select, { target: { value: "feature/login" } });

    fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Review Configuration/i }));
    fireEvent.click(await screen.findByRole("button", { name: "Start deployment" }));

    await waitFor(() => expect(deploymentsApi.orchestrate).toHaveBeenCalled());
    expect(vi.mocked(deploymentsApi.orchestrate).mock.calls[0][0]).toMatchObject({ target_revision: "feature/login" });
    expect(push).toHaveBeenCalledWith("/projects/dep-9");
  });
});
