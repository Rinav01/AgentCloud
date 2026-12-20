"use client";

import { create } from "zustand";
import {
  DEMO_REPOS,
  GUIDED_TOUR_STEPS,
  emitServicePacket,
  type DemoRepoItem,
  type PacketEmitEvent,
  type ServiceTabId,
} from "@/lib/services/serviceSimData";

export interface ServiceSimStoreState {
  mode: "demo" | "live";
  activeTab: ServiceTabId;
  githubConnected: boolean;
  selectedRepo: DemoRepoItem;
  remediated: boolean;
  guidedStep: number; // -1 = inactive, 0..4 = active guided step
  lastPacket: PacketEmitEvent | null;

  setMode: (mode: "demo" | "live") => void;
  setActiveTab: (tab: ServiceTabId) => void;
  setGithubConnected: (connected: boolean) => void;
  setSelectedRepo: (repo: DemoRepoItem) => void;
  setRemediated: (remediated: boolean) => void;
  applyGuidedStep: (stepIdx: number) => void;
  startGuidedTour: () => void;
  stopGuidedTour: () => void;
  nextGuidedStep: () => void;
  reset: () => void;
}

export const useServiceSimStore = create<ServiceSimStoreState>((set, get) => ({
  mode: "demo",
  activeTab: "overview",
  githubConnected: true,
  selectedRepo: DEMO_REPOS[0],
  remediated: false,
  guidedStep: -1,
  lastPacket: null,

  setMode: (mode) => set({ mode }),
  setActiveTab: (activeTab) => set({ activeTab }),
  setGithubConnected: (githubConnected) => set({ githubConnected }),
  setSelectedRepo: (selectedRepo) => set({ selectedRepo }),
  setRemediated: (remediated) => set({ remediated }),

  applyGuidedStep: (stepIdx) => {
    const step = GUIDED_TOUR_STEPS[stepIdx];
    if (!step) {
      set({ guidedStep: -1 });
      return;
    }

    const packet: PacketEmitEvent = {
      route: step.packetRoute,
      phase: step.packetPhase,
      label: step.packetLabel,
    };

    set({
      guidedStep: stepIdx,
      activeTab: step.tab,
      githubConnected: stepIdx >= 0 ? true : get().githubConnected,
      remediated: stepIdx === 1 ? false : stepIdx >= 2 ? true : get().remediated,
      lastPacket: packet,
    });

    emitServicePacket(step.packetRoute, step.packetPhase, step.packetLabel);
  },

  startGuidedTour: () => {
    set({ mode: "demo" });
    get().applyGuidedStep(0);
  },

  stopGuidedTour: () => set({ guidedStep: -1 }),

  nextGuidedStep: () => {
    const { guidedStep, applyGuidedStep } = get();
    if (guidedStep < 0) return;
    if (guidedStep + 1 >= GUIDED_TOUR_STEPS.length) {
      set({ guidedStep: -1 });
    } else {
      applyGuidedStep(guidedStep + 1);
    }
  },

  reset: () =>
    set({
      mode: "demo",
      activeTab: "overview",
      githubConnected: true,
      selectedRepo: DEMO_REPOS[0],
      remediated: false,
      guidedStep: -1,
      lastPacket: null,
    }),
}));
