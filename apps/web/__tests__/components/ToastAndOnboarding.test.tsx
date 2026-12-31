import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider, useToast } from "@/components/ui/ToastProvider";
import GettingStartedCard from "@/components/onboarding/GettingStartedCard";
import ConfirmDialog from "@/components/ui/ConfirmDialog";

function ToastTrigger() {
  const { toast } = useToast();
  return (
    <button
      type="button"
      onClick={() =>
        toast({
          tone: "success",
          title: "Deployment queued",
          description: "Sandbox verification has started.",
        })
      }
    >
      Trigger Toast
    </button>
  );
}

describe("ToastProvider, GettingStartedCard, and ConfirmDialog", () => {
  it("renders accessible toast notifications when triggered", () => {
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>
    );

    fireEvent.click(screen.getByText("Trigger Toast"));
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByText("Deployment queued")).toBeInTheDocument();
    expect(screen.getByText("Sandbox verification has started.")).toBeInTheDocument();
  });

  it("computes real completion progress and dismisses GettingStartedCard", () => {
    const onDismiss = vi.fn();
    render(
      <GettingStartedCard
        githubConnected={true}
        projects={[
          {
            id: "p1",
            name: "my-app",
            description: "App",
            status: "Deployed",
            updated: "Just now",
            repo: "github.com/u/my-app",
            url: "https://my-app.example.com",
          },
        ]}
        onDismiss={onDismiss}
      />
    );

    expect(screen.getByText(/4 of 4 complete/i)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Dismiss getting started guide/i));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("enforces requireText confirmation before enabling ConfirmDialog submit", () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    render(
      <ConfirmDialog
        isOpen={true}
        title="Delete project?"
        description="Permanent deletion"
        confirmLabel="Confirm Delete"
        requireText="demo-app"
        onConfirm={onConfirm}
        onClose={onClose}
      />
    );

    const confirmBtn = screen.getByRole("button", { name: "Confirm Delete" });
    expect(confirmBtn).toBeDisabled();

    const input = screen.getByPlaceholderText("demo-app");
    fireEvent.change(input, { target: { value: "demo-app" } });
    expect(confirmBtn).not.toBeDisabled();

    fireEvent.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
