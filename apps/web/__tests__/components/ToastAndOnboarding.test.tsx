import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider, useToast } from "@/components/ui/ToastProvider";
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

describe("ToastProvider and ConfirmDialog", () => {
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
