import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import FixExamples from "@/components/landing/FixExamples";
import CapabilityGrid from "@/components/landing/CapabilityGrid";
import { AnnouncementPill } from "@/components/marketing/AnnouncementPill";
import { CtaBand } from "@/components/marketing/CtaBand";

describe("Launch-page sections", () => {
  it("FixExamples switches examples by click and arrow keys", () => {
    render(<FixExamples />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(5);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent('uvicorn.run(app, host="0.0.0.0", port=8000)');

    fireEvent.click(screen.getByRole("tab", { name: /Django/ }));
    expect(screen.getByRole("tab", { name: /Django/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("DisallowedHost");

    fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: /Gin/ })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: /FastAPI/ })).toHaveAttribute("aria-selected", "true");
  });

  it("CapabilityGrid links every capability to a page", () => {
    render(<CapabilityGrid />);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(9);
    for (const link of links) expect(link.getAttribute("href")).toMatch(/^\//);
    expect(within(screen.getByRole("link", { name: /Agent memory/ })).getByText("New")).toBeInTheDocument();
  });

  it("AnnouncementPill and CtaBand render their links", () => {
    render(
      <>
        <AnnouncementPill href="/features/remediation">The repair agent now remembers past fixes</AnnouncementPill>
        <CtaBand />
      </>
    );
    expect(screen.getByRole("link", { name: /remembers past fixes/ })).toHaveAttribute("href", "/features/remediation");
    expect(screen.getByRole("link", { name: /Deploy a repository/ })).toHaveAttribute("href", "/projects/new");
  });
});
