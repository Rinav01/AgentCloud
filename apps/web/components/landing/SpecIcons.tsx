"use client";

import React from "react";
import { motion, type Variants } from "motion/react";
import { getStaggerDelay } from "@/components/motion/ChoreographedReveal";
import { useMotionEngine } from "@/lib/motion-engine";

export type SpecIconName =
  | "languages"
  | "limits"
  | "timeout"
  | "repair"
  | "database"
  | "routing"
  | "signoff"
  | "secrets";

const EASE_OUT = [0.23, 1, 0.32, 1] as const;

// Accent per icon, from the status palette (info, ai, success, warning).
const ACCENT: Record<SpecIconName, string> = {
  languages: "#60a5fa",
  limits: "#818cf8",
  timeout: "#f59e0b",
  repair: "#818cf8",
  database: "#60a5fa",
  routing: "#34d399",
  signoff: "#34d399",
  secrets: "#f59e0b",
};

const BASE = "#a1a1aa"; // zinc-400

/** Line paths draw in on reveal; `i` offsets each stroke a little within the icon. */
function draw(delay: number, i = 0): Variants {
  return {
    hidden: { pathLength: 0, opacity: 0 },
    visible: {
      pathLength: 1,
      opacity: 1,
      transition: { pathLength: { duration: 0.6, delay: delay + i * 0.08, ease: EASE_OUT }, opacity: { duration: 0.01, delay: delay + i * 0.08 } },
    },
  };
}

