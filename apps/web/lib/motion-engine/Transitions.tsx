"use client";

import React, { useLayoutEffect, useRef } from "react";
import {
  animateElement,
  animateSpring,
  cancelElementAnimations,
} from "./driver";
import { DURATIONS, EASE_OUT_EXPO, SPRING_SNAPPY } from "./springs";
import { useMotionEngine } from "./MotionEngineProvider";
import { usePresence } from "./Presence";

export interface TabPanelProps {
  panelKey: string | number;
  className?: string;
  children: React.ReactNode;
}

/**
 * Crossfades and lifts newly selected tab content without flashing on initial mount.
 */
export function TabPanel({ panelKey, className, children }: TabPanelProps) {
  const { reducedMotion } = useMotionEngine();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const hasMountedRef = useRef(false);
  const prevKeyRef = useRef<string | number>(panelKey);

  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      prevKeyRef.current = panelKey;
      return;
    }
    if (prevKeyRef.current === panelKey) return;
    prevKeyRef.current = panelKey;

    animateElement(
      el,
      [
        { opacity: 0, transform: "translate3d(0, 4px, 0)" },
        { opacity: 1, transform: "translate3d(0, 0, 0)" },
      ],
      {
        duration: DURATIONS.micro,
        easing: EASE_OUT_EXPO,
        channel: "tab-panel",
        reducedMotion,
      }
    );

    return () => cancelElementAnimations(el, "tab-panel");
  }, [panelKey, reducedMotion]);

  return (
    <div ref={panelRef} className={className}>
      {children}
    </div>
  );
}

export interface StepTransitionProps {
  stepKey: string | number;
  direction: 1 | -1;
  className?: string;
  children: React.ReactNode;
}

/**
 * Plays a directional horizontal slide transition when stepping forward or backward in a wizard.
 */
export function StepTransition({
  stepKey,
  direction,
  className,
  children,
}: StepTransitionProps) {
  const { reducedMotion } = useMotionEngine();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hasMountedRef = useRef(false);
  const prevStepRef = useRef<string | number>(stepKey);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      prevStepRef.current = stepKey;
      return;
    }
    if (prevStepRef.current === stepKey) return;
    prevStepRef.current = stepKey;

    const offsetX = direction * 16;
    animateElement(
      el,
      [
        { opacity: 0, transform: `translate3d(${offsetX}px, 0, 0)` },
        { opacity: 1, transform: "translate3d(0, 0, 0)" },
      ],
      {
        duration: 180,
        easing: EASE_OUT_EXPO,
        channel: "step-slide",
        reducedMotion,
      }
    );

    return () => cancelElementAnimations(el, "step-slide");
  }, [stepKey, direction, reducedMotion]);

  return (
    <div ref={containerRef} className={className}>
      {children}
    </div>
  );
}

export interface CollapseRevealProps {
  isOpen: boolean;
  className?: string;
  children: React.ReactNode;
}

/**
 * Smoothly expands/collapses vertical content by measuring scrollHeight with WAAPI.
 */
export function CollapseReveal({
  isOpen,
  className,
  children,
}: CollapseRevealProps) {
  const { reducedMotion } = useMotionEngine();
  const { mounted, phase, finishExit } = usePresence(isOpen);
  const elRef = useRef<HTMLDivElement | null>(null);
  const finishExitRef = useRef(finishExit);

  useLayoutEffect(() => {
    finishExitRef.current = finishExit;
  }, [finishExit]);

  useLayoutEffect(() => {
    if (!mounted) return;
    const el = elRef.current;
    if (!el) return;

    if (phase === "entering") {
      const targetHeight = el.scrollHeight;
      animateElement(
        el,
        [
          { height: "0px", opacity: 0, overflow: "hidden" },
          { height: `${targetHeight}px`, opacity: 1, overflow: "hidden" },
        ],
        {
          duration: 170,
          easing: EASE_OUT_EXPO,
          channel: "collapse",
          reducedMotion,
        }
      );
    } else {
      const startHeight = el.scrollHeight;
      animateElement(
        el,
        [
          { height: `${startHeight}px`, opacity: 1, overflow: "hidden" },
          { height: "0px", opacity: 0, overflow: "hidden" },
        ],
        {
          duration: DURATIONS.exit,
          easing: EASE_OUT_EXPO,
          fill: "forwards",
          channel: "collapse",
          reducedMotion,
          onFinish: () => finishExitRef.current(),
        }
      );
    }

    return () => cancelElementAnimations(el, "collapse");
  }, [mounted, phase, reducedMotion]);

  if (!mounted) return null;

  return (
    <div ref={elRef} className={className}>
      {children}
    </div>
  );
}

export interface SlideBannerProps {
  isOpen: boolean;
  className?: string;
  role?: React.AriaRole;
  "aria-label"?: string;
  children: React.ReactNode;
}

/**
 * Spring slide-down banner for contextual action bars and inline alerts.
 */
export function SlideBanner({
  isOpen,
  className,
  role,
  "aria-label": ariaLabel,
  children,
}: SlideBannerProps) {
  const { reducedMotion } = useMotionEngine();
  const { mounted, phase, finishExit } = usePresence(isOpen);
  const elRef = useRef<HTMLDivElement | null>(null);
  const finishExitRef = useRef(finishExit);

  useLayoutEffect(() => {
    finishExitRef.current = finishExit;
  }, [finishExit]);

  useLayoutEffect(() => {
    if (!mounted) return;
    const el = elRef.current;

    if (phase === "entering") {
      animateSpring(
        el,
        { y: -10, opacity: 0 },
        { y: 0, opacity: 1 },
        {
          spring: SPRING_SNAPPY,
          channel: "banner",
          reducedMotion,
        }
      );
    } else {
      animateElement(
        el,
        [
          { opacity: 1, transform: "translate3d(0, 0, 0)" },
          { opacity: 0, transform: "translate3d(0, -8px, 0)" },
        ],
        {
          duration: DURATIONS.exit,
          easing: EASE_OUT_EXPO,
          fill: "forwards",
          channel: "banner",
          reducedMotion,
          onFinish: () => finishExitRef.current(),
        }
      );
    }

    return () => cancelElementAnimations(el, "banner");
  }, [mounted, phase, reducedMotion]);

  if (!mounted) return null;

  return (
    <div
      ref={elRef}
      role={role}
      aria-label={ariaLabel}
      className={className}
    >
      {children}
    </div>
  );
}
