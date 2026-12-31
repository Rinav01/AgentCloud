import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReadonlyURLSearchParams } from "next/navigation";
import { useGithubConnection } from "../../lib/projects/useGithubConnection";
import { servicesApi } from "../../lib/api/servicesApi";
import { projectsApi } from "../../lib/api/projectsApi";

vi.mock("../../lib/api/servicesApi", () => ({
  servicesApi: {
    getGithubWhoami: vi.fn(),
    listGithubRepositories: vi.fn(),
    disconnectGithub: vi.fn(),
    exchangeLoginCode: vi.fn(),
    getGithubInstallUrl: vi.fn(),
  },
}));
vi.mock("../../lib/api/projectsApi", () => ({ projectsApi: { listRepositories: vi.fn() } }));

const noParams = new URLSearchParams() as unknown as ReadonlyURLSearchParams;
const REPO = { id: 1, full_name: "org/api", private: false, default_branch: "main", description: "" };

beforeEach(() => {
  vi.mocked(servicesApi.getGithubWhoami).mockReset();
  vi.mocked(servicesApi.listGithubRepositories).mockReset();
  vi.mocked(servicesApi.disconnectGithub).mockReset();
  vi.mocked(projectsApi.listRepositories).mockReset();
});

describe("useGithubConnection", () => {
  it("clears both chosen repositories when GitHub is disconnected", async () => {
    vi.mocked(servicesApi.getGithubWhoami).mockResolvedValue({ installation_id: 7, github_login: "octo" } as never);
    vi.mocked(servicesApi.listGithubRepositories).mockResolvedValue([REPO] as never);
    vi.mocked(servicesApi.disconnectGithub).mockResolvedValue(undefined as never);
    const onClearSelection = vi.fn();
    const { result } = renderHook(() => useGithubConnection({ searchParams: noParams, onClearSelection }));
    await waitFor(() => expect(result.current.repositories).toHaveLength(1));
    expect(onClearSelection).not.toHaveBeenCalled();

    await act(() => result.current.handleDisconnect());

    expect(onClearSelection).toHaveBeenCalledWith({ frontend: true });
    expect(result.current.isConnectedGithub).toBe(false);
    expect(result.current.repositories).toEqual([]);
  });

  it("clears the backend choice when there are no repositories to choose from", async () => {
    vi.mocked(servicesApi.getGithubWhoami).mockResolvedValue({} as never);
    vi.mocked(projectsApi.listRepositories).mockResolvedValue([]);
    const onClearSelection = vi.fn();
    const { result } = renderHook(() => useGithubConnection({ searchParams: noParams, onClearSelection }));
    await waitFor(() => expect(result.current.loadingRepos).toBe(false));
    expect(onClearSelection).toHaveBeenCalledWith({ frontend: false });
  });

  it("leaves demo mode and forgets the demo choice", async () => {
    vi.mocked(servicesApi.getGithubWhoami).mockResolvedValue({} as never);
    vi.mocked(projectsApi.listRepositories).mockResolvedValue([]);
    const onClearSelection = vi.fn();
    const { result } = renderHook(() => useGithubConnection({ searchParams: noParams, onClearSelection }));
    await waitFor(() => expect(result.current.loadingRepos).toBe(false));
    act(() => result.current.handleUseDemoRepos());
    expect(result.current.isDemo).toBe(true);

    act(() => result.current.handleExitDemo());

    await waitFor(() => expect(result.current.loadingRepos).toBe(false));
    expect(result.current.isDemo).toBe(false);
    expect(result.current.isConnectedGithub).toBe(false);
    expect(result.current.repositories).toEqual([]);
    expect(onClearSelection).toHaveBeenCalledWith({ frontend: true });
    expect(servicesApi.disconnectGithub).not.toHaveBeenCalled();
  });
});
