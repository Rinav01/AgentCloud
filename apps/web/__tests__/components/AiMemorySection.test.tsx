import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import AiMemorySection from "../../components/account/AiMemorySection";
import { accountApi } from "../../lib/api/accountApi";

beforeEach(() => vi.restoreAllMocks());

it("is off by default, says where data goes, and can be turned on", async () => {
  vi.spyOn(accountApi, "aiMemoryEnabled").mockResolvedValue(false);
  const set = vi.spyOn(accountApi, "setAiMemory").mockResolvedValue({});
  render(<AiMemorySection />);
  const toggle = screen.getByRole("switch", { name: "AI memory" });
  await waitFor(() => expect(toggle).toBeEnabled());
  expect(toggle).not.toBeChecked();
  expect(screen.getByText(/sent to Hindsight/)).toBeInTheDocument();
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle).toBeChecked());
  expect(set).toHaveBeenCalledWith(true);
});

it("stays on when turning it off fails", async () => {
  vi.spyOn(accountApi, "aiMemoryEnabled").mockResolvedValue(true);
  vi.spyOn(accountApi, "setAiMemory").mockRejectedValue(new Error("No connection"));
  render(<AiMemorySection />);
  const toggle = screen.getByRole("switch");
  await waitFor(() => expect(toggle).toBeChecked());
  fireEvent.click(toggle);
  expect(await screen.findByRole("alert")).toHaveTextContent("No connection");
  expect(toggle).toBeChecked();
});

it("does not claim to be off when the setting can't be read", async () => {
  vi.spyOn(accountApi, "aiMemoryEnabled").mockRejectedValue(new Error("No connection"));
  render(<AiMemorySection />);
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(screen.getByRole("switch")).toBeDisabled();
});

it("deletes the memory after a confirmation", async () => {
  vi.spyOn(accountApi, "aiMemoryEnabled").mockResolvedValue(false);
  const remove = vi.spyOn(accountApi, "deleteAiMemory").mockResolvedValue(undefined);
  render(<AiMemorySection />);
  fireEvent.click(screen.getByRole("button", { name: "Delete saved memory" }));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole("button", { name: "Delete memory" }));
  expect(await screen.findByRole("status")).toHaveTextContent("was deleted");
});
