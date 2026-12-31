import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import HeroLogo3D from "@/components/landing/hero3d/HeroLogo3D";
import {
  buildLogoStack,
  buildStageScenery,
} from "@/components/landing/hero3d/logoGeometry";
import { buildEnclaveCore } from "@/components/landing/hero3d/enclaveGeometry";
import {
  STAGE_PRESETS,
  evaluateStageState,
} from "@/components/landing/hero3d/poses";
import { MotionEngineProvider } from "@/lib/motion-engine";

const mockSceneProps = vi.fn();

vi.mock("@/components/landing/hero3d/LogoScene", () => ({
  default: (props: { active: boolean; variant?: string }) => {
    mockSceneProps(props);
    return <div data-testid="mock-logo-scene" data-variant={props.variant} />;
  },
}));

describe("Hero3D Geometry, EnclaveCore, Scenery & Stage Presets", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    mockSceneProps.mockClear();
  });

  it("starts both hero and specs presets facing squarely toward the user at neutral state", () => {
    const heroStart = evaluateStageState("hero", {
      hover: 0,
      scrollProgress: 0.5,
      pointerX: 0,
      pointerY: 0,
      elapsed: 0,
    });
    const specsStart = evaluateStageState("specs", {
      hover: 0,
      scrollProgress: 0.5,
      pointerX: 0,
      pointerY: 0,
      elapsed: 0,
    });

    expect(heroStart.yaw).toBeCloseTo(STAGE_PRESETS.hero.yaw, 5);
    expect(heroStart.pitch).toBeCloseTo(STAGE_PRESETS.hero.pitch, 5);
    expect(heroStart.roll).toBeCloseTo(0, 5);

    expect(specsStart.yaw).toBeCloseTo(0, 5);
    expect(specsStart.pitch).toBeCloseTo(STAGE_PRESETS.specs.pitch, 5);
    expect(specsStart.roll).toBeCloseTo(0, 5);
  });

  it("evaluates expanded multi-axis motion, drag orbit, layer wave, and clamping", () => {
    const heroBase = evaluateStageState("hero", {
      hover: 0,
      scrollProgress: 0.5,
      pointerX: 0,
      pointerY: 0,
      elapsed: 0,
    });
    const heroDragged = evaluateStageState("hero", {
      hover: 1,
      scrollProgress: 1,
      pointerX: 1,
      pointerY: -0.5,
      elapsed: 2.0,
      dragYaw: 1.25,
      dragPitch: 0.25,
      dragActive: 1,
    });

    expect(heroDragged.layerGap).toBeGreaterThan(heroBase.layerGap);
    expect(heroDragged.expansion).toBeGreaterThan(heroBase.expansion);
    expect(heroDragged.yaw).toBeGreaterThan(heroBase.yaw + 1.0);
    expect(heroDragged.layerWave).toHaveLength(3);
    expect(Math.abs(heroDragged.layerFan)).toBeLessThanOrEqual(
      STAGE_PRESETS.hero.maxLayerFan + 1e-6
    );

    // Extreme/NaN inputs clamp cleanly without NaN or Infinity
    const extreme = evaluateStageState("hero", {
      hover: Number.NaN,
      scrollProgress: 5,
      pointerX: -10,
      pointerY: 10,
      elapsed: Number.POSITIVE_INFINITY,
      dragYaw: Number.NaN,
      dragPitch: 99,
      dragActive: Number.NaN,
    });
    expect(Number.isFinite(extreme.layerGap)).toBe(true);
    expect(Number.isFinite(extreme.expansion)).toBe(true);
    expect(Number.isFinite(extreme.yaw)).toBe(true);
    expect(Number.isFinite(extreme.pitch)).toBe(true);
    expect(Number.isFinite(extreme.bobY)).toBe(true);
    expect(Number.isFinite(extreme.layerFan)).toBe(true);
  });

  it("buildLogoStack constructs 3 slabs, 3 luminous rims, 4 corner rails, 12 sparks and disposes idempotently", () => {
    const rig = buildLogoStack();
    expect(rig.layerGroups).toHaveLength(3);
    expect(rig.slabs).toHaveLength(3);
    expect(rig.slabMats).toHaveLength(3);
    expect(rig.rimMeshes).toHaveLength(3);
    expect(rig.rails).toHaveLength(4);
    expect(rig.sparks.count).toBe(12);
    expect(rig.sparkSeeds).toHaveLength(12);

    rig.setLayerGap(0.42, [0.01, 0, -0.01], 0.05);
    expect(rig.layerGroups[0].position.y).toBeCloseTo(-0.41, 5);
    expect(rig.layerGroups[2].position.y).toBeCloseTo(0.41, 5);
    expect(rig.layerGroups[0].rotation.y).toBeCloseTo(-0.05, 5);
    expect(rig.layerGroups[2].rotation.y).toBeCloseTo(0.05, 5);

    expect(() => {
      rig.dispose();
      rig.dispose();
    }).not.toThrow();
  });

  it("buildEnclaveCore constructs 8 brackets, 2 gimbals, core, 12 sparks, expands radially and disposes idempotently", () => {
    const enclave = buildEnclaveCore();
    expect(enclave.brackets).toHaveLength(8);
    expect(enclave.outerGimbal).toBeDefined();
    expect(enclave.innerGimbal).toBeDefined();
    expect(enclave.coreGroup).toBeDefined();
    expect(enclave.sparks.count).toBe(12);

    const initialX = Math.abs(enclave.brackets[0].position.x);
    enclave.update(1.0, 0.8, 1.2);
    const expandedX = Math.abs(enclave.brackets[0].position.x);
    expect(expandedX).toBeGreaterThan(initialX);

    expect(() => {
      enclave.dispose();
      enclave.dispose();
    }).not.toThrow();
  });

  it("buildStageScenery constructs floor grid, 2 orbital rings, ground glow, 24 dust points and disposes idempotently", () => {
    const scenery = buildStageScenery();
    expect(scenery.outerRing).toBeDefined();
    expect(scenery.innerRing).toBeDefined();
    expect(scenery.groundGlow).toBeDefined();
    expect(scenery.dustSeeds).toHaveLength(24);
    expect(scenery.dustPoints.geometry.getAttribute("position").count).toBe(24);

    scenery.setOpacity(0.5);
    scenery.update(1.0, 0.4);

    expect(() => {
      scenery.dispose();
      scenery.dispose();
    }).not.toThrow();
  });

  it("HeroLogo3D renders 2D fallback when reduced motion is enabled", () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      const { container } = render(
        <MotionEngineProvider>
          <HeroLogo3D />
        </MotionEngineProvider>
      );
      expect(screen.getByRole("img", { name: "AgentCloud" })).toBeInTheDocument();
      expect(container.firstElementChild).toHaveAttribute("data-mode", "2d");
      expect(screen.queryByTestId("mock-logo-scene")).not.toBeInTheDocument();
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });

  it("HeroLogo3D omits 2D SVG flash when WebGL is available and forwards variant in-flow", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      getExtension: () => null,
    } as unknown as RenderingContext);

    const { container } = render(<HeroLogo3D variant="specs" />);
    await waitFor(() =>
      expect(screen.getByTestId("mock-logo-scene")).toBeInTheDocument()
    );
    expect(screen.queryByRole("img", { name: "AgentCloud" })).not.toBeInTheDocument();
    expect(container).toContainElement(screen.getByTestId("mock-logo-scene"));
    expect(mockSceneProps).toHaveBeenCalledWith(
      expect.objectContaining({ active: true, variant: "specs" })
    );
  });
});
