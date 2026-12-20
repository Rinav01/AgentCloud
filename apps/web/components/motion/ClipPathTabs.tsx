"use client";

import React, { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useMotionEngine } from "@/lib/motion-engine";
import { cn } from "@/lib/utils";

export interface ClipPathTabItem {
  key: string;
  label: React.ReactNode;
  disabled?: boolean;
}

export interface ClipPathTabsProps {
  items: ClipPathTabItem[];
  value: string;
  onChange: (key: string) => void;
  className?: string;
  activeLayerClassName?: string;
  itemClassName?: string;
  ariaLabel?: string;
}

interface ClipInset {
  leftPct: number;
  rightPct: number;
}

/**
 * Dual-layer clip-path segmented tab switcher for crisp, compositor-driven color sweeps.
 */
export function ClipPathTabs({
  items,
  value,
  onChange,
  className,
  activeLayerClassName = "bg-indigo-500 text-white",
  itemClassName,
  ariaLabel = "Tabs",
}: ClipPathTabsProps) {
  const { reducedMotion } = useMotionEngine();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [clipInset, setClipInset] = useState<ClipInset | null>(null);

  const measureActive = useCallback(() => {
    const container = containerRef.current;
    const activeEl = tabRefs.current.get(value);
    if (!container || !activeEl) {
      setClipInset(null);
      return;
    }

    const totalWidth = container.offsetWidth;
    if (totalWidth <= 0) {
      setClipInset(null);
      return;
    }

    const left = activeEl.offsetLeft;
    const width = activeEl.offsetWidth;
    const leftPct = Math.max(0, Math.min(100, (left / totalWidth) * 100));
    const rightPct = Math.max(
      0,
      Math.min(100, ((totalWidth - (left + width)) / totalWidth) * 100)
    );
    setClipInset({ leftPct, rightPct });
  }, [value]);

  useLayoutEffect(() => {
    measureActive();
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measureActive());
    observer.observe(container);
    return () => observer.disconnect();
  }, [measureActive, items]);

  const registerTab = (key: string) => (el: HTMLButtonElement | null) => {
    if (el) {
      tabRefs.current.set(key, el);
    } else {
      tabRefs.current.delete(key);
    }
  };

  const clipStyle: React.CSSProperties | undefined = clipInset
    ? {
        clipPath: `inset(0 ${clipInset.rightPct.toFixed(2)}% 0 ${clipInset.leftPct.toFixed(2)}% round 6px)`,
      }
    : undefined;

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "relative inline-flex items-center rounded-lg border border-[#24262f] bg-[#09090b] p-1 font-mono text-xs",
        className
      )}
    >
      {/* Interactive base layer */}
      {items.map((item) => {
        const isActive = item.key === value;
        return (
          <button
            key={item.key}
            ref={registerTab(item.key)}
            type="button"
            role="tab"
            aria-selected={isActive}
            disabled={item.disabled}
            onClick={() => !item.disabled && onChange(item.key)}
            className={cn(
              "relative z-10 inline-flex items-center justify-center rounded-md px-3 py-1.5 font-medium transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50",
              isActive && !clipInset
                ? activeLayerClassName
                : isActive
                  ? "text-transparent"
                  : "text-zinc-400 hover:text-zinc-200",
              itemClassName
            )}
          >
            {item.label}
          </button>
        );
      })}

      {/* Clipped active overlay layer */}
      {clipInset && (
        <div
          aria-hidden="true"
          style={clipStyle}
          className={cn(
            "pointer-events-none absolute inset-1 z-20 flex items-center rounded-md",
            reducedMotion
              ? "transition-none"
              : "transition-[clip-path] duration-200 ease-[var(--ease-out)]",
            activeLayerClassName
          )}
        >
          {items.map((item) => (
            <span
              key={item.key}
              className={cn(
                "inline-flex items-center justify-center rounded-md px-3 py-1.5 font-semibold",
                itemClassName
              )}
            >
              {item.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
