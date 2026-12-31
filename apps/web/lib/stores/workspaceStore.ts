"use client";

import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";

export const SIDEBAR_STORAGE_KEY = "agentcloud_sidebar_collapsed";
export const WORKSPACE_STORE_KEY = "agentcloud_workspace_store";

export type ProjectsSortOption = "updated" | "name" | "status";

export interface WorkspaceStoreState {
  // Persisted UI preferences
  sidebarCollapsed: boolean;
  projectsFilter: string;
  projectsSort: ProjectsSortOption;
  terminalWrap: boolean;
  terminalAutoScroll: boolean;

  // Ephemeral workspace UI state
  projectsSearchTerm: string;
  selectedProjectId: string | null;
  onboardingDismissed: boolean;
  preferencesHydrated: boolean;
  commandPaletteOpen: boolean;
  shortcutsOpen: boolean;

  // Actions
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
  syncSidebarFromStorage: () => void;
  setProjectsFilter: (filter: string) => void;
  setProjectsSort: (sort: ProjectsSortOption) => void;
  setProjectsSearchTerm: (term: string) => void;
  setSelectedProjectId: (id: string | null) => void;
  setOnboardingDismissed: (dismissed: boolean) => void;
  hydrateFromServerPreferences: (prefs: {
    onboarding_dismissed?: boolean;
    projects_filter?: string;
    projects_sort?: string;
  }) => void;
  setTerminalWrap: (wrap: boolean) => void;
  setTerminalAutoScroll: (autoScroll: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  toggleCommandPalette: () => void;
  setShortcutsOpen: (open: boolean) => void;
  resetEphemeral: () => void;
}

const noopStorage: StateStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};

function getSafeStorage(): StateStorage {
  if (typeof window === "undefined") return noopStorage;
  try {
    return window.localStorage;
  } catch {
    return noopStorage;
  }
}

function writeSidebarLegacyKey(collapsed: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? "1" : "0");
  } catch {
    // Ignore storage restrictions
  }
}

function readSidebarLegacyKey(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export const useWorkspaceStore = create<WorkspaceStoreState>()(
  persist(
    (set, get) => ({
      sidebarCollapsed: false,
      projectsFilter: "All",
      projectsSort: "updated",
      terminalWrap: true,
      terminalAutoScroll: true,

      projectsSearchTerm: "",
      selectedProjectId: null,
      onboardingDismissed: true,
      preferencesHydrated: false,
      commandPaletteOpen: false,
      shortcutsOpen: false,

      setSidebarCollapsed: (collapsed) => {
        writeSidebarLegacyKey(collapsed);
        set({ sidebarCollapsed: collapsed });
      },

      toggleSidebar: () => {
        const next = !get().sidebarCollapsed;
        writeSidebarLegacyKey(next);
        set({ sidebarCollapsed: next });
      },

      syncSidebarFromStorage: () => {
        const collapsed = readSidebarLegacyKey();
        if (get().sidebarCollapsed !== collapsed) {
          set({ sidebarCollapsed: collapsed });
        }
      },

      setProjectsFilter: (projectsFilter) => set({ projectsFilter }),

      setProjectsSort: (projectsSort) => set({ projectsSort }),

      setProjectsSearchTerm: (projectsSearchTerm) => set({ projectsSearchTerm }),

      setSelectedProjectId: (selectedProjectId) => set({ selectedProjectId }),

      setOnboardingDismissed: (onboardingDismissed) => set({ onboardingDismissed }),

      hydrateFromServerPreferences: (prefs) => {
        set((state) => ({
          onboardingDismissed:
            typeof prefs.onboarding_dismissed === "boolean"
              ? prefs.onboarding_dismissed
              : state.onboardingDismissed,
          projectsFilter: prefs.projects_filter || state.projectsFilter,
          projectsSort:
            prefs.projects_sort === "name" ||
            prefs.projects_sort === "status" ||
            prefs.projects_sort === "updated"
              ? prefs.projects_sort
              : state.projectsSort,
          preferencesHydrated: true,
        }));
      },

      setTerminalWrap: (terminalWrap) => set({ terminalWrap }),

      setTerminalAutoScroll: (terminalAutoScroll) => set({ terminalAutoScroll }),

      setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),

      toggleCommandPalette: () =>
        set((state) => ({ commandPaletteOpen: !state.commandPaletteOpen })),

      setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),

      resetEphemeral: () =>
        set({
          sidebarCollapsed: false,
          projectsFilter: "All",
          projectsSort: "updated",
          projectsSearchTerm: "",
          selectedProjectId: null,
          onboardingDismissed: true,
          preferencesHydrated: false,
          commandPaletteOpen: false,
          shortcutsOpen: false,
        }),
    }),
    {
      name: WORKSPACE_STORE_KEY,
      storage: createJSONStorage(getSafeStorage),
      skipHydration: true,
      partialize: (state) => ({
        sidebarCollapsed: state.sidebarCollapsed,
        projectsFilter: state.projectsFilter,
        projectsSort: state.projectsSort,
        terminalWrap: state.terminalWrap,
        terminalAutoScroll: state.terminalAutoScroll,
      }),
    }
  )
);