function Icon({ name, d }: { name: SpecIconName; d: number }) {
  const accent = ACCENT[name];
  const line = { fill: "none", strokeWidth: 1.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };

  switch (name) {
    case "languages":
      return (
        <>
          <motion.path {...line} stroke={BASE} d="M8 7 L3 12 L8 17" variants={draw(d, 0)} />
          <motion.path {...line} stroke={BASE} d="M16 7 L21 12 L16 17" variants={draw(d, 1)} />
          <motion.path
            {...line}
            stroke={accent}
            d="M13.5 5 L10.5 19"
            variants={{ ...draw(d, 2), hover: { pathLength: [0, 1], transition: { duration: 0.4 } } }}
          />
        </>
      );
    case "limits":
      return (
        <>
          <motion.path {...line} stroke={BASE} d="M12 3 L20 7.5 L20 16.5 L12 21 L4 16.5 L4 7.5 Z" variants={draw(d, 0)} />
          <motion.path {...line} stroke={BASE} d="M4 7.5 L12 12 L20 7.5 M12 12 L12 21" variants={draw(d, 1)} />
          <motion.path
            {...line}
            stroke={accent}
            d="M7.5 15 L7.5 12.5"
            variants={{ ...draw(d, 2), hover: { d: ["M7.5 15 L7.5 12.5", "M7.5 15 L7.5 10.5", "M7.5 15 L7.5 12.5"], transition: { duration: 0.6 } } }}
          />
        </>
      );
    case "timeout":
      return (
        <>
          <motion.circle {...line} stroke={BASE} cx="12" cy="13.5" r="7.5" variants={draw(d, 0)} />
          <motion.path {...line} stroke={BASE} d="M10 3 L14 3 M12 3 L12 6" variants={draw(d, 1)} />
          <motion.path
            {...line}
            stroke={accent}
            d="M12 13.5 L12 9"
            style={{ originX: 0.5, originY: 1 }}
            variants={{
              hidden: { pathLength: 0, opacity: 0, rotate: 0 },
              visible: {
                pathLength: 1,
                opacity: 1,
                rotate: 360,
                transition: {
                  pathLength: { duration: 0.5, delay: d + 0.16, ease: EASE_OUT },
                  opacity: { duration: 0.01, delay: d + 0.16 },
                  rotate: { duration: 1, delay: d + 0.3, ease: EASE_OUT },
                },
              },
              hover: { rotate: [360, 390, 360], transition: { duration: 0.45, ease: EASE_OUT } },
            }}
          />
        </>
      );
    case "repair":
      return (
        <>
          <motion.path {...line} stroke={BASE} d="M20 12 A8 8 0 1 1 17.5 6.2" variants={draw(d, 0)} />
          <motion.path {...line} stroke={BASE} d="M18 2.8 L17.6 6.4 L21 7" variants={draw(d, 1)} />
          <motion.path
            {...line}
            stroke={accent}
            d="M9.5 14.5 L12.5 11.5 M12 9.5 a2.2 2.2 0 1 0 2.5 2.5"
            style={{ originX: 0.5, originY: 0.5 }}
            variants={{ ...draw(d, 2), hover: { rotate: [0, -20, 0], transition: { duration: 0.45 } } }}
          />
        </>
      );
    case "database":
      return (
        <>
          <motion.ellipse {...line} stroke={BASE} cx="12" cy="6" rx="7" ry="2.5" variants={draw(d, 0)} />
          <motion.path {...line} stroke={BASE} d="M5 6 L5 18 C5 19.4 8.1 20.5 12 20.5 C15.9 20.5 19 19.4 19 18 L19 6" variants={draw(d, 1)} />
          <motion.path
            {...line}
            stroke={accent}
            d="M5 12 C5 13.4 8.1 14.5 12 14.5 C15.9 14.5 19 13.4 19 12"
            variants={{ ...draw(d, 2), hover: { pathLength: [0, 1], transition: { duration: 0.45 } } }}
          />
        </>
      );
    case "routing":
      return (
        <>
          <motion.circle {...line} stroke={BASE} cx="11" cy="11" r="7.5" variants={draw(d, 0)} />
          <motion.path {...line} stroke={BASE} d="M3.5 11 L18.5 11 M11 3.5 C8.5 6.5 8.5 15.5 11 18.5 M11 3.5 C13.5 6.5 13.5 15.5 11 18.5" variants={draw(d, 1)} />
          <motion.path
            {...line}
            stroke={accent}
            d="M16 18.5 L22 18.5 L22 22.5 L16 22.5 Z M17.3 18.5 L17.3 17 A1.7 1.7 0 0 1 20.7 17 L20.7 18.5"
            variants={{ ...draw(d, 2), hover: { y: [0, -1, 0], transition: { duration: 0.35 } } }}
          />
        </>
      );
    case "signoff":
      return (
        <>
          <motion.path {...line} stroke={BASE} d="M12 2.5 L19.5 5.5 L19.5 11.5 C19.5 16 16.3 19.6 12 21.5 C7.7 19.6 4.5 16 4.5 11.5 L4.5 5.5 Z" variants={draw(d, 0)} />
          <motion.path
            {...line}
            stroke={accent}
            d="M8.5 12 L11 14.5 L15.5 9.5"
            variants={{ ...draw(d, 1), hover: { pathLength: [0, 1], transition: { duration: 0.4, ease: EASE_OUT } } }}
          />
        </>
      );
    case "secrets":
      return (
        <motion.g style={{ originX: 0.26, originY: 0.74 }} variants={{ hover: { rotate: [0, -25, 0], transition: { duration: 0.5 } } }}>
          <motion.circle {...line} stroke={accent} cx="8" cy="15" r="4.5" variants={draw(d, 0)} />
          <motion.path {...line} stroke={BASE} d="M11.2 11.8 L20 3 M16.5 6.5 L19 9 M18.5 4.5 L21 7" variants={draw(d, 1)} />
        </motion.g>
      );
  }
}

/** A small line icon that draws itself in when scrolled into view and plays a detail on hover. */
export function SpecIcon({ name, index = 0 }: { name: SpecIconName; index?: number }) {
  const { reducedMotion } = useMotionEngine();
  const delay = getStaggerDelay(index) * 1.4;

  return (
    <motion.div
      aria-hidden="true"
      initial={reducedMotion ? "visible" : "hidden"}
      whileInView="visible"
      whileHover={reducedMotion ? undefined : "hover"}
      viewport={{ once: true, amount: 0.6 }}
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line-subtle bg-surface"
    >
      <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] overflow-visible">
        <Icon name={name} d={reducedMotion ? 0 : delay} />
      </svg>
    </motion.div>
  );
}

export default SpecIcon;
