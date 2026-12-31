import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ClipPathTabs,
  HoldToConfirmButton,
  RevealGroup,
  RevealItem,
  SpotlightCard,
  SpringCounter,
} from "@/components/motion";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { MotionEngineProvider } from "@/lib/motion-engine";

describe("Phase 2 Complex Motion Primitives", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("SpringCounter renders formatted tabular-nums text", () => {
    render(
      <MotionEngineProvider>
        <SpringCounter value={94} suffix="%" data-testid="counter" />
      </MotionEngineProvider>
    );

    const el = screen.getByText("94%");
    expect(el).toBeInTheDocument();
    expect(el).toHaveClass("tabular-nums");
  });

  it("ClipPathTabs switches active tab and exposes accessible tablist semantics", () => {
    const onChange = vi.fn();
    render(
      <MotionEngineProvider>
        <ClipPathTabs
          ariaLabel="Framework selector"
          value="fastapi"
          onChange={onChange}
          items={[
            { key: "fastapi", label: "FastAPI" },
            { key: "nextjs", label: "Next.js 15" },
          ]}
        />
      </MotionEngineProvider>
    );

    const tablist = screen.getByRole("tablist", { name: "Framework selector" });
    expect(tablist).toBeInTheDocument();

    const fastapiTab = screen.getByRole("tab", { name: "FastAPI" });
    const nextjsTab = screen.getByRole("tab", { name: "Next.js 15" });
    expect(fastapiTab).toHaveAttribute("aria-selected", "true");
    expect(nextjsTab).toHaveAttribute("aria-selected", "false");

    fireEvent.click(nextjsTab);
    expect(onChange).toHaveBeenCalledWith("nextjs");
  });

  it("SpotlightCard and ChoreographedReveal render content cleanly", () => {
    render(
      <MotionEngineProvider>
        <SpotlightCard enableTilt>
          <RevealGroup>
            <RevealItem index={0}>
              <span>Stage 01</span>
            </RevealItem>
            <RevealItem index={1}>
              <span>Stage 02</span>
            </RevealItem>
          </RevealGroup>
        </SpotlightCard>
      </MotionEngineProvider>
    );

    expect(screen.getByText("Stage 01")).toBeInTheDocument();
    expect(screen.getByText("Stage 02")).toBeInTheDocument();
  });

  it("HoldToConfirmButton ignores early release and confirms only after full hold duration", () => {
    const onConfirm = vi.fn();
    render(
      <MotionEngineProvider>
        <HoldToConfirmButton
          label="Hold to Delete"
          holdingLabel="Keep holding..."
          holdDurationMs={1000}
          onConfirm={onConfirm}
        />
      </MotionEngineProvider>
    );

    const btn = screen.getByRole("button", { name: "Hold to Delete" });

    // Short press & early release should NOT trigger onConfirm
    fireEvent.pointerDown(btn, { button: 0 });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    fireEvent.pointerUp(btn);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onConfirm).not.toHaveBeenCalled();

    // Full hold should trigger onConfirm once
    fireEvent.pointerDown(btn, { button: 0 });
    expect(screen.getByRole("button", { name: "Keep holding..." })).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("ConfirmDialog with holdToConfirm={true} requires holding the confirm button", () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    render(
      <MotionEngineProvider>
        <ConfirmDialog
          isOpen={true}
          title="Delete project?"
          description="This action cannot be undone."
          confirmLabel="Hold to Delete Project"
          holdingLabel="Keep holding to delete..."
          holdToConfirm={true}
          holdDurationMs={800}
          tone="danger"
          onConfirm={onConfirm}
          onClose={onClose}
        />
      </MotionEngineProvider>
    );

    const btn = screen.getByRole("button", { name: "Hold to Delete Project" });
    fireEvent.click(btn);
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.keyDown(btn, { key: "Enter" });
    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
