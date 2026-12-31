import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import MemoryPanel from "../../components/remediation/MemoryPanel";

vi.mock("../../lib/api/client", () => ({
  apiRequest: vi.fn().mockRejectedValue(new Error("Failed to fetch")),
}));

describe("MemoryPanel", () => {
  it("says the memory service is unreachable instead of 'no memories yet'", async () => {
    render(<MemoryPanel projectId="dep-1" />);
    expect(await screen.findByTestId("memory-load-failed")).toHaveTextContent("Couldn't reach the memory service");
    expect(screen.queryByText(/No memories stored in this bank yet/)).not.toBeInTheDocument();
  });
});
