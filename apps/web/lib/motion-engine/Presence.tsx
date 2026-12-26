"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import {
  animateElement,
  animateSpring,
  cancelElementAnimations,
  supportsWaapi,
} from "./driver";
import { DURATIONS, EASE_OUT_EXPO, SPRING_SNAPPY } from "./springs";
import { useMotionEngine } from "./MotionEngineProvider";
import { useFocusTrap } from "@/lib/a11y/useFocusTrap";

export interface UsePresenceResult {
  mounted: boolean;
  phase: "entering" | "exiting";
  finishExit: () => void;
}

/**
 * React 19 Compiler-safe mount/unmount presence hook.
 * Allows WAAPI exit animations to settle before unmounting while staying synchronous when reduced-motion is enabled.
 */
export function usePresence(
  isOpen: boolean,
  instant = false
): UsePresenceResult {
  const { reducedMotion } = useMotionEngine();
  const canAnimate = !instant && !reducedMotion && supportsWaapi();

  const [prevOpen, setPrevOpen] = useState(isOpen);
  const [exiting, setExiting] = useState(false);

  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen);
    if (isOpen) {
      setExiting(false);
    } else if (canAnimate) {
      setExiting(true);
    } else {
      setExiting(false);
    }
  }

  return {
    mounted: isOpen || exiting,
    phase: isOpen ? "entering" : "exiting",
    finishExit: () => setExiting(false),
  };
}

export interface ModalSurfaceProps {
  isOpen: boolean;
  instant?: boolean;
  onBackdropClick?: () => void;
  align?: "center" | "top";
  backdropClassName?: string;
  panelClassName: string;
  panelRef?: React.RefObject<HTMLDivElement | null>;
  role?: React.AriaRole;
  "aria-modal"?: boolean | "true" | "false";
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-label"?: string;
  "data-testid"?: string;
  /** Keep keyboard focus inside the panel while open, and restore it on close. */
  trapFocus?: boolean;
  children: React.ReactNode;
}

export function ModalSurface({
  isOpen,
  instant = false,
  onBackdropClick,
  align = "center",
  backdropClassName = "fixed inset-0 z-50 flex justify-center bg-black/80 p-4",
  panelClassName,
  panelRef,
  role,
  "aria-modal": ariaModal,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  "aria-label": ariaLabel,
  "data-testid": dataTestId,
  trapFocus = false,
  children,
}: ModalSurfaceProps) {
  const { reducedMotion } = useMotionEngine();
  const { mounted, phase, finishExit } = usePresence(isOpen, instant);
  const backdropElRef = useRef<HTMLDivElement | null>(null);
  const internalPanelRef = useRef<HTMLDivElement | null>(null);
  const finishExitRef = useRef(finishExit);
  useFocusTrap(internalPanelRef, trapFocus && mounted && isOpen);

  useLayoutEffect(() => {
    finishExitRef.current = finishExit;
  }, [finishExit]);

  const setPanelNode = (node: HTMLDivElement | null) => {
    internalPanelRef.current = node;
    if (panelRef) {
      panelRef.current = node;
    }
  };

  useLayoutEffect(() => {
    if (!mounted || instant) return;
    const backdrop = backdropElRef.current;
    const panel = internalPanelRef.current;

    if (phase === "entering") {
      animateElement(
        backdrop,
        [{ opacity: 0 }, { opacity: 1 }],
        {
          duration: DURATIONS.backdrop,
          easing: EASE_OUT_EXPO,
          channel: "enter",
          reducedMotion,
        }
      );
      animateSpring(
        panel,
        { y: 8, scaleX: 0.96, scaleY: 0.96, opacity: 0 },
        { y: 0, scaleX: 1, scaleY: 1, opacity: 1 },
        {
          spring: SPRING_SNAPPY,
          channel: "enter",
          reducedMotion,
        }
      );
    } else {
      animateElement(
        backdrop,
        [{ opacity: 1 }, { opacity: 0 }],
        {
          duration: DURATIONS.exit,
          easing: EASE_OUT_EXPO,
          fill: "forwards",
          channel: "exit",
          reducedMotion,
        }
      );
      animateElement(
        panel,
        [
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
          { opacity: 0, transform: "translate3d(0, 6px, 0) scale(0.97)" },
        ],
        {
          duration: DURATIONS.exit,
          easing: EASE_OUT_EXPO,
          fill: "forwards",
          channel: "exit",
          reducedMotion,
          onFinish: () => finishExitRef.current(),
        }
      );
    }

    return () => {
      cancelElementAnimations(backdrop);
      cancelElementAnimations(panel);
    };
  }, [mounted, phase, reducedMotion, instant]);

  if (!mounted) return null;

  const alignmentClass =
    align === "top"
      ? "items-start pt-16 sm:pt-24"
      : "items-center";

  return (
    <div
      ref={backdropElRef}
      role={role}
      aria-modal={ariaModal}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      aria-label={ariaLabel}
      data-testid={dataTestId}
      className={`${backdropClassName} ${alignmentClass} ${
        phase === "exiting" ? "pointer-events-none" : ""
      }`}
      onClick={phase === "exiting" ? undefined : onBackdropClick}
    >
      <div
        ref={setPanelNode}
        className={panelClassName}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

export interface PopoverSurfaceProps {
  isOpen: boolean;
  className: string;
  role?: React.AriaRole;
  "aria-label"?: string;
  /** Position only (left/right); transforms belong to the animation. */
  style?: React.CSSProperties;
  children: React.ReactNode;
}

export function PopoverSurface({
  isOpen,
  className,
  role,
  "aria-label": ariaLabel,
  style,
  children,
}: PopoverSurfaceProps) {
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
        { y: -6, scaleX: 0.96, scaleY: 0.96, opacity: 0 },
        { y: 0, scaleX: 1, scaleY: 1, opacity: 1 },
        {
          spring: SPRING_SNAPPY,
          channel: "enter",
          reducedMotion,
        }
      );
    } else {
      animateElement(
        el,
        [
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
          { opacity: 0, transform: "translate3d(0, -4px, 0) scale(0.97)" },
        ],
        {
          duration: DURATIONS.exit,
          easing: EASE_OUT_EXPO,
          fill: "forwards",
          channel: "exit",
          reducedMotion,
          onFinish: () => finishExitRef.current(),
        }
      );
    }

    return () => {
      cancelElementAnimations(el);
    };
  }, [mounted, phase, reducedMotion]);

  if (!mounted) return null;

  return (
    <div
      ref={elRef}
      role={role}
      aria-label={ariaLabel}
      style={style}
      className={`${className} ${phase === "exiting" ? "pointer-events-none" : ""}`}
    >
      {children}
    </div>
  );
}
