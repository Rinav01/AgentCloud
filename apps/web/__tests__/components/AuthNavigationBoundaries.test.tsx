import React from "react";
import { act, fireEvent, render as rtlRender, screen, waitFor, within } from "@testing-library/react";
import { TestQueryProvider } from "../testUtils";

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: TestQueryProvider });
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicNavbar from "@/components/layout/PublicNavbar";
import AppShell from "@/components/layout/AppShell";
import Navbar from "@/components/layout/Navbar";
import { AuthProvider } from "@/context/AuthContext";
import { authApi } from "@/lib/api/authApi";
import { MotionEngineProvider } from "@/lib/motion-engine";

let currentPathname = "/";
const mockPush = vi.fn();
const mockReplace = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
  }),
  usePathname: () => currentPathname,
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/api/preferencesApi", () => ({
  preferencesApi: {
    listNotifications: vi.fn(() =>
      Promise.resolve({ notifications: [], unread_count: 0 })
    ),
    markAllNotificationsRead: vi.fn(() => Promise.resolve({})),
    markNotificationRead: vi.fn(() => Promise.resolve({})),
  },
}));

describe("Auth/Session Navigation & Shell Boundaries", () => {
  beforeEach(() => {
    currentPathname = "/";
    document.cookie = "agentcloud_csrf=test-csrf; path=/";
    vi.clearAllMocks();
    authApi.logout({ notifyBackend: false });
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: "ok" }),
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    authApi.logout({ notifyBackend: false });
    vi.restoreAllMocks();
  });

  it("PublicNavbar shows Sign In / Get Started when logged out and Open Workspace / user / Sign out when logged in", async () => {
    vi.spyOn(authApi, "getMe").mockResolvedValueOnce(null);

    const { rerender } = render(
      <AuthProvider>
        <PublicNavbar />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: /Get Started/i })).toBeInTheDocument();
    expect(screen.queryByTestId("public-nav-workspace")).not.toBeInTheDocument();

    vi.spyOn(authApi, "getMe").mockResolvedValue({
      id: "user-123",
      username: "devtest",
      email: "devtest@agentcloud.dev",
      is_active: true,
      role: "user",
      created_at: "2026-11-01T00:00:00Z",
    });
    currentPathname = "/about";
    rerender(
      <AuthProvider key="authed">
        <PublicNavbar />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("public-nav-workspace")).toBeInTheDocument();
    });
    expect(screen.getByTestId("public-nav-user")).toHaveTextContent("devtest");
    expect(screen.queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("public-nav-signout"));
    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
    });
    expect(authApi.isAuthenticated()).toBe(false);
  });

  it("AppShell hides workspace sidebar on public routes (/services) when logged out and shows it when logged in", async () => {
    currentPathname = "/services";
    vi.spyOn(authApi, "getMe").mockResolvedValueOnce(null);

    const { rerender } = render(
      <MotionEngineProvider>
        <AuthProvider>
          <AppShell>
            <div>Services Topology</div>
          </AppShell>
        </AuthProvider>
      </MotionEngineProvider>
    );

    expect(screen.getByText("Services Topology")).toBeInTheDocument();
    expect(
      screen.queryByRole("complementary", { name: "Workspace sidebar" })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();

    vi.spyOn(authApi, "getMe").mockResolvedValue({
      id: "user-123",
      username: "devtest",
      email: "devtest@agentcloud.dev",
      is_active: true,
      role: "user",
      created_at: "2026-11-01T00:00:00Z",
    });
    rerender(
      <MotionEngineProvider>
        <AuthProvider key="authed-shell">
          <AppShell>
            <div>Services Topology Updated</div>
          </AppShell>
        </AuthProvider>
      </MotionEngineProvider>
    );

    await waitFor(() => {
      expect(
        screen.getByRole("complementary", { name: "Workspace sidebar" })
      ).toBeInTheDocument();
    });
  });

  it("Navbar exposes signed-in Account Menu with identity & Sign out and hides workspace controls when logged out", async () => {
    currentPathname = "/projects";
    vi.spyOn(authApi, "getMe").mockResolvedValue({
      id: "user-123",
      username: "devtest",
      email: "devtest@agentcloud.dev",
      is_active: true,
      role: "admin",
      created_at: "2026-11-01T00:00:00Z",
    });

    const { rerender } = render(
      <MotionEngineProvider>
        <AuthProvider>
          <Navbar mode="topbar" />
        </AuthProvider>
      </MotionEngineProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("navbar-account-menu")).toBeInTheDocument();
    });
    expect(screen.getByTestId("navbar-account-menu")).toHaveTextContent("devtest");

    fireEvent.click(screen.getByTestId("navbar-account-menu"));
    const accountMenu = screen.getByRole("menu", { name: "Account options" });
    expect(within(accountMenu).getByText("devtest@agentcloud.dev")).toBeInTheDocument();
    expect(within(accountMenu).getByText("Admin")).toBeInTheDocument();
    expect(within(accountMenu).getByTestId("new-session-btn")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open command palette" }));
    expect(screen.queryByText("Account Sign In")).not.toBeInTheDocument();
    expect(screen.getByText("All Projects Catalog")).toBeInTheDocument();

    vi.spyOn(authApi, "getMe").mockResolvedValue(null);
    act(() => {
      authApi.logout({ notifyBackend: false });
    });
    rerender(
      <MotionEngineProvider>
        <AuthProvider>
          <Navbar mode="topbar" />
        </AuthProvider>
      </MotionEngineProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("navbar-signin-link")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("navbar-account-menu")).not.toBeInTheDocument();
  });
});
