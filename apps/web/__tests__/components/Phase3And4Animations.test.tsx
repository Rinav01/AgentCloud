import React from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import LandingHero from "@/components/landing/LandingHero";
import BentoIntelligence from "@/components/landing/BentoIntelligence";
import PipelineShowcase from "@/components/landing/PipelineShowcase";
import PipelineStageStepper from "@/components/deployment/PipelineStageStepper";
import { ProjectInspector } from "@/components/projects/ProjectInspector";
import { MotionEngineProvider } from "@/lib/motion-engine";
import type { Project } from "@/lib/api/types";

describe("Phase 3 & Phase 4 Complex Animations", () => {
  it("LandingHero switches framework presets via ClipPathTabs and triggers Simulate Auto-Fix", async () => {
    render(
      <MotionEngineProvider>
        <LandingHero />
      </MotionEngineProvider>
    );

    expect(screen.getByText("main.py")).toBeInTheDocument();

    const nextjsTab = screen.getByRole("tab", { name: "Next.js 15" });
    fireEvent.click(nextjsTab);
    expect(nextjsTab).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText("app/api/route.ts")).toBeInTheDocument();

    const simBtn = screen.getByRole("button", { name: /Simulate Auto-Fix/i });
    fireEvent.click(simBtn);
    expect(screen.getByText("Synthesizing...")).toBeInTheDocument();
  });

  it("BentoIntelligence toggles Broken Build / AI Healed via ClipPathTabs and switches OCC nodes", async () => {
    render(
      <MotionEngineProvider>
        <BentoIntelligence />
      </MotionEngineProvider>
    );

    expect(screen.getByText("MATCHED ✓")).toBeInTheDocument();
    const brokenTab = screen.getByRole("tab", { name: "Broken Build" });
    fireEvent.click(brokenTab);
    expect(brokenTab).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText("MISMATCH ×")).toBeInTheDocument();

    const scanningBtn = screen.getByRole("button", { name: /SCANNING/i });
    fireEvent.click(scanningBtn);
    expect(scanningBtn).toBeInTheDocument();
  });

  it("PipelineShowcase switches stages 01 -> 04", async () => {
    render(
      <MotionEngineProvider>
        <PipelineShowcase />
      </MotionEngineProvider>
    );

    expect(screen.getByText("STAGE 01")).toBeInTheDocument();
    const stage4Btn = screen.getByRole("button", { name: /SHA-256 Gate & Ingress/i });
    fireEvent.click(stage4Btn);
    expect(await screen.findByText("STAGE 04")).toBeInTheDocument();
  });

  it("ProjectInspector renders SpringCounter % complete and updates cleanly across project swaps", () => {
    const projA: Project = {
      id: "p-a",
      name: "alpha-api",
      description: "Alpha service",
      status: "Deployed",
      updated: "18/12/2026",
      repo: "github.com/acme/alpha-api",
      deployment_id: "dep-a",
      state: "LIVE",
    };
    const projB: Project = {
      id: "p-b",
      name: "beta-worker",
      description: "Beta worker",
      status: "Processing",
      updated: "18/12/2026",
      repo: "github.com/acme/beta-worker",
      deployment_id: "dep-b",
      state: "BUILDING",
    };

    const noop = vi.fn();
    const { rerender } = render(
      <MotionEngineProvider>
        <ProjectInspector
          project={projA}
          onStart={noop}
          onRedeploy={noop}
          onRequestDelete={noop}
          isStarting={false}
          isRedeploying={false}
          isDeleting={false}
        />
      </MotionEngineProvider>
    );

    expect(screen.getByText("100% complete")).toBeInTheDocument();

    rerender(
      <MotionEngineProvider>
        <ProjectInspector
          project={projB}
          onStart={noop}
          onRedeploy={noop}
          onRequestDelete={noop}
          isStarting={false}
          isRedeploying={false}
          isDeleting={false}
        />
      </MotionEngineProvider>
    );

    expect(screen.getByText("beta-worker")).toBeInTheDocument();
    expect(screen.getByText(/% complete/)).toBeInTheDocument();
  });

  it("PipelineStageStepper renders LIVE milestone celebration check when state is LIVE", () => {
    render(
      <MotionEngineProvider>
        <PipelineStageStepper currentState="LIVE" projectId="dep-1" />
      </MotionEngineProvider>
    );

    expect(screen.getByTestId("live-milestone-check")).toBeInTheDocument();
  });

  it("hydrates LandingHero, BentoIntelligence, and PipelineShowcase with zero mismatch when prefers-reduced-motion is enabled", async () => {
    const originalMatchMedia = window.matchMedia;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    // Server render has no window.matchMedia match
    const tree = (
      <MotionEngineProvider>
        <div>
          <LandingHero />
          <PipelineShowcase />
          <BentoIntelligence />
        </div>
      </MotionEngineProvider>
    );

    // Simulate SSR (matchMedia false) -> Client hydration (matchMedia true)
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const ssrHtml = renderToString(tree);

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

    const container = document.createElement("div");
    container.innerHTML = ssrHtml;
    document.body.appendChild(container);

    let root: ReturnType<typeof hydrateRoot> | null = null;
    try {
      await act(async () => {
        root = hydrateRoot(container, tree);
      });
      const hydrationErrors = errorSpy.mock.calls
        .map((args) => args.map(String).join(" "))
        .filter((msg) => msg.toLowerCase().includes("hydration"));
      expect(hydrationErrors).toHaveLength(0);
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
      window.matchMedia = originalMatchMedia;
      errorSpy.mockRestore();
    }
  });
});
