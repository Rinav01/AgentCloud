import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import AgentCloudLogo from "../../components/ui/AgentCloudLogo";
import Navbar from "../../components/layout/Navbar";
import PublicNavbar from "../../components/layout/PublicNavbar";

vi.mock("next/navigation", () => ({
  usePathname: () => "/projects",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

describe("AgentCloudLogo & Navbar Brand Replacement", () => {
  it("renders unique gradient IDs across multiple logo instances on the same page", () => {
    const { container } = render(
      <div>
        <AgentCloudLogo size={24} animation="hover" />
        <AgentCloudLogo size={32} animation="ambient" />
      </div>
    );

    const svgs = container.querySelectorAll("svg[aria-label='AgentCloud']");
    expect(svgs).toHaveLength(2);
    expect(svgs[0]).toHaveClass("ac-logo-hover");
    expect(svgs[1]).toHaveClass("ac-logo-ambient");

    const gradientIds = Array.from(container.querySelectorAll("linearGradient")).map((el) =>
      el.getAttribute("id")
    );
    expect(gradientIds).toHaveLength(6);
    expect(new Set(gradientIds).size).toBe(6);
  });

  it("supports loading and none animation variants", () => {
    const { container, rerender } = render(<AgentCloudLogo size={40} animation="loading" />);
    expect(container.querySelector("svg")).toHaveClass("ac-logo-loading");

    rerender(<AgentCloudLogo size={40} animation="none" />);
    const svg = container.querySelector("svg");
    expect(svg).not.toHaveClass("ac-logo-hover");
    expect(svg).not.toHaveClass("ac-logo-ambient");
    expect(svg).not.toHaveClass("ac-logo-loading");
  });

  it("supports backdrop variant with light-tone solid static 2+1 palette stops", () => {
    const { container } = render(
      <AgentCloudLogo size={560} variant="backdrop" animation="backdrop" />
    );

    const svg = container.querySelector("svg[aria-label='AgentCloud']");
    expect(svg).toBeInTheDocument();
    expect(svg).toHaveClass("ac-logo-backdrop");
    expect(svg).toHaveAttribute("width", "560");
    expect(svg).toHaveAttribute("height", "560");

    const stopColors = Array.from(container.querySelectorAll("stop")).map((el) =>
      el.getAttribute("stop-color")
    );
    expect(stopColors).toContain("#818cf8");
    expect(stopColors).toContain("#93c5fd");
    expect(stopColors).toContain("#6ee7b7");
  });

  it("renders the SVG brand mark in Navbar instead of the AC placeholder box", () => {
    render(<Navbar />);
    expect(screen.getByRole("img", { name: "AgentCloud" })).toBeInTheDocument();
    expect(screen.queryByText("AC")).not.toBeInTheDocument();
  });

  it("renders the SVG brand mark in PublicNavbar instead of the AC placeholder box", () => {
    render(<PublicNavbar />);
    expect(screen.getByRole("img", { name: "AgentCloud" })).toBeInTheDocument();
    expect(screen.queryByText("AC")).not.toBeInTheDocument();
  });
});

