"use client";

import React from "react";
import { motion } from "motion/react";
import { useMotionEngine } from "@/lib/motion-engine";

export default function RemediationLoopGraphic({
  active = false,
}: {
  active?: boolean;
}) {
  const { reducedMotion } = useMotionEngine();
  const pulseDur = active ? 1.4 : 2.2;
  const beamDur = active ? 1.1 : 1.8;

  return (
    <div className="relative flex h-36 w-full items-center justify-center overflow-hidden">
      <svg
        viewBox="0 0 240 120"
        className="h-full w-full"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Subtle Background Guide Lines */}
        <line x1="0" y1="30" x2="240" y2="30" stroke="#27272a" strokeWidth="0.5" strokeDasharray="2 4" opacity="0.5" />
        <line x1="0" y1="60" x2="240" y2="60" stroke="#27272a" strokeWidth="0.5" strokeDasharray="2 4" opacity="0.5" />
        <line x1="0" y1="90" x2="240" y2="90" stroke="#27272a" strokeWidth="0.5" strokeDasharray="2 4" opacity="0.5" />

        {/* Code Diff Document Frame (Left: Original with Bug) */}
        <rect
          x="32"
          y="30"
          width="46"
          height="60"
          rx="4"
          fill="#141417"
          stroke="#3f3f46"
          strokeWidth="1.2"
        />
        {/* Code Lines in Left Document */}
        <line x1="40" y1="42" x2="68" y2="42" stroke="#52525b" strokeWidth="2" strokeLinecap="round" />
        <line x1="40" y1="52" x2="62" y2="52" stroke="#52525b" strokeWidth="2" strokeLinecap="round" />
        {/* Defect Line in Red */}
        <motion.line
          x1="40"
          y1="62"
          x2="70"
          y2="62"
          stroke="#ef4444"
          strokeWidth="2.5"
          strokeLinecap="round"
          animate={reducedMotion ? undefined : { opacity: [0.5, 1, 0.5] }}
          transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
        />
        <line x1="40" y1="72" x2="55" y2="72" stroke="#52525b" strokeWidth="2" strokeLinecap="round" />

        {/* Central AI Remediation Synthesis Engine */}
        <g transform="translate(120, 60)">
          {/* Pulsing Energy Core */}
          <motion.circle
            r="16"
            fill="#1e1b4b"
            stroke={active ? "#818cf8" : "#6366f1"}
            strokeWidth={active ? "2" : "1.5"}
            animate={
              reducedMotion
                ? undefined
                : { scale: [0.9, 1.15, 0.9], stroke: ["#6366f1", "#a5b4fc", "#6366f1"] }
            }
            transition={{ duration: pulseDur, repeat: Infinity, ease: "easeInOut" }}
          />
          {/* AI Sparkle Star Core */}
          <motion.path
            d="M 0 -8 L 2.5 -2.5 L 8 0 L 2.5 2.5 L 0 8 L -2.5 2.5 L -8 0 L -2.5 -2.5 Z"
            fill="#c7d2fe"
            animate={
              reducedMotion
                ? undefined
                : { rotate: 360, scale: [0.85, 1.15, 0.85] }
            }
            transition={{ rotate: { duration: active ? 4.5 : 8, repeat: Infinity, ease: "linear" }, scale: { duration: pulseDur, repeat: Infinity, ease: "easeInOut" } }}
          />
        </g>

        {/* Dynamic Beam Flow 1: Defect Pulled into AI Engine */}
        <motion.path
          d="M 78 60 H 104"
          stroke="#818cf8"
          strokeWidth="2"
          strokeLinecap="round"
          initial={reducedMotion ? false : { pathLength: 0, opacity: 0 }}
          animate={reducedMotion ? { pathLength: 1, opacity: 0.7 } : { pathLength: [0, 1, 1], opacity: [0, 1, 0] }}
          transition={{ duration: beamDur, repeat: Infinity, ease: "easeInOut" }}
        />
        {!reducedMotion && (
          <motion.circle
            cy="60"
            r="2.5"
            fill="#f87171"
            animate={{ cx: [78, 104] }}
            transition={{ duration: beamDur, repeat: Infinity, ease: "easeInOut" }}
          />
        )}

        {/* Dynamic Beam Flow 2: Verified Clean Patch Dispatched */}
        <motion.path
          d="M 136 60 H 162"
          stroke="#10b981"
          strokeWidth="2"
          strokeLinecap="round"
          initial={reducedMotion ? false : { pathLength: 0, opacity: 0 }}
          animate={reducedMotion ? { pathLength: 1, opacity: 0.7 } : { pathLength: [0, 1, 1], opacity: [0, 1, 0] }}
          transition={{ duration: beamDur, delay: beamDur / 2, repeat: Infinity, ease: "easeInOut" }}
        />
        {!reducedMotion && (
          <motion.circle
            cy="60"
            r="2.5"
            fill="#34d399"
            animate={{ cx: [136, 162] }}
            transition={{ duration: beamDur, delay: beamDur / 2, repeat: Infinity, ease: "easeInOut" }}
          />
        )}

        {/* Code Diff Document Frame (Right: Remediated Target) */}
        <rect
          x="162"
          y="30"
          width="46"
          height="60"
          rx="4"
          fill="#141417"
          stroke="#10b981"
          strokeWidth="1.2"
        />
        {/* Code Lines in Right Document */}
        <line x1="170" y1="42" x2="198" y2="42" stroke="#52525b" strokeWidth="2" strokeLinecap="round" />
        <line x1="170" y1="52" x2="192" y2="52" stroke="#52525b" strokeWidth="2" strokeLinecap="round" />
        {/* Verified Replacement Patch Line in Emerald */}
        <motion.line
          x1="170"
          y1="62"
          x2="200"
          y2="62"
          stroke="#34d399"
          strokeWidth="2.5"
          strokeLinecap="round"
          animate={reducedMotion ? undefined : { opacity: [0.6, 1, 0.6] }}
          transition={{ duration: 1.5, delay: 0.5, repeat: Infinity, ease: "easeInOut" }}
        />
        <line x1="170" y1="72" x2="188" y2="72" stroke="#52525b" strokeWidth="2" strokeLinecap="round" />

        {/* Verified Green Check Badge on Output */}
        <g transform="translate(198, 25)">
          <circle cx="5" cy="5" r="7" fill="#064e3b" stroke="#10b981" strokeWidth="1" />
          <path d="M 2 5 L 4 7 L 8 3" stroke="#34d399" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      </svg>
    </div>
  );
}
