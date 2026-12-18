import React from "react";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SIDEBAR_STORAGE_KEY,
  useWorkspaceStore,
} from "@/lib/stores/workspaceStore";
import {
  MAX_LOG_BUFFER,
  useDeploymentStreamStore,
} from "@/lib/stores/deploymentStreamStore";
import { useServiceSimStore } from "@/lib/stores/serviceSimStore";
import { deploymentKeys } from "@/lib/hooks/useDeploymentQueries";
import { useDeploymentStream } from "@/lib/hooks/useDeploymentStream";
import type { DeploymentRecord } from "@/lib/api/types";

class MockEventSource {
  static instances: MockEventSource[] = [];
  url: string;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
    setTimeout(() => {
      if (this.onopen) this.onopen();
    }, 5);
  }

  close() {
    this.closed = true;
  }

  emitMessage(data: Record<string, unknown>) {
    if (this.onmessage) {
      this.onmessage({ data: JSON.stringify(data) });
    }
  }
}

describe("Zustand Stores & TanStack Query Integration", () => {
  const originalEventSource = global.EventSource;

  beforeEach(() => {
    localStorage.clear();
    useWorkspaceStore.getState().resetEphemeral();
    useDeploymentStreamStore.getState().resetAll();
    useServiceSimStore.getState().reset();
    MockEventSource.instances = [];
    global.EventSource = MockEventSource as unknown as typeof EventSource;
  });

  afterEach(() => {
    global.EventSource = originalEventSource;
    vi.restoreAllMocks();
  });

  it("useWorkspaceStore toggles sidebar, persists legacy key, and hydrates server preferences", () => {
    const store = useWorkspaceStore.getState();
    expect(store.sidebarCollapsed).toBe(false);

    act(() => {
      store.toggleSidebar();
    });
    expect(useWorkspaceStore.getState().sidebarCollapsed).toBe(true);
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("1");

    // Reconcile when localStorage is cleared externally
    localStorage.clear();
    act(() => {
      useWorkspaceStore.getState().syncSidebarFromStorage();
    });
    expect(useWorkspaceStore.getState().sidebarCollapsed).toBe(false);

    act(() => {
      useWorkspaceStore.getState().hydrateFromServerPreferences({
        onboarding_dismissed: false,
        projects_filter: "Deployed",
        projects_sort: "name",
      });
    });
    const updated = useWorkspaceStore.getState();
    expect(updated.onboardingDismissed).toBe(false);
    expect(updated.projectsFilter).toBe("Deployed");
    expect(updated.projectsSort).toBe("name");
    expect(updated.preferencesHydrated).toBe(true);
  });

  it("useDeploymentStreamStore deduplicates logs and caps ring buffer at MAX_LOG_BUFFER", () => {
    const store = useDeploymentStreamStore.getState();
    store.initDeployment("dep-cap", "QUEUED", false);

    store.appendLog("dep-cap", "duplicate-line", "INFO", "12:00:00");
    store.appendLog("dep-cap", "duplicate-line", "INFO", "12:00:00");
    expect(useDeploymentStreamStore.getState().streams["dep-cap"].logs).toHaveLength(1);

    for (let i = 0; i < MAX_LOG_BUFFER + 15; i++) {
      store.appendLog("dep-cap", `line-${i}`, "INFO", `12:00:${i}`);
    }

    const entry = useDeploymentStreamStore.getState().streams["dep-cap"];
    expect(entry.logs).toHaveLength(MAX_LOG_BUFFER);
    expect(entry.rawLogs).toHaveLength(MAX_LOG_BUFFER);
    expect(entry.logs[0].message).toBe("line-15");
  });

  it("bridges SSE events from Zustand stream into TanStack Query cache via setQueryData", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const initialRecord: DeploymentRecord = {
      id: "dep-sync",
      repository: { full_name: "acme/demo-app", name: "demo-app" },
      version: 1,
      slug: "demo-app",
      state: "QUEUED",
      url: null,
      approved_artifact_hash: null,
      created_at: "2026-12-18T00:00:00Z",
      updated_at: "2026-12-18T00:00:00Z",
    };

    queryClient.setQueryData(deploymentKeys.detail("dep-sync"), initialRecord);

    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        children
      );

    const { result } = renderHook(
      () => useDeploymentStream("dep-sync", "QUEUED"),
      { wrapper }
    );

    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });

    const es = MockEventSource.instances[0];
    expect(es).toBeDefined();

    act(() => {
      es.emitMessage({
        event: "STATE_CHANGED",
        data: { state: "BUILDING" },
      });
    });

    expect(result.current.state).toBe("BUILDING");
    expect(
      queryClient.getQueryData<DeploymentRecord>(deploymentKeys.detail("dep-sync"))
        ?.state
    ).toBe("BUILDING");

    act(() => {
      es.emitMessage({
        event: "COMPLETED",
        data: { state: "LIVE", artifact_hash: "sha256-xyz" },
      });
    });

    expect(result.current.state).toBe("LIVE");
    expect(result.current.artifactHash).toBe("sha256-xyz");
    const cachedAfter = queryClient.getQueryData<DeploymentRecord>(
      deploymentKeys.detail("dep-sync")
    );
    expect(cachedAfter?.state).toBe("LIVE");
    expect(cachedAfter?.approved_artifact_hash).toBe("sha256-xyz");
  });

  it("useServiceSimStore drives guided tour progression and tab selection", () => {
    expect(useServiceSimStore.getState().guidedStep).toBe(-1);

    act(() => {
      useServiceSimStore.getState().startGuidedTour();
    });
    expect(useServiceSimStore.getState().guidedStep).toBe(0);
    expect(useServiceSimStore.getState().activeTab).toBe("github");

    act(() => {
      useServiceSimStore.getState().nextGuidedStep();
    });
    expect(useServiceSimStore.getState().guidedStep).toBe(1);
    expect(useServiceSimStore.getState().activeTab).toBe("scanner");

    act(() => {
      useServiceSimStore.getState().stopGuidedTour();
    });
    expect(useServiceSimStore.getState().guidedStep).toBe(-1);
  });
});
