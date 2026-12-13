"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import {
  DURATIONS,
  EASE_OUT_EXPO,
  animateElement,
  cancelElementAnimations,
  useMotionEngine,
} from "@/lib/motion-engine";

export default function PageTransition({
  children,
}: {
  children: ReactNode;
}) {
  const { reducedMotion } = useMotionEngine();
  const containerRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const el = containerRef.current;
    animateElement(
      el,
      [
        { opacity: 0, transform: "translate3d(0, 6px, 0)" },
        { opacity: 1, transform: "translate3d(0, 0, 0)" },
      ],
      {
        duration: DURATIONS.page,
        easing: EASE_OUT_EXPO,
        channel: "page-enter",
        reducedMotion,
      }
    );

    return () => cancelElementAnimations(el, "page-enter");
  }, [reducedMotion]);

  return (
    <div ref={containerRef} style={{ willChange: "opacity, transform" }}>
      {children}
    </div>
  );
}
