import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Project } from "@/lib/api/types";
import { FleetHealthGauge, FleetHealthPreview, bucketProjects } from "@/components/projects/FleetHealthGauge";

const project = (id: string, status: Project["status"], state?: string): Project =>
  ({ id, name: id, description: "", status, updated: "", repo: "", state } as unknown as Project);

const FLEET: Project[] = [
  project("a", "Deployed", "LIVE"),
  project("b", "Deployed", "RUNNING"),
  project("c", "Processing", "BUILDING"),
  project("d", "Processing", "AWAITING_SECRETS"),
  project("e", "Failed", "FAILED"),
  project("f", "Stopped", "STOPPED"),
  project("g", "Deployed", "LIVE"),
  project("h", "Pending"),
];

describe("bucketProjects", () => {
  it("puts every project in exactly one bucket, with attention winning over active", () => {
    const counts = bucketProjects(FLEET);
    expect(counts).toEqual({ live: 3, active: 2, attention: 2, stopped: 1 });
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(FLEET.length);
  });
});

describe("FleetHealthGauge", () => {
  it("shows the live percentage and an accessible summary", () => {
    render(<FleetHealthGauge projects={FLEET} />);
    const img = screen.getByRole("img");
    expect(img).toHaveAttribute(
      "aria-label",
      "38% live: 3 live, 2 active, 2 needs attention, 1 stopped"
    );
    expect(screen.getByText("8 projects")).toBeInTheDocument();
  });

  it("draws a segment only for non-empty buckets", () => {
    render(<FleetHealthGauge projects={[project("a", "Deployed"), project("b", "Failed")]} />);
    expect(screen.getByTestId("fleet-segment-live")).toBeInTheDocument();
    expect(screen.getByTestId("fleet-segment-attention")).toBeInTheDocument();
    expect(screen.queryByTestId("fleet-segment-active")).toBeNull();
    expect(screen.queryByTestId("fleet-segment-stopped")).toBeNull();
  });

  it("filters the list from the legend and clears the filter on a second click", () => {
    const onFilter = vi.fn();
    const { rerender } = render(<FleetHealthGauge projects={FLEET} activeFilter="All" onFilter={onFilter} />);
    fireEvent.click(screen.getByRole("button", { name: /^Needs attention: 2 \(25%\)/ }));
    expect(onFilter).toHaveBeenLastCalledWith("NeedsAttention");

    rerender(<FleetHealthGauge projects={FLEET} activeFilter="NeedsAttention" onFilter={onFilter} />);
    const pressed = screen.getByRole("button", { name: /^Needs attention: 2/ });
    expect(pressed).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(pressed);
    expect(onFilter).toHaveBeenLastCalledWith("All");
  });

  it("renders an empty gauge with plain legend rows when there are no projects", () => {
    const { container } = render(<FleetHealthGauge projects={[]} onFilter={vi.fn()} />);
    expect(screen.getByRole("img")).toHaveAttribute("aria-label", "No projects yet");
    expect(screen.getByText("0 projects")).toBeInTheDocument();
    expect(container.querySelectorAll("svg line")).toHaveLength(21);
    expect(screen.queryByTestId("fleet-segment-live")).toBeNull();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});

describe("FleetHealthPreview", () => {
  it("is a bare illustration: labelled gauge and legend, no card or buttons", () => {
    render(<FleetHealthPreview />);
    expect(screen.getByRole("img")).toHaveAttribute("aria-label", "Fleet health: no projects yet");
    expect(screen.getByText("0%")).toBeInTheDocument();
    for (const label of ["Live", "Active", "Needs attention", "Stopped"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.queryByTestId("fleet-health")).toBeNull();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});
