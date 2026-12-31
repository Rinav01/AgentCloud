import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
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
  const list = await screen.findByRole("list", { name: "Projects" });
  expect(list).toHaveTextContent("Owner: you");
  expect(list).not.toHaveTextContent("shop");

  fireEvent.click(screen.getByRole("button", { name: "Everyone" }));
  await screen.findByText("shop");
  expect(screen.getByRole("list", { name: "Projects" })).toHaveTextContent("Owner: asha");
});

it("changes nothing for other people", async () => {
  auth.isAdmin = false;
  vi.mocked(projectsApi.list).mockResolvedValue([app("2", "shop")]);
  open();
  const list = await screen.findByRole("list", { name: "Projects" });
  expect(list).not.toHaveTextContent("Owner");
  expect(screen.queryByRole("button", { name: "Everyone" })).toBeNull();
  expect(vi.mocked(projectsApi.list).mock.calls.every(([, everyone]) => !everyone)).toBe(true);
});

it("offers search, filter and sort only once the list is long", async () => {
  open();
  await screen.findByRole("list", { name: "Projects" });
  expect(screen.queryByRole("textbox", { name: "Filter projects" })).toBeNull();
});

it("filters a long list", async () => {
  const many = ["a", "b", "c", "d", "e", "shop"].map((name, i) => app(String(i), name));
  vi.mocked(projectsApi.list).mockResolvedValue(many);
  open();
  fireEvent.change(await screen.findByRole("textbox", { name: "Filter projects" }), { target: { value: "shop" } });
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
});

it("shows one button when there are no projects", async () => {
  vi.mocked(projectsApi.list).mockResolvedValue([]);
  open();
  expect(await screen.findAllByRole("link", { name: /Deploy your first app/i })).toHaveLength(1);
  expect(screen.queryByRole("link", { name: /New project/i })).toBeNull();
});
