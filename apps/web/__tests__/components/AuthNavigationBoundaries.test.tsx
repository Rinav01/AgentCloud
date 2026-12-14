import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicNavbar from "@/components/layout/PublicNavbar";
import AppShell from "@/components/layout/AppShell";
import Navbar from "@/components/layout/Navbar";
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

function makeFakeJwt(claims: Record<string, unknown> = {}) {
  const b64 = (obj: Record<string, unknown>) =>
    btoa(JSON.stringify(obj))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  const header = b64({ alg: "HS256", typ: "JWT" });
  const payload = b64({
    sub: "user-123",
    exp: Math.floor(Date.now() / 1000) + 3600,
    role: "user",
    ...claims,
  });
  return `${header}.${payload}.signature`;
}

function clearAuthCookie() {
  document.cookie = "agentcloud_session_token=; path=/; max-age=0";
}

describe("Auth/Session Navigation & Shell Boundaries", () => {
  beforeEach(() => {
    currentPathname = "/";
    localStorage.clear();
    clearAuthCookie();
    vi.clearAllMocks();
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: "ok" }),
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("PublicNavbar shows Sign In / Get Started when logged out and Open Workspace / user / Sign out when logged in", async () => {
    const { rerender } = render(<PublicNavbar />);

    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Sign In" })).toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: /Get Started/i })).toBeInTheDocument();
    expect(screen.queryByTestId("public-nav-workspace")).not.toBeInTheDocument();

    localStorage.setItem("agentcloud_session_token", makeFakeJwt());
    localStorage.setItem(
      "agentcloud_user_profile",
      JSON.stringify({ username: "devtest", email: "devtest@agentcloud.dev" })
    );
    currentPathname = "/about";
    rerender(<PublicNavbar />);

    await waitFor(() => {
      expect(screen.getByTestId("public-nav-workspace")).toBeInTheDocument();
    });
    expect(screen.getByTestId("public-nav-user")).toHaveTextContent("devtest");
    expect(screen.queryByRole("link", { name: "Sign In" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("public-nav-signout"));
    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Sign In" })).toBeInTheDocument();
    });
    expect(localStorage.getItem("agentcloud_session_token")).toBeNull();
  });

  it("AppShell hides workspace sidebar on public routes (/services) when logged out and shows it when logged in", async () => {
    currentPathname = "/services";
    const { rerender } = render(
      <MotionEngineProvider>
        <AppShell>
          <div>Services Topology</div>
        </AppShell>
      </MotionEngineProvider>
    );

    expect(screen.getByText("Services Topology")).toBeInTheDocument();
    expect(
      screen.queryByRole("complementary", { name: "Workspace sidebar" })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign In" })).toBeInTheDocument();

    // Now sign in and re-evaluate
    localStorage.setItem("agentcloud_session_token", makeFakeJwt());
    localStorage.setItem(
      "agentcloud_user_profile",
      JSON.stringify({ username: "devtest", email: "devtest@agentcloud.dev" })
    );
    rerender(
      <MotionEngineProvider>
        <AppShell>
          <div>Services Topology Updated</div>
        </AppShell>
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
    localStorage.setItem("agentcloud_session_token", makeFakeJwt({ role: "admin" }));
    localStorage.setItem(
      "agentcloud_user_profile",
      JSON.stringify({
        username: "devtest",
        email: "devtest@agentcloud.dev",
        role: "admin",
      })
    );

    const { rerender } = render(
      <MotionEngineProvider>
        <Navbar mode="topbar" />
      </MotionEngineProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("navbar-account-menu")).toBeInTheDocument();
    });
    expect(screen.getByTestId("new-session-btn")).toBeInTheDocument();
    expect(screen.getByTestId("navbar-account-menu")).toHaveTextContent("devtest");

    // Open Account Menu and verify Admin pill + email + 1-click Sign out
    fireEvent.click(screen.getByTestId("navbar-account-menu"));
    const accountMenu = screen.getByRole("menu", { name: "Account options" });
    expect(within(accountMenu).getByText("devtest@agentcloud.dev")).toBeInTheDocument();
    expect(within(accountMenu).getByText("Admin")).toBeInTheDocument();

    // Open Command Palette and ensure Account Sign In is hidden while authenticated
    fireEvent.click(screen.getByRole("button", { name: "Open command palette" }));
    expect(screen.queryByText("Account Sign In")).not.toBeInTheDocument();
    expect(screen.getByText("All Projects Catalog")).toBeInTheDocument();

    // Close palette and click Sign out
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByTestId("navbar-account-menu"));
    fireEvent.click(screen.getByTestId("navbar-signout-btn"));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/login");
    });

    // Logged-out topbar hides workspace actions and renders Sign In CTA
    rerender(
      <MotionEngineProvider>
        <Navbar mode="topbar" />
      </MotionEngineProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId("navbar-signin-link")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("new-session-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("navbar-account-menu")).not.toBeInTheDocument();
  });
});
