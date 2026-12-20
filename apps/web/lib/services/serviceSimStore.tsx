'use client';

import React, { useEffect } from 'react';
import { useServiceSimStore } from '@/lib/stores/serviceSimStore';
import { GUIDED_TOUR_STEPS } from '@/lib/services/serviceSimData';

export * from './serviceSimData';

export function ServiceSimProvider({ children }: { children: React.ReactNode }) {
  const guidedStep = useServiceSimStore((s) => s.guidedStep);
  const applyGuidedStep = useServiceSimStore((s) => s.applyGuidedStep);
  const stopGuidedTour = useServiceSimStore((s) => s.stopGuidedTour);

  // Auto-advance guided tour every 7.5s if active
  useEffect(() => {
    if (guidedStep < 0) return;
    const timer = setTimeout(() => {
      if (guidedStep + 1 < GUIDED_TOUR_STEPS.length) {
        applyGuidedStep(guidedStep + 1);
      } else {
        stopGuidedTour();
      }
    }, 7500);
    return () => clearTimeout(timer);
  }, [guidedStep, applyGuidedStep, stopGuidedTour]);

  return <>{children}</>;
}

export function useServiceSim() {
  const mode = useServiceSimStore((s) => s.mode);
  const setMode = useServiceSimStore((s) => s.setMode);
  const activeTab = useServiceSimStore((s) => s.activeTab);
  const setActiveTab = useServiceSimStore((s) => s.setActiveTab);
  const githubConnected = useServiceSimStore((s) => s.githubConnected);
  const setGithubConnected = useServiceSimStore((s) => s.setGithubConnected);
  const selectedRepo = useServiceSimStore((s) => s.selectedRepo);
  const setSelectedRepo = useServiceSimStore((s) => s.setSelectedRepo);
  const remediated = useServiceSimStore((s) => s.remediated);
  const setRemediated = useServiceSimStore((s) => s.setRemediated);
  const guidedStep = useServiceSimStore((s) => s.guidedStep);
  const startGuidedTour = useServiceSimStore((s) => s.startGuidedTour);
  const stopGuidedTour = useServiceSimStore((s) => s.stopGuidedTour);
  const nextGuidedStep = useServiceSimStore((s) => s.nextGuidedStep);

  return {
    mode,
    setMode,
    activeTab,
    setActiveTab,
    githubConnected,
    setGithubConnected,
    selectedRepo,
    setSelectedRepo,
    remediated,
    setRemediated,
    guidedStep,
    startGuidedTour,
    stopGuidedTour,
    nextGuidedStep,
  };
}
