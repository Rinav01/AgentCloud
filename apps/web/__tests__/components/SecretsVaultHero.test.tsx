import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/deployment/DeploymentStageCanvas", () => ({
  default: ({ missingSecretsCount }: { missingSecretsCount: number }) => (
    <div data-testid="stage-canvas-secrets-vault">{missingSecretsCount} needed</div>
  ),
}));

import SecretsVaultHero from "@/components/settings/SecretsVaultHero";

describe("SecretsVaultHero (D5)", () => {
  it("shows the vault picture while secrets are missing, with the count", () => {
    render(<SecretsVaultHero state="AWAITING_SECRETS" missingSecretsCount={2} />);
    expect(screen.getByTestId("stage-canvas-secrets-vault")).toHaveTextContent("2 needed");
  });

  it("is one line of text once nothing is missing, with no navigation button", () => {
    render(<SecretsVaultHero state="RUNNING" missingSecretsCount={0} />);
    expect(screen.queryByTestId("stage-canvas-secrets-vault")).not.toBeInTheDocument();
    expect(screen.getByTestId("secrets-vault-hero")).toHaveTextContent(/stored encrypted/i);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
