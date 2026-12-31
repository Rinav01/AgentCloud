import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import RepoPickerCard from "../../components/projects/new/RepoPickerCard";

it("offers a way back from demo repositories instead of Disconnect", () => {
  const onExitDemo = vi.fn();
  render(
    <RepoPickerCard
      title="Select GitHub Repository"
      subtitle=""
      inputMode="SELECT"
      onInputModeChange={vi.fn()}
      isConnectedGithub
      githubLogin="demo-user"
      repositories={[]}
      loadingRepos={false}
      selectedRepo={null}
      onSelectRepo={vi.fn()}
      manualUrl=""
      onManualUrlChange={vi.fn()}
      search=""
      onSearchChange={vi.fn()}
      onConnectGithub={vi.fn()}
      onUseDemoRepos={vi.fn()}
      onDisconnect={vi.fn()}
      isDemo
      onExitDemo={onExitDemo}
    />
  );
  expect(screen.queryByRole("button", { name: /Disconnect/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Use my own repositories" }));
  expect(onExitDemo).toHaveBeenCalled();
});
