import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { deploymentsApi } from "../../lib/api/deploymentsApi";
import {
  validateBranch,
  validateManualRepo,
  validateRepoFolder,
} from "../../lib/projects/wizardValidation";
import { TestQueryProvider } from "../testUtils";

const push = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn() }),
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
vi.mock("../../lib/api/deploymentsApi", () => ({
  deploymentsApi: { orchestrate: vi.fn() },
}));
vi.mock("../../components/layout/AppShell", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

describe("wizard validation rules", () => {
  it("accepts GitHub URLs and owner/repo, rejects anything else", () => {
    expect(validateManualRepo("")).toBeNull();
    expect(validateManualRepo("https://github.com/octo/app")).toBeNull();
    expect(validateManualRepo("octo/app")).toBeNull();
    expect(validateManualRepo("not a repo")).toMatch(/GitHub repository like/);
  });

  it("checks branch names", () => {
    expect(validateBranch("main")).toBeNull();
    expect(validateBranch("feature/login-v2")).toBeNull();
    expect(validateBranch("")).toMatch(/Enter a branch name/);
    expect(validateBranch("my branch")).toMatch(/spaces/);
    expect(validateBranch("a..b")).toMatch(/isn't a valid branch/);
    expect(validateBranch("-x")).toMatch(/isn't a valid branch/);
    expect(validateBranch("x.lock")).toMatch(/isn't a valid branch/);
  });

  it("checks folders stay inside the repository", () => {
    for (const ok of ["", "./", "apps/backend", "web_app/src-1"]) expect(validateRepoFolder(ok)).toBeNull();
    expect(validateRepoFolder("/etc")).toMatch(/absolute/);
    expect(validateRepoFolder("C:/code")).toMatch(/absolute/);
    expect(validateRepoFolder("apps\\api")).toMatch(/forward slashes/);
    expect(validateRepoFolder("../secrets")).toMatch(/inside the repository/);
    expect(validateRepoFolder("apps/my app")).toMatch(/letters, numbers/);
  });
});

describe("deploy wizard", () => {
  beforeEach(() => {
    // The wizard saves a draft; start each test from a clean wizard.
    window.sessionStorage.clear();
    push.mockReset();
    vi.mocked(deploymentsApi.orchestrate).mockReset();
  });

  async function renderWizard() {
    const { default: NewProjectPage } = await import("../../app/(workspace)/projects/new/page");
    render(<NewProjectPage />, { wrapper: TestQueryProvider });
    fireEvent.click(await screen.findByRole("button", { name: "Git URL" }));
  }

  function typeRepo(value: string) {
    fireEvent.change(screen.getByLabelText(/Repository URL or Owner\/Repo Slug/i), { target: { value } });
  }

  it("step 1: explains a bad repository URL next to the field and won't continue", async () => {
    await renderWizard();
    typeRepo("not a repo");

    expect(screen.getByText(/GitHub repository like/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Repository URL or Owner\/Repo Slug/i)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: /^Continue$/ })).toBeDisabled();

    typeRepo("octo/app");
    expect(screen.queryByText(/GitHub repository like/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Continue$/ })).toBeEnabled();
  });

  it("no longer asks for a project name, description or runtime preset", async () => {
    await renderWizard();
    typeRepo("octo/app");
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));

    expect(screen.queryByText(/Short Description/i)).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("my-service")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));
    expect(screen.getByRole("heading", { name: /Ready to Launch Deployment/i })).toBeInTheDocument();
    expect(screen.queryByText(/Python \/ FastAPI/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Custom Dockerfile/)).not.toBeInTheDocument();
  });

  it("step 2: shows field errors and won't move on until they're fixed", async () => {
    await renderWizard();
    typeRepo("octo/app");
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));

    const branch = screen.getByLabelText(/Production Branch/i);
    fireEvent.change(branch, { target: { value: "my branch" } });
    expect(screen.getByText(/can't contain spaces/)).toBeInTheDocument(); // shown while typing

    fireEvent.change(branch, { target: { value: "" } });
    fireEvent.change(screen.getByLabelText(/Root Directory/i), { target: { value: "../outside" } });
    expect(screen.getByText(/must be inside the repository/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));
    expect(screen.getByText(/Enter a branch name/)).toBeInTheDocument(); // empty: shown after trying
    expect(screen.getByRole("heading", { name: /Branch & Folders/i })).toBeInTheDocument(); // still on step 2
    expect(document.activeElement).toBe(branch); // focus moved to the first problem

    fireEvent.change(branch, { target: { value: "main" } });
    fireEvent.change(screen.getByLabelText(/Root Directory/i), { target: { value: "./" } });
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));
    expect(screen.getByRole("heading", { name: /Ready to Launch Deployment/i })).toBeInTheDocument();
  });

  it("step 2: keeps the folder fields closed until one is needed", async () => {
    await renderWizard();
    typeRepo("octo/app");
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));
    const folders = screen.getByText("Folders (optional)").closest("details")!;
    expect(folders.open).toBe(false);
    fireEvent.change(screen.getByLabelText(/Root Directory/i), { target: { value: "../outside" } });
    expect(folders.open).toBe(true);
    expect(screen.getByTestId("wizard-topology-blueprint")).toBeInTheDocument();
  });

  it("step 3: names the project after the repo and shows launch errors next to the button", async () => {
    vi.mocked(deploymentsApi.orchestrate).mockRejectedValue(new Error("Repository not accessible"));
    await renderWizard();
    typeRepo("https://github.com/octo/shop-api");
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));

    expect(screen.getByText("(from the repository)").parentElement).toHaveTextContent(
      "shop-api(from the repository)"
    );

    fireEvent.click(screen.getByRole("button", { name: /Start deployment/i }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Repository not accessible");
    expect(push).not.toHaveBeenCalled();

    const body = vi.mocked(deploymentsApi.orchestrate).mock.calls[0][0];
    expect(body.repository.full_name).toBe("octo/shop-api");
    expect(body.target_revision).toBe(undefined); // "main" default isn't forced on a pasted URL
  });

  it("step 3: the sign-off choice made on Review is what gets sent (D7)", async () => {
    vi.mocked(deploymentsApi.orchestrate).mockResolvedValue({ deployment_id: "dep-7" } as never);
    await renderWizard();
    typeRepo("octo/app");
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));

    const toggle = screen.getByRole("checkbox", { name: /Ask me to approve before it goes live/i });
    expect(toggle).toBeChecked(); // on by default
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: /Start deployment/i }));

    await waitFor(() => expect(deploymentsApi.orchestrate).toHaveBeenCalled());
    expect(vi.mocked(deploymentsApi.orchestrate).mock.calls[0][0]).toMatchObject({ require_manual_approval: false });
  });
});
