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
    if (el && !reducedMotion) {
      el.style.willChange = "opacity, transform";
    }
    const handle = animateElement(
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
    void handle.finished.finally(() => {
      if (el) {
        el.style.willChange = "";
      }
    });

    return () => {
      cancelElementAnimations(el, "page-enter");
      if (el) {
        el.style.willChange = "";
      }
    };
  }, [reducedMotion]);

  return (
    <div ref={containerRef}>
      {children}
    </div>
  );
}
