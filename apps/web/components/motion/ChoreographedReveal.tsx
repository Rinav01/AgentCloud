"use client";

import React from "react";
import { motion } from "motion/react";
import { useMotionEngine } from "@/lib/motion-engine";
import { cn } from "@/lib/utils";

const EASE_OUT_CUSTOM = [0.23, 1, 0.32, 1] as const;

/**
 * Non-uniform stagger delays (30-45ms tapering) so group reveals feel crisp and organic.
 */
export function getStaggerDelay(index: number): number {
  if (index <= 0) return 0;
  const steps = [0, 0.045, 0.085, 0.12, 0.15, 0.175];
  if (index < steps.length) return steps[index];
  return Math.min(0.28, 0.175 + (index - steps.length + 1) * 0.02);
}

export interface RevealGroupProps {
  children: React.ReactNode;
  className?: string;
}

export function RevealGroup({ children, className }: RevealGroupProps) {
  return <div className={cn(className)}>{children}</div>;
}

export interface RevealItemProps {
  children: React.ReactNode;
  index?: number;
  className?: string;
}

export function RevealItem({
  children,
  index = 0,
  className,
}: RevealItemProps) {
  const { reducedMotion } = useMotionEngine();

  if (reducedMotion) {
    return (
      <motion.div
        initial={{ opacity: 0 }}
        whileInView={{ opacity: 1 }}
        viewport={{ once: true, amount: 0.2 }}
        transition={{ duration: 0.15, ease: "easeOut" }}
        className={className}
      >
        {children}
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{
        opacity: 0,
        transform: "translate3d(0, 10px, 0)",
        filter: "blur(2px)",
      }}
      whileInView={{
        opacity: 1,
        transform: "translate3d(0, 0, 0)",
        filter: "blur(0px)",
      }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{
        duration: 0.24,
        delay: getStaggerDelay(index),
        ease: EASE_OUT_CUSTOM,
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
