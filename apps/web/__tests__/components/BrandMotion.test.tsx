import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import HeroLogo3D from "@/components/landing/hero3d/HeroLogo3D";
import { SpecIcon } from "@/components/landing/SpecIcons";
import { AuthShell } from "@/components/auth/AuthShell";

const sceneRenders = vi.fn();

// Stand-in for the WebGL scene: records that it was loaded instead of pulling in three.js.
vi.mock("@/components/landing/hero3d/LogoScene", () => ({
  default: (props: { active: boolean }) => {
    sceneRenders(props);
    return <div data-testid="logo-scene" />;
  },
}));

describe("Brand motion", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    sceneRenders.mockClear();
  });

  it("HeroLogo3D keeps the 2D logo and never loads the 3D scene without WebGL", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const { container } = render(<HeroLogo3D />);
    expect(screen.getByRole("img", { name: "AgentCloud" })).toBeInTheDocument();
    // Give effects and the dynamic import a chance to run.
    await new Promise((r) => setTimeout(r, 20));
    expect(sceneRenders).not.toHaveBeenCalled();
    expect(container.querySelector("canvas")).toBeNull();
    expect(container.firstElementChild).toHaveAttribute("data-mode", "2d");
  });

  it("HeroLogo3D loads the 3D scene when WebGL is available", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      getExtension: () => null,
    } as unknown as RenderingContext);
    render(<HeroLogo3D />);
    await waitFor(() => expect(screen.getByTestId("logo-scene")).toBeInTheDocument());
    expect(sceneRenders).toHaveBeenCalledWith(expect.objectContaining({ active: true }));
  });

  it("SpecIcon renders a decorative icon tile", () => {
    const { container } = render(<SpecIcon name="timeout" index={2} />);
    const tile = container.firstElementChild as HTMLElement;
    expect(tile).toHaveAttribute("aria-hidden", "true");
    expect(tile.querySelector("svg")).not.toBeNull();
  });

  it("AuthShell keeps the form accessible and hides the brand panel from assistive tech", () => {
    render(
      <AuthShell title="Sign in">
        <form aria-label="Sign in form">
          <input aria-label="Email" />
        </form>
      </AuthShell>
    );
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Sign in form" })).toBeInTheDocument();
    const panel = screen.getByTestId("auth-brand-panel");
    expect(panel).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("main")).not.toContainElement(panel);
  });
});
