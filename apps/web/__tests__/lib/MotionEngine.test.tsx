import React, { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CollapseReveal,
  DURATIONS,
  FlipController,
  ModalSurface,
  MotionEngineProvider,
  PopoverSurface,
  SPRING_MICRO,
  SPRING_SNAPPY,
  SlideBanner,
  StepTransition,
  TabPanel,
  animateElement,
  buildTransformSpringKeyframes,
  computeFlipDelta,
  solveSpring,
  useFlipShared,
} from "@/lib/motion-engine";
import { ToastProvider, useToast } from "@/components/ui/ToastProvider";

function MultiToastHarness() {
  const { toast } = useToast();
  return (
    <div>
      <button
        type="button"
        onClick={() => toast({ title: "First Alert", tone: "info" })}
      >
        Add First
      </button>
      <button
        type="button"
        onClick={() => toast({ title: "Second Alert", tone: "success" })}
      >
        Add Second
      </button>
    </div>
  );
}

function SharedTabHarness() {
  const [active, setActive] = useState<"a" | "b">("a");
  const { registerItem, indicatorRef } = useFlipShared(active);
  return (
    <div>
      <button
        type="button"
        data-tab="a"
        ref={registerItem("a")}
        onClick={() => setActive("a")}
      >
        {active === "a" && <span data-testid="shared-pill" ref={indicatorRef} />}
        <span>Tab A</span>
      </button>
      <button
        type="button"
        data-tab="b"
        ref={registerItem("b")}
        onClick={() => setActive("b")}
      >
        {active === "b" && <span data-testid="shared-pill" ref={indicatorRef} />}
        <span>Tab B</span>
      </button>
    </div>
  );
}

