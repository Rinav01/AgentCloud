import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EmptyState from "@/components/ui/EmptyState";
import Tooltip, { resetTooltipWarmState } from "@/components/ui/Tooltip";
import AppShell from "@/components/layout/AppShell";
import { ModalSurface, MotionEngineProvider } from "@/lib/motion-engine";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
  usePathname: () => "/projects",
  useSearchParams: () => new URLSearchParams(),
}));

describe("Batch 1 Design System: AppShell, EmptyState, Tooltip & Instant ModalSurface", () => {
  const originalAnimate = Element.prototype.animate;

  beforeEach(() => {
    resetTooltipWarmState();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    Element.prototype.animate = originalAnimate;
  });

  it("renders EmptyState with instructional title, description, and actions", () => {
    render(
      <EmptyState
        title="No deployments yet"
        description="Connect GitHub or launch a sample app to begin."
        action={<button type="button">Deploy Repo</button>}
      />
    );

    expect(screen.getByText("No deployments yet")).toBeInTheDocument();
    expect(
      screen.getByText("Connect GitHub or launch a sample app to begin.")
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Deploy Repo" })).toBeInTheDocument();
  });

  it("Tooltip delays initial hover and opens adjacent tooltips instantaneously with data-instant", () => {
    vi.useFakeTimers();
    render(
      <MotionEngineProvider>
        <div>
          <Tooltip content="Logs panel" delayMs={300}>
            <button type="button">First</button>
          </Tooltip>
          <Tooltip content="Settings panel" delayMs={300}>
            <button type="button">Second</button>
          </Tooltip>
        </div>
      </MotionEngineProvider>
    );

    const firstTrigger = screen.getByText("First").closest("span")!;
    const secondTrigger = screen.getByText("Second").closest("span")!;

    fireEvent.mouseEnter(firstTrigger);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(300);
    });

    const firstTip = screen.getByRole("tooltip");
    expect(firstTip).toHaveTextContent("Logs panel");
    expect(firstTip).not.toHaveAttribute("data-instant");

    fireEvent.mouseLeave(firstTrigger);
    fireEvent.mouseEnter(secondTrigger);

    const secondTip = screen.getByRole("tooltip");
    expect(secondTip).toHaveTextContent("Settings panel");
    expect(secondTip).toHaveAttribute("data-instant", "true");
  });

  it("ModalSurface with instant={true} toggles synchronously without WAAPI animation", () => {
    const animateSpy = vi.fn(() => ({
      finished: new Promise(() => {}),
      cancel: vi.fn(),
    }));
    Element.prototype.animate = animateSpy as unknown as typeof Element.prototype.animate;

    const { rerender } = render(
      <MotionEngineProvider>
        <ModalSurface
          isOpen={true}
          instant={true}
          role="dialog"
          aria-modal="true"
          aria-label="Command Palette"
          panelClassName="panel"
        >
          <div>Instant Palette</div>
        </ModalSurface>
      </MotionEngineProvider>
    );

    expect(screen.getByText("Instant Palette")).toBeInTheDocument();
    expect(animateSpy).not.toHaveBeenCalled();

    rerender(
      <MotionEngineProvider>
        <ModalSurface
          isOpen={false}
          instant={true}
          role="dialog"
          aria-modal="true"
          aria-label="Command Palette"
          panelClassName="panel"
        >
          <div>Instant Palette</div>
        </ModalSurface>
      </MotionEngineProvider>
    );

    expect(screen.queryByText("Instant Palette")).not.toBeInTheDocument();
    expect(animateSpy).not.toHaveBeenCalled();
  });

  it("AppShell renders sidebar navigation, main landmark, and persists collapse state", () => {
    render(
      <MotionEngineProvider>
        <AppShell>
          <div>Workspace Content</div>
        </AppShell>
      </MotionEngineProvider>
    );

    expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
    const sidebar = screen.getByRole("complementary", { name: "Workspace sidebar" });
    expect(sidebar).toBeInTheDocument();
    expect(within(sidebar).getByRole("link", { name: "Projects" })).toHaveAttribute("aria-current", "page");

    const collapseBtn = screen.getByTestId("sidebar-collapse-toggle");
    expect(collapseBtn).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(collapseBtn);
    expect(collapseBtn).toHaveAttribute("aria-expanded", "false");
    expect(localStorage.getItem("agentcloud_sidebar_collapsed")).toBe("1");
  });
});
