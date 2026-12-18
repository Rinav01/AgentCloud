"use client";

import React, { useEffect, useState } from "react";
import { useMotionValue, useSpring } from "motion/react";
import { useMotionEngine } from "@/lib/motion-engine";
import { cn } from "@/lib/utils";

export interface SpringCounterProps {
  value: number;
  format?: (value: number) => string;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
  stiffness?: number;
  damping?: number;
}

/**
 * Physics-interpolated tabular numeric counter that snaps immediately when reduced motion is enabled.
 */
export function SpringCounter({
  value,
  format,
  decimals = 0,
  prefix = "",
  suffix = "",
  className,
  stiffness = 320,
  damping = 32,
}: SpringCounterProps) {
  const { reducedMotion } = useMotionEngine();
  const motionVal = useMotionValue(value);
  const springVal = useSpring(motionVal, { stiffness, damping });
  const [displayValue, setDisplayValue] = useState<number>(value);

  useEffect(() => {
    if (reducedMotion) {
      motionVal.jump(value);
      return;
    }
    motionVal.set(value);
  }, [value, reducedMotion, motionVal]);

  useEffect(() => {
    if (reducedMotion) return;
    const unsubscribe = springVal.on("change", (latest) => {
      setDisplayValue(latest);
    });
    return () => unsubscribe();
  }, [springVal, reducedMotion]);

  const effective = reducedMotion ? value : displayValue;
  const formatted = format
    ? format(effective)
    : decimals > 0
      ? effective.toFixed(decimals)
      : Math.round(effective).toString();

  return (
    <span className={cn("tabular-nums", className)}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}
