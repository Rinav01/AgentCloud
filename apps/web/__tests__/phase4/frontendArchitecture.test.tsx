import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createTestQueryClient } from "../testUtils";
import { useDeploymentQuery } from "@/lib/hooks/useDeploymentQueries";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import PageTransition from "@/components/ui/pagetrans";
import GlobalErrorBoundary from "@/app/error";
import NotFoundPage from "@/app/not-found";
import AppShell from "@/components/layout/AppShell";
import { MotionEngineProvider } from "@/lib/motion-engine";
import { AuthProvider } from "@/context/AuthContext";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/projects",
}));

describe("Phase 4 Frontend Architecture", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("deduplicates concurrent useDeploymentQuery callers and stops polling on terminal state", async () => {
    const getDepSpy = vi
      .spyOn(deploymentsApi, "getDeployment")
      .mockResolvedValue({
        id: "dep-term-1",
        state: "LIVE",
        version: 1,
        slug: "demo-live",
        repository: { full_name: "org/repo" },
      });

    function DualConsumer() {
      const a = useDeploymentQuery("dep-term-1", { pollIntervalMs: 50 });
      const b = useDeploymentQuery("dep-term-1", { pollIntervalMs: 50 });
      return (
        <div>
          <span>{a.data?.state || "loading"}</span>
          <span>{b.data?.slug || "loading"}</span>
        </div>
      );
    }

    const client = createTestQueryClient();
    render(
      <QueryClientProvider client={client}>
        <DualConsumer />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("LIVE")).toBeInTheDocument();
      expect(screen.getByText("demo-live")).toBeInTheDocument();
    });

    await new Promise((r) => setTimeout(r, 150));
    expect(getDepSpy).toHaveBeenCalledTimes(1);
  });

  it("PageTransition does not leave permanent willChange on root element", async () => {
    const { container } = render(
      <MotionEngineProvider>
        <PageTransition>
          <div>Page Body</div>
        </PageTransition>
      </MotionEngineProvider>
    );
    const rootDiv = container.firstElementChild as HTMLElement;
    await waitFor(() => {
      expect(rootDiv.style.willChange).toBe("");
    });
  });

  it("renders error boundary with reset action and not-found page", () => {
    const resetFn = vi.fn();
    const { unmount } = render(
      <GlobalErrorBoundary error={new Error("Boom")} reset={resetFn} />
    );
    expect(screen.getByText("Something went wrong")).toBeInTheDocument();
    expect(screen.getByText("Boom")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Try again/i }));
    expect(resetFn).toHaveBeenCalledTimes(1);
    unmount();

    render(<NotFoundPage />);
    expect(screen.getByText("Page could not be located")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Projects/i })).toHaveAttribute(
      "href",
      "/projects"
    );
  });

  it("AppShell is idempotent when nested inside itself", () => {
    const client = createTestQueryClient();
    render(
      <QueryClientProvider client={client}>
        <MotionEngineProvider>
          <AuthProvider>
            <AppShell>
              <AppShell>
                <div>Inner Workspace Content</div>
              </AppShell>
            </AppShell>
          </AuthProvider>
        </MotionEngineProvider>
      </QueryClientProvider>
    );

    expect(screen.getByText("Inner Workspace Content")).toBeInTheDocument();
    expect(screen.getAllByRole("navigation").length).toBeLessThanOrEqual(2);
  });
});
