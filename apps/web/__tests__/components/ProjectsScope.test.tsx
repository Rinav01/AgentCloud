import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import ProjectsPage from "../../app/(workspace)/projects/page";
import { ToastProvider } from "../../components/ui/ToastProvider";
import { projectsApi } from "../../lib/api/projectsApi";
import type { Project } from "../../lib/api/types";
import { TestQueryProvider } from "../testUtils";

const auth = vi.hoisted(() => ({ isAdmin: true, authenticated: true, loading: false }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/projects",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../components/layout/AppShell", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/deployment/DeploymentLivePreview", () => ({
  default: () => null,
  validatePreviewUrl: () => null,
}));
vi.mock("../../lib/api/projectsApi", () => ({ projectsApi: { list: vi.fn(), delete: vi.fn() } }));

const app = (id: string, name: string, owner?: Project["owner"]): Project => ({
  id, name, description: "", status: "Stopped", updated: "today", repo: "", deployment_id: id, owner,
});
const mine = app("1", "console", { name: "root", isMe: true });
const theirs = app("2", "shop", { name: "asha", isMe: false });

const open = () =>
  render(
    <TestQueryProvider>
      <ToastProvider>
        <ProjectsPage />
      </ToastProvider>
    </TestQueryProvider>
  );

beforeEach(() => {
  auth.isAdmin = true;
  vi.mocked(projectsApi.list).mockReset();
  vi.mocked(projectsApi.list).mockImplementation(async (_signal, everyone) => (everyone ? [mine, theirs] : [mine]));
});

it("starts with the administrator's own apps and labels other people's", async () => {
  open();
  const list = await screen.findByRole("listbox", { name: "Projects" });
  expect(list).toHaveTextContent("Owner: you");
  expect(list).not.toHaveTextContent("shop");

  fireEvent.click(screen.getByRole("button", { name: "Everyone" }));
  fireEvent.click(await screen.findByText("shop"));
  expect(screen.getByRole("listbox", { name: "Projects" })).toHaveTextContent("Owner: asha");
  expect(screen.getByTestId("project-inspector")).toHaveTextContent("asha's app, not yours");

  fireEvent.click(within(screen.getByTestId("project-inspector")).getByRole("button", { name: /Delete/ }));
  expect(await screen.findByRole("dialog")).toHaveTextContent("This app belongs to asha, not to you.");
});

it("changes nothing for other people", async () => {
  auth.isAdmin = false;
  vi.mocked(projectsApi.list).mockResolvedValue([app("2", "shop")]);
  open();
  const list = await screen.findByRole("listbox", { name: "Projects" });
  expect(list).not.toHaveTextContent("Owner");
  expect(screen.queryByRole("button", { name: "Everyone" })).toBeNull();
  expect(vi.mocked(projectsApi.list).mock.calls.every(([, everyone]) => !everyone)).toBe(true);
});
