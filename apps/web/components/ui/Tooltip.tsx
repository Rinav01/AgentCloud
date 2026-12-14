"use client";

import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  EASE_OUT_EXPO,
  animateElement,
  cancelElementAnimations,
  useMotionEngine,
} from "@/lib/motion-engine";
import { cn } from "@/lib/utils";

export type TooltipSide = "top" | "bottom" | "left" | "right";

export interface TooltipProps {
  content: React.ReactNode;
  shortcut?: string;
  side?: TooltipSide;
  delayMs?: number;
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
}

const WARM_WINDOW_MS = 400;
let lastTooltipClosedAt = 0;

/**
 * Resets shared warm-hover state (helpful for deterministic unit tests).
 */
export function resetTooltipWarmState(): void {
  lastTooltipClosedAt = 0;
}

const POSITION_CLASSES: Record<TooltipSide, string> = {
  top: "bottom-full left-1/2 -translate-x-1/2 mb-1.5 origin-bottom",
  bottom: "top-full left-1/2 -translate-x-1/2 mt-1.5 origin-top",
  left: "right-full top-1/2 -translate-y-1/2 mr-1.5 origin-right",
  right: "left-full top-1/2 -translate-y-1/2 ml-1.5 origin-left",
};

const ENTRY_TRANSLATE: Record<TooltipSide, string> = {
  top: "translate(-50%, 3px) scale(0.97)",
  bottom: "translate(-50%, -3px) scale(0.97)",
  left: "translate(3px, -50%) scale(0.97)",
  right: "translate(-3px, -50%) scale(0.97)",
};

const REST_TRANSLATE: Record<TooltipSide, string> = {
  top: "translate(-50%, 0) scale(1)",
  bottom: "translate(-50%, 0) scale(1)",
  left: "translate(0, -50%) scale(1)",
  right: "translate(0, -50%) scale(1)",
};

/**
 * Origin-aware tooltip with initial delay and zero-delay adjacent hover ([data-instant]).
 */
export function Tooltip({
  content,
  shortcut,
  side = "top",
  delayMs = 300,
  disabled = false,
  className,
  children,
}: TooltipProps) {
  const { reducedMotion } = useMotionEngine();
  const tooltipId = useId();
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bubbleRef = useRef<HTMLDivElement | null>(null);

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => clearTimer, []);

  const show = () => {
    if (disabled) return;
    clearTimer();
    const withinWarmWindow = Date.now() - lastTooltipClosedAt < WARM_WINDOW_MS;
    if (withinWarmWindow || delayMs <= 0) {
      setInstant(withinWarmWindow);
      setOpen(true);
      return;
    }
    setInstant(false);
    timerRef.current = setTimeout(() => {
      setOpen(true);
    }, delayMs);
  };

  const hide = () => {
    clearTimer();
    if (open) {
      lastTooltipClosedAt = Date.now();
    }
    setOpen(false);
  };

  useLayoutEffect(() => {
    if (!open || instant) return;
    const el = bubbleRef.current;
    animateElement(
      el,
      [
        { opacity: 0, transform: ENTRY_TRANSLATE[side] },
        { opacity: 1, transform: REST_TRANSLATE[side] },
      ],
      {
        duration: 125,
        easing: EASE_OUT_EXPO,
        channel: "tooltip-enter",
        reducedMotion,
      }
    );
    return () => cancelElementAnimations(el, "tooltip-enter");
  }, [open, instant, side, reducedMotion]);

  return (
    <span
      className={cn("relative inline-flex items-center", className)}
      aria-describedby={open ? tooltipId : undefined}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onKeyDown={(e) => {
        if (e.key === "Escape") hide();
      }}
    >
      {children}
      {open && (
        <div
          ref={bubbleRef}
          id={tooltipId}
          role="tooltip"
          data-instant={instant ? "true" : undefined}
          className={cn(
            "pointer-events-none absolute z-[80] flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#2b2e3a] bg-[#181920] px-2 py-1 text-[11px] font-medium text-zinc-100 shadow-lg",
            POSITION_CLASSES[side]
          )}
        >
          <span>{content}</span>
          {shortcut && (
            <kbd className="rounded border border-zinc-700 bg-zinc-900 px-1 py-0.5 font-mono text-[10px] text-zinc-400">
              {shortcut}
            </kbd>
          )}
        </div>
      )}
    </span>
  );
}

export default Tooltip;
