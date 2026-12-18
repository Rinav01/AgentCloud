import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import Button from "@/components/ui/Button";
import Card, { CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Input, Select } from "@/components/ui/Input";
import StatusBadge from "@/components/ui/StatusBadge";

describe("Core UI Primitives (Button, Card, Input, Select, StatusBadge)", () => {
  it("Button handles variants, click events, and loading state", () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <Button variant="primary" onClick={onClick}>
        Deploy App
      </Button>
    );

    const btn = screen.getByRole("button", { name: "Deploy App" });
    expect(btn).toHaveClass("bg-indigo-500");
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(
      <Button variant="danger" loading onClick={onClick}>
        Deleting
      </Button>
    );
    const loadingBtn = screen.getByRole("button", { name: "Deleting" });
    expect(loadingBtn).toBeDisabled();
    expect(loadingBtn).toHaveAttribute("aria-busy", "true");
    fireEvent.click(loadingBtn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("Card renders surface variants and header subcomponents", () => {
    render(
      <Card variant="elevated" data-testid="ui-card">
        <CardHeader>
          <CardTitle>Container Metrics</CardTitle>
          <CardDescription>Live CPU and RAM telemetry</CardDescription>
        </CardHeader>
      </Card>
    );

    expect(screen.getByTestId("ui-card")).toHaveClass("bg-[#181920]");
    expect(screen.getByText("Container Metrics")).toBeInTheDocument();
    expect(screen.getByText("Live CPU and RAM telemetry")).toBeInTheDocument();
  });

  it("Input and Select bind labels and render accessible error alerts", () => {
    render(
      <div>
        <Input label="Project Name" error="Name is required" placeholder="my-app" />
        <Select label="Sort Order" defaultValue="updated">
          <option value="updated">Updated</option>
          <option value="name">Name</option>
        </Select>
      </div>
    );

    const input = screen.getByLabelText("Project Name");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Name is required");

    const select = screen.getByLabelText("Sort Order");
    expect(select).toHaveValue("updated");
  });

  it("StatusBadge covers LIVE, AWAITING_SECRETS, FAILED_ROLLED_BACK, and FAILED with semantic colors", () => {
    const { rerender } = render(<StatusBadge state="LIVE" />);
    expect(screen.getByTestId("status-badge")).toHaveTextContent("LIVE");
    expect(screen.getByTestId("status-badge")).toHaveClass("text-emerald-300");

    rerender(<StatusBadge state="AWAITING_SECRETS" />);
    expect(screen.getByTestId("status-badge")).toHaveTextContent("AWAITING SECRETS");
    expect(screen.getByTestId("status-badge")).toHaveClass("text-amber-300");

    rerender(<StatusBadge state="FAILED_ROLLED_BACK" />);
    expect(screen.getByTestId("status-badge")).toHaveTextContent("ROLLED BACK");
    expect(screen.getByTestId("status-badge")).toHaveClass("text-amber-300");

    rerender(<StatusBadge state="FAILED" />);
    expect(screen.getByTestId("status-badge")).toHaveTextContent("FAILED");
    expect(screen.getByTestId("status-badge")).toHaveClass("text-rose-300");
  });
});
