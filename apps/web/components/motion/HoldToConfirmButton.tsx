"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useMotionEngine } from "@/lib/motion-engine";
import { cn } from "@/lib/utils";

export interface HoldToConfirmButtonProps {
  onConfirm: () => void;
  holdDurationMs?: number;
  disabled?: boolean;
  busy?: boolean;
  tone?: "danger" | "default";
  label: string;
  holdingLabel?: string;
  className?: string;
}

/**
 * Asymmetric press-and-hold confirmation button using a GPU-composited clip-path sweep.
 * Holding for `holdDurationMs` triggers `onConfirm`; early release snaps the fill back smoothly.
 */
export function HoldToConfirmButton({
  onConfirm,
  holdDurationMs = 1200,
  disabled = false,
  busy = false,
  tone = "danger",
  label,
  holdingLabel,
  className,
}: HoldToConfirmButtonProps) {
  const { reducedMotion } = useMotionEngine();
  const [holding, setHolding] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keyHoldingRef = useRef(false);
  const confirmedRef = useRef(false);

  const clearHoldTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearHoldTimer();
    };
  }, [clearHoldTimer]);

  const cancelHold = useCallback(() => {
    clearHoldTimer();
    keyHoldingRef.current = false;
    setHolding(false);
  }, [clearHoldTimer]);

  const startHold = useCallback(() => {
    if (disabled || busy) return;
    clearHoldTimer();
    confirmedRef.current = false;
    setHolding(true);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      confirmedRef.current = true;
      keyHoldingRef.current = false;
      setHolding(false);
      onConfirm();
    }, holdDurationMs);
  }, [disabled, busy, clearHoldTimer, holdDurationMs, onConfirm]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== " " && e.key !== "Enter") return;
    e.preventDefault();
    if (e.repeat || keyHoldingRef.current) return;
    keyHoldingRef.current = true;
    startHold();
  };

  const handleKeyUp = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== " " && e.key !== "Enter") return;
    e.preventDefault();
    if (!confirmedRef.current) {
      cancelHold();
    }
    keyHoldingRef.current = false;
  };

  const baseBg =
    tone === "danger"
      ? "border border-rose-500/40 bg-rose-500/15 text-rose-100 hover:bg-rose-500/20"
      : "border border-zinc-700 bg-zinc-900 text-zinc-100 hover:bg-zinc-800";

  const fillBg =
    tone === "danger"
      ? "bg-rose-500 text-white"
      : "bg-zinc-100 text-zinc-950";

  const displayLabel = holding && holdingLabel ? holdingLabel : label;

  return (
    <button
      type="button"
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        startHold();
      }}
      onPointerUp={cancelHold}
      onPointerLeave={cancelHold}
      onPointerCancel={cancelHold}
      onBlur={cancelHold}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      style={{
        transform: holding && !reducedMotion ? "scale(0.97)" : "scale(1)",
        transition: "transform 160ms var(--ease-out)",
      }}
      className={cn(
        "relative inline-flex min-h-9 select-none items-center justify-center overflow-hidden rounded-lg px-4 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer",
        baseBg,
        className
      )}
    >
      {/* Sweeping fill overlay */}
      <span
        aria-hidden="true"
        style={{
          clipPath: holding ? "inset(0 0% 0 0)" : "inset(0 100% 0 0)",
          transition: holding
            ? `clip-path ${holdDurationMs}ms linear`
            : "clip-path 180ms var(--ease-out)",
        }}
        className={cn(
          "pointer-events-none absolute inset-0 flex items-center justify-center px-4 font-semibold",
          fillBg
        )}
      >
        {displayLabel}
      </span>

      {/* Base label */}
      <span className="relative z-10">{displayLabel}</span>
    </button>
  );
}
