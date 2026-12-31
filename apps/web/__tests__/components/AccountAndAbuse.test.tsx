import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import AccountDataSection from "../../components/account/AccountDataSection";
import ReportAbuseForm from "../../components/account/ReportAbuseForm";
import { accountApi, type DeletionPreview } from "../../lib/api/accountApi";
import { downloadFile } from "../../lib/downloadFile";

vi.mock("../../lib/downloadFile", () => ({ downloadFile: vi.fn() }));

const PREVIEW: DeletionPreview = {
  apps: [{ id: "a1", name: "shop", state: "RUNNING", url: null, has_database: true }],
  shared_apps: [{ id: "a2", name: "team-app", state: "RUNNING", url: null, has_database: false }],
  blocked_reason: null,
  confirm_with: "password",
};

const onDeleted = vi.fn();
beforeEach(() => {
  vi.restoreAllMocks();
  onDeleted.mockReset();
});

async function openDialog(preview: Partial<DeletionPreview> = {}) {
  vi.spyOn(accountApi, "deletionPreview").mockResolvedValue({ ...PREVIEW, ...preview });
  render(<AccountDataSection username="asha" onDeleted={onDeleted} />);
  fireEvent.click(screen.getByRole("button", { name: "Delete my account" }));
  const dialog = await screen.findByRole("dialog");
  await screen.findByText("shop");
  const submit = Array.from(dialog.querySelectorAll("button")).find((b) => b.type === "submit")!;
  return { submit };
}

describe("deleting an account", () => {
  it("lists what goes and what stays, then sends exactly the listed apps", async () => {
    const remove = vi.spyOn(accountApi, "deleteAccount").mockResolvedValue({ deleted: true, apps_removed: 1 });
    const { submit } = await openDialog();
    expect(screen.getByText("shop")).toHaveTextContent("and its database");
    expect(screen.getByText("team-app")).toBeInTheDocument();
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Your password"), { target: { value: "pw" } });
    fireEvent.click(submit);

    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
    expect(remove).toHaveBeenCalledWith({ password: "pw", app_ids: ["a1"] });
  });

  it("asks people without a password for their username", async () => {
    const remove = vi.spyOn(accountApi, "deleteAccount").mockResolvedValue({ deleted: true, apps_removed: 1 });
    const { submit } = await openDialog({ confirm_with: "username" });
    fireEvent.change(screen.getByLabelText(/Type your username/), { target: { value: "asha" } });
    fireEvent.click(submit);
    await waitFor(() => expect(remove).toHaveBeenCalledWith({ username: "asha", app_ids: ["a1"] }));
  });

  it("says why it isn't possible and offers no confirmation", async () => {
    const { submit } = await openDialog({ blocked_reason: "A build is still running (shop)." });
    expect(screen.getByRole("alert")).toHaveTextContent("still running");
    expect(screen.queryByLabelText("Your password")).toBeNull();
    expect(submit).toBeDisabled();
  });

  it("keeps the person signed in and checks the list again when it fails", async () => {
    vi.spyOn(accountApi, "deleteAccount").mockRejectedValue(new Error("Could not remove shop, so your account was kept."));
    const { submit } = await openDialog();
    fireEvent.change(screen.getByLabelText("Your password"), { target: { value: "pw" } });
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent("your account was kept");
    expect(onDeleted).not.toHaveBeenCalled();
    await waitFor(() => expect(accountApi.deletionPreview).toHaveBeenCalledTimes(2));
  });
});

it("downloads the data as a file", async () => {
  vi.spyOn(accountApi, "exportData").mockResolvedValue({ profile: { username: "asha" } });
  render(<AccountDataSection username="asha" onDeleted={onDeleted} />);
  fireEvent.click(screen.getByRole("button", { name: "Download my data" }));
  await waitFor(() =>
    expect(downloadFile).toHaveBeenCalledWith("agentcloud-data.json", expect.stringContaining("asha"), "application/json")
  );
});

describe("reporting an app", () => {
  const fill = () => {
    fireEvent.change(screen.getByLabelText("Address of the app"), { target: { value: "https://bad.example.com" } });
    fireEvent.change(screen.getByLabelText("What is wrong with it?"), { target: { value: "phishing" } });
    fireEvent.change(screen.getByLabelText("What did you see?"), { target: { value: "A fake bank page." } });
    fireEvent.submit(screen.getByRole("button", { name: "Send report" }).closest("form")!);
  };

  it("sends the report with the request number from the error page", async () => {
    const send = vi.spyOn(accountApi, "reportAbuse").mockResolvedValue({ received: true });
    render(<ReportAbuseForm requestId="req-9" />);
    fill();
    expect(await screen.findByRole("status")).toHaveTextContent("have your report");
    expect(send).toHaveBeenCalledWith({
      app: "https://bad.example.com", reason: "phishing", details: "A fake bank page.", request_id: "req-9",
    });
  });

  it("keeps the text when sending fails", async () => {
    vi.spyOn(accountApi, "reportAbuse").mockRejectedValue(new Error("Rate limit exceeded; try again later"));
    render(<ReportAbuseForm requestId="" />);
    fill();
    expect(await screen.findByRole("alert")).toHaveTextContent("Rate limit");
    expect(screen.getByLabelText("What did you see?")).toHaveValue("A fake bank page.");
  });
});
