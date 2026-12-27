import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import SecretsSection from "../../components/settings/SecretsSection";
import { buildSecretRows } from "../../lib/settings/secretRows";

const base = { feedback: null, onRetry: vi.fn(), onSaveSecrets: vi.fn(), onDeleteSecret: vi.fn() };
const EMPTY = "No environment variables configured yet.";

describe("Secrets that can't be shown", () => {
  it("doesn't claim there are no variables when loading failed", () => {
    render(<SecretsSection {...base} loadError="Server error" rows={[]} />);
    expect(screen.getByTestId("secrets-load-error")).toBeInTheDocument();
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
  });

  it("still says so when there really are none", () => {
    render(<SecretsSection {...base} loadError={null} rows={[]} />);
    expect(screen.getByText(EMPTY)).toBeInTheDocument();
  });

  it("lists an unreadable secret and asks for it again", () => {
    const rows = buildSecretRows({
      keys: ["API_KEY", "MODEL"],
      items: [
        { key: "API_KEY", masked_value: "Can't be read", unreadable: true },
        { key: "MODEL", masked_value: "••••-pro" },
      ],
    });
    render(<SecretsSection {...base} loadError={null} rows={rows} />);
    expect(screen.getByTestId("secrets-unreadable")).toHaveTextContent("1 saved secret can't be read");
    expect(screen.getByText("Can't be read. Enter it again.")).toBeInTheDocument();
    expect(screen.getByText("••••-pro")).toBeInTheDocument();
  });
});

describe("Login autofill", () => {
  it("asks browsers and password managers to leave the secrets fields alone", () => {
    const rows = buildSecretRows({ keys: ["MODEL"], items: [{ key: "MODEL", masked_value: "••••-pro" }] });
    render(<SecretsSection {...base} loadError={null} rows={rows} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit MODEL" }));

    expect(screen.getByLabelText("Key")).toHaveAttribute("autocomplete", "off");
    for (const field of [screen.getByLabelText("Value"), screen.getByLabelText("New value")]) {
      expect(field).toHaveAttribute("autocomplete", "new-password");
      expect(field).toHaveAttribute("data-1p-ignore");
    }
  });
});
