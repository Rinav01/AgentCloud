"use client";

import React, { createContext, useContext, useSyncExternalStore } from "react";
import { MotionConfig } from "motion/react";

interface MotionEngineContextValue {
  reducedMotion: boolean;
}

const MotionEngineContext = createContext<MotionEngineContextValue>({
  reducedMotion: false,
});

function subscribeReducedMotion(onStoreChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  if (typeof mq.addEventListener === "function") {
    mq.addEventListener("change", onStoreChange);
    return () => mq.removeEventListener("change", onStoreChange);
  }
  mq.addListener?.(onStoreChange);
  return () => mq.removeListener?.(onStoreChange);
}

function getReducedMotionSnapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getReducedMotionServerSnapshot(): boolean {
  return false;
}

export function MotionEngineProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getReducedMotionServerSnapshot
  );

  return (
    <MotionEngineContext.Provider value={{ reducedMotion }}>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </MotionEngineContext.Provider>
  );
}

export function useMotionEngine(): MotionEngineContextValue {
  return useContext(MotionEngineContext);
}