describe("Custom Motion & FLIP Engine", () => {
  const originalAnimate = Element.prototype.animate;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    Element.prototype.animate = originalAnimate;
  });

  it("solves and memoizes crisp developer-tool springs with minimal overshoot", () => {
    const snappy = solveSpring(SPRING_SNAPPY);
    const snappyCached = solveSpring(SPRING_SNAPPY);
    const micro = solveSpring(SPRING_MICRO);

    expect(snappy).toBe(snappyCached);
    expect(snappy.samples[0]).toBe(0);
    expect(snappy.samples[snappy.samples.length - 1]).toBe(1);
    expect(snappy.durationMs).toBeGreaterThanOrEqual(120);
    expect(snappy.durationMs).toBeLessThanOrEqual(300);

    const maxSnappySample = Math.max(...snappy.samples);
    expect(maxSnappySample).toBeLessThanOrEqual(1.05);

    expect(micro.durationMs).toBeGreaterThanOrEqual(100);
    expect(micro.durationMs).toBeLessThanOrEqual(260);
  });

  it("builds GPU-composited transform keyframes with clamped opacity", () => {
    const { keyframes, duration } = buildTransformSpringKeyframes(
      { x: 16, y: -8, scaleX: 0.96, scaleY: 0.96, opacity: 0 },
      { x: 0, y: 0, scaleX: 1, scaleY: 1, opacity: 1 },
      SPRING_SNAPPY
    );

    expect(duration).toBeGreaterThan(0);
    expect(keyframes.length).toBeGreaterThan(2);
    expect(String(keyframes[0].transform)).toContain("translate3d(16.000px, -8.000px, 0)");
    expect(String(keyframes[keyframes.length - 1].transform)).toContain(
      "translate3d(0.000px, 0.000px, 0) scale(1.0000, 1.0000)"
    );
    for (const frame of keyframes) {
      expect(Number(frame.opacity)).toBeGreaterThanOrEqual(0);
      expect(Number(frame.opacity)).toBeLessThanOrEqual(1);
    }
  });

  it("computes accurate FLIP deltas and skips stationary or zero-sized boxes", () => {
    const delta = computeFlipDelta(
      { left: 20, top: 40, width: 100, height: 40 },
      { left: 20, top: 100, width: 200, height: 40 },
      { scale: true }
    );
    // Center of first: (70, 60); center of last: (120, 120) -> dx=-50, dy=-60, sx=0.5, sy=1
    expect(delta).toEqual({ dx: -50, dy: -60, sx: 0.5, sy: 1 });

    expect(
      computeFlipDelta(
        { left: 10, top: 20, width: 100, height: 40 },
        { left: 10.2, top: 20.1, width: 100, height: 40 }
      )
    ).toBeNull();

    expect(
      computeFlipDelta(
        { left: 0, top: 0, width: 0, height: 20 },
        { left: 50, top: 50, width: 100, height: 20 }
      )
    ).toBeNull();
  });

  it("FlipController animates moved elements via WAAPI and ignores unmoved elements", () => {
    const animateSpy = vi.fn().mockImplementation(() => ({
      finished: Promise.resolve(),
      cancel: vi.fn(),
    }));
    Element.prototype.animate = animateSpy;

    const movingEl = document.createElement("div");
    const staticEl = document.createElement("div");
    document.body.appendChild(movingEl);
    document.body.appendChild(staticEl);

    let movingY = 200;
    vi.spyOn(movingEl, "getBoundingClientRect").mockImplementation(
      () =>
        ({
          left: 16,
          top: movingY,
          width: 240,
          height: 56,
          right: 256,
          bottom: movingY + 56,
          x: 16,
          y: movingY,
          toJSON: () => {},
        }) as DOMRect
    );
    vi.spyOn(staticEl, "getBoundingClientRect").mockImplementation(
      () =>
        ({
          left: 16,
          top: 40,
          width: 240,
          height: 56,
          right: 256,
          bottom: 96,
          x: 16,
          y: 40,
          toJSON: () => {},
        }) as DOMRect
    );

    const controller = new FlipController();
    controller.register("moving", movingEl);
    controller.register("static", staticEl);
    controller.capture();

    movingY = 120; // moved up 80px -> invert delta is +80px
    controller.play({ spring: SPRING_SNAPPY, scale: false, reducedMotion: false });

    expect(animateSpy).toHaveBeenCalledTimes(1);
    const firstCallKeyframes = animateSpy.mock.calls[0][0] as Keyframe[];
    expect(String(firstCallKeyframes[0].transform)).toContain(
      "translate3d(0.000px, 80.000px, 0)"
    );

    movingEl.remove();
    staticEl.remove();
  });

  it("cancels superseded WAAPI animations on the same channel and respects reducedMotion", () => {
    const cancelFirst = vi.fn();
    const cancelSecond = vi.fn();
    const animateSpy = vi
      .fn()
      .mockReturnValueOnce({ finished: new Promise(() => {}), cancel: cancelFirst })
      .mockReturnValueOnce({ finished: Promise.resolve(), cancel: cancelSecond });
    Element.prototype.animate = animateSpy;

    const el = document.createElement("div");
    animateElement(el, [{ opacity: 0 }, { opacity: 1 }], {
      duration: 150,
      channel: "enter",
      reducedMotion: false,
    });
    animateElement(el, [{ opacity: 0 }, { opacity: 1 }], {
      duration: 150,
      channel: "enter",
      reducedMotion: false,
    });

    expect(cancelFirst).toHaveBeenCalledTimes(1);
    expect(animateSpy).toHaveBeenCalledTimes(2);

    const onFinish = vi.fn();
    animateElement(el, [{ opacity: 0 }, { opacity: 1 }], {
      duration: 150,
      channel: "enter",
      reducedMotion: true,
      onFinish,
    });

    expect(cancelSecond).toHaveBeenCalledTimes(1);
    expect(animateSpy).toHaveBeenCalledTimes(2);
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it("mounts and unmounts ModalSurface and PopoverSurface cleanly with ARIA attributes", async () => {
    const { rerender } = render(
      <MotionEngineProvider>
        <ModalSurface
          isOpen={true}
          role="dialog"
          aria-modal="true"
          aria-label="Sample Modal"
          panelClassName="panel"
        >
          <div>Modal Content</div>
        </ModalSurface>
        <PopoverSurface
          isOpen={true}
          role="dialog"
          aria-label="Sample Popover"
          className="popover"
        >
          <div>Popover Content</div>
        </PopoverSurface>
      </MotionEngineProvider>
    );

    expect(screen.getByRole("dialog", { name: "Sample Modal" })).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Sample Popover" })).toBeInTheDocument();

    rerender(
      <MotionEngineProvider>
        <ModalSurface
          isOpen={false}
          role="dialog"
          aria-modal="true"
          aria-label="Sample Modal"
          panelClassName="panel"
        >
          <div>Modal Content</div>
        </ModalSurface>
        <PopoverSurface
          isOpen={false}
          role="dialog"
          aria-label="Sample Popover"
          className="popover"
        >
          <div>Popover Content</div>
        </PopoverSurface>
      </MotionEngineProvider>
    );

    await waitFor(() => {
      expect(screen.queryByText("Modal Content")).not.toBeInTheDocument();
      expect(screen.queryByText("Popover Content")).not.toBeInTheDocument();
    });
  });

  it("ToastProvider renders and dismisses stacked notifications with FLIP wired", async () => {
    render(
      <MotionEngineProvider>
        <ToastProvider>
          <MultiToastHarness />
        </ToastProvider>
      </MotionEngineProvider>
    );

    fireEvent.click(screen.getByText("Add First"));
    fireEvent.click(screen.getByText("Add Second"));

    expect(screen.getByText("First Alert")).toBeInTheDocument();
    expect(screen.getByText("Second Alert")).toBeInTheDocument();

    const dismissButtons = screen.getAllByRole("button", {
      name: "Dismiss notification",
    });
    expect(dismissButtons).toHaveLength(2);

    fireEvent.click(dismissButtons[0]);
    await waitFor(() => {
      expect(screen.queryByText("First Alert")).not.toBeInTheDocument();
    });
    expect(screen.getByText("Second Alert")).toBeInTheDocument();
  });

  it("useFlipShared morphs and glides indicator from previous tab rect to active tab rect", () => {
    const animateSpy = vi.fn().mockImplementation(() => ({
      finished: Promise.resolve(),
      cancel: vi.fn(),
    }));
    Element.prototype.animate = animateSpy;

    const makeRect = (left: number, width: number): DOMRect =>
      ({
        left,
        top: 0,
        width,
        height: 32,
        right: left + width,
        bottom: 32,
        x: left,
        y: 0,
        toJSON: () => {},
      }) as DOMRect;

    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        const tabAttr =
          this.getAttribute("data-tab") ||
          this.parentElement?.getAttribute("data-tab");
        if (tabAttr === "b") return makeRect(100, 200);
        return makeRect(0, 100);
      });

    render(
      <MotionEngineProvider>
        <SharedTabHarness />
      </MotionEngineProvider>
    );

    expect(animateSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Tab B"));

    expect(animateSpy).toHaveBeenCalledTimes(1);
    const frames = animateSpy.mock.calls[0][0] as Keyframe[];
    expect(String(frames[0].transform)).toContain(
      "translate3d(-150.000px, 0.000px, 0) scale(0.5000, 1.0000)"
    );

    rectSpy.mockRestore();
  });

  it("TabPanel skips initial mount animation and lifts smoothly on tab switch", () => {
    const animateSpy = vi.fn().mockImplementation(() => ({
      finished: Promise.resolve(),
      cancel: vi.fn(),
    }));
    Element.prototype.animate = animateSpy;

    const { rerender } = render(
      <MotionEngineProvider>
        <TabPanel panelKey="overview">
          <div>Overview Body</div>
        </TabPanel>
      </MotionEngineProvider>
    );

    expect(animateSpy).not.toHaveBeenCalled();

    rerender(
      <MotionEngineProvider>
        <TabPanel panelKey="logs">
          <div>Logs Body</div>
        </TabPanel>
      </MotionEngineProvider>
    );

    expect(animateSpy).toHaveBeenCalledTimes(1);
    const [frames, opts] = animateSpy.mock.calls[0] as [
      Keyframe[],
      KeyframeAnimationOptions,
    ];
    expect(String(frames[0].transform)).toContain("translate3d(0, 4px, 0)");
    expect(opts.duration).toBe(DURATIONS.micro);
  });

  it("StepTransition skips initial mount and slides directionally between steps", () => {
    const animateSpy = vi.fn().mockImplementation(() => ({
      finished: Promise.resolve(),
      cancel: vi.fn(),
    }));
    Element.prototype.animate = animateSpy;

    const { rerender } = render(
      <MotionEngineProvider>
        <StepTransition stepKey={1} direction={1}>
          <div>Step 1</div>
        </StepTransition>
      </MotionEngineProvider>
    );

    expect(animateSpy).not.toHaveBeenCalled();

    rerender(
      <MotionEngineProvider>
        <StepTransition stepKey={2} direction={1}>
          <div>Step 2</div>
        </StepTransition>
      </MotionEngineProvider>
    );

    expect(animateSpy).toHaveBeenCalledTimes(1);
    const forwardFrames = animateSpy.mock.calls[0][0] as Keyframe[];
    expect(String(forwardFrames[0].transform)).toContain("translate3d(16px, 0, 0)");

    rerender(
      <MotionEngineProvider>
        <StepTransition stepKey={1} direction={-1}>
          <div>Step 1</div>
        </StepTransition>
      </MotionEngineProvider>
    );

    expect(animateSpy).toHaveBeenCalledTimes(2);
    const backFrames = animateSpy.mock.calls[1][0] as Keyframe[];
    expect(String(backFrames[0].transform)).toContain("translate3d(-16px, 0, 0)");
  });

  it("CollapseReveal expands and collapses with height/opacity animation", async () => {
    const { rerender } = render(
      <MotionEngineProvider>
        <CollapseReveal isOpen={true}>
          <div>Expandable Details</div>
        </CollapseReveal>
      </MotionEngineProvider>
    );

    expect(screen.getByText("Expandable Details")).toBeInTheDocument();

    rerender(
      <MotionEngineProvider>
        <CollapseReveal isOpen={false}>
          <div>Expandable Details</div>
        </CollapseReveal>
      </MotionEngineProvider>
    );

    await waitFor(() => {
      expect(screen.queryByText("Expandable Details")).not.toBeInTheDocument();
    });
  });

  it("SlideBanner mounts/unmounts cleanly and animateElement forwards stagger delay", async () => {
    const animateSpy = vi.fn().mockImplementation(() => ({
      finished: Promise.resolve(),
      cancel: vi.fn(),
    }));

    const { rerender } = render(
      <MotionEngineProvider>
        <SlideBanner isOpen={true} role="region" aria-label="Action Alert">
          <div>Take Action</div>
        </SlideBanner>
      </MotionEngineProvider>
    );

    expect(screen.getByRole("region", { name: "Action Alert" })).toBeInTheDocument();

    rerender(
      <MotionEngineProvider>
        <SlideBanner isOpen={false} role="region" aria-label="Action Alert">
          <div>Take Action</div>
        </SlideBanner>
      </MotionEngineProvider>
    );

    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "Action Alert" })).not.toBeInTheDocument();
    });

    Element.prototype.animate = animateSpy;
    const card = document.createElement("div");
    animateElement(
      card,
      [{ opacity: 0 }, { opacity: 1 }],
      { duration: 180, delay: 75, channel: "card-enter", reducedMotion: false }
    );

    expect(animateSpy).toHaveBeenCalledTimes(1);
    const opts = animateSpy.mock.calls[0][1] as KeyframeAnimationOptions;
    expect(opts.delay).toBe(75);
  });
});
