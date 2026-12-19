"use client";

import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import { Check } from "lucide-react";
import { useMotionEngine } from "@/lib/motion-engine";
import { cn } from "@/lib/utils";

// Logo layers (same geometry as AgentCloudLogo, backdrop palette).
const LAYERS = [
  { d: "M55 54 L99 79 L55 104 L11 79 Z", color: "#818cf8", lift: 14 }, // back, indigo
  { d: "M55 34 L99 59 L55 84 L11 59 Z", color: "#93c5fd", lift: 0 }, // mid, blue
  { d: "M55 10 L99 35 L55 60 L11 35 Z", color: "#6ee7b7", lift: -14 }, // front, emerald
];

const STEPS = [
  { label: "Detect", color: "#60a5fa" },
  { label: "Build", color: "#60a5fa" },
  { label: "Repair", color: "#818cf8" },
  { label: "Live", color: "#34d399" },
];
const STEP_X = [30, 130, 230, 330];
const CYCLE = 4.8;

function ExplodingLogo({ reduced }: { reduced: boolean }) {
  return (
    <svg viewBox="-10 -20 130 150" className="h-auto w-full max-w-[300px] overflow-visible" fill="none">
      {/* Soft ground shadow that tightens as the layers settle */}
      <motion.ellipse
        cx="55"
        cy="118"
        rx="40"
        ry="6"
        fill="#6366f1"
        initial={{ opacity: 0.18 }}
        animate={reduced ? undefined : { opacity: [0.18, 0.08, 0.18], rx: [40, 46, 40] }}
        transition={{ duration: CYCLE, repeat: Infinity, ease: "easeInOut" }}
        style={{ filter: "blur(4px)" }}
      />
      {LAYERS.map((layer, i) => (
        <motion.g
          key={layer.color}
          animate={reduced ? undefined : { y: [0, layer.lift, 0] }}
          transition={{ duration: CYCLE, repeat: Infinity, ease: "easeInOut", delay: i * 0.12 }}
        >
          <path
            d={layer.d}
            fill={layer.color}
            fillOpacity={0.88}
            stroke={layer.color}
            strokeOpacity={0.88}
            strokeWidth="8"
            strokeLinejoin="round"
          />
          {i === 2 && (
            <>
              <path
                d="M55 6 L103 35 L55 64 L7 35 Z"
                stroke="#a7f3d0"
                strokeOpacity="0.6"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
              <g stroke="#09090b" strokeOpacity="0.75" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
                {["M43 27 L35 35 L43 43", "M60 24 L50 46", "M67 27 L75 35 L67 43"].map((d, k) => (
                  <motion.path
                    key={d}
                    d={d}
                    initial={{ pathLength: 1 }}
                    animate={reduced ? undefined : { pathLength: [1, 1, 0, 1, 1], opacity: [1, 1, 0, 1, 1] }}
                    transition={{
                      duration: CYCLE,
                      repeat: Infinity,
                      times: [0, 0.35, 0.45, 0.62, 1],
                      delay: k * 0.08,
                      ease: "easeInOut",
                    }}
                  />
                ))}
              </g>
            </>
          )}
        </motion.g>
      ))}
    </svg>
  );
}

function PipelineStrip({ reduced }: { reduced: boolean }) {
  const [tick, setTick] = useState(0);
  // Static, fully lit strip under reduced motion.
  const step = reduced ? STEPS.length - 1 : tick;

  useEffect(() => {
    if (reduced) return;
    const id = window.setInterval(() => setTick((s) => (s + 1) % STEPS.length), 1500);
    return () => window.clearInterval(id);
  }, [reduced]);

  return (
    <svg viewBox="0 0 360 64" className="h-auto w-full max-w-[380px]" fill="none">
      <line x1={STEP_X[0]} y1="20" x2={STEP_X[3]} y2="20" stroke="#24262f" strokeWidth="2" strokeLinecap="round" />
      <motion.line
        x1={STEP_X[0]}
        y1="20"
        y2="20"
        stroke={STEPS[step].color}
        strokeWidth="2"
        strokeLinecap="round"
        animate={{ x2: STEP_X[step] }}
        transition={reduced ? { duration: 0 } : { duration: step === 0 ? 0 : 0.6, ease: [0.23, 1, 0.32, 1] }}
      />
      {STEPS.map((s, i) => {
        const lit = i <= step;
        return (
          <g key={s.label}>
            <circle
              cx={STEP_X[i]}
              cy="20"
              r="6"
              fill="#09090b"
              stroke={lit ? s.color : "#3b3e4c"}
              strokeWidth="2"
              style={{ transition: "stroke 300ms" }}
            />
            <text
              x={STEP_X[i]}
              y="50"
              textAnchor="middle"
              fontSize="12"
              className="font-sans"
              fill={i === step ? "#fafafa" : lit ? "#a1a1aa" : "#52525b"}
              style={{ transition: "fill 300ms" }}
            >
              {s.label}
            </text>
          </g>
        );
      })}
      <motion.circle
        cy="20"
        r="3.5"
        fill={STEPS[step].color}
        animate={{ cx: STEP_X[step] }}
        transition={reduced ? { duration: 0 } : { duration: step === 0 ? 0 : 0.6, ease: [0.23, 1, 0.32, 1] }}
      />
      {!reduced && (
        <motion.circle
          key={step}
          cx={STEP_X[step]}
          cy="20"
          r="6"
          stroke={STEPS[step].color}
          strokeWidth="1.5"
          initial={{ scale: 1, opacity: 0.8 }}
          animate={{ scale: 2.4, opacity: 0 }}
          transition={{ duration: 0.9, delay: step === 0 ? 0 : 0.5, ease: "easeOut" }}
          style={{ originX: 0.5, originY: 0.5 }}
        />
      )}
    </svg>
  );
}

/** Decorative brand side panel for the auth screens (wide viewports only). */
export function AuthBrandPanel({ className }: { className?: string }) {
  const { reducedMotion } = useMotionEngine();

  return (
    <aside
      aria-hidden="true"
      data-testid="auth-brand-panel"
      className={cn(
        "relative flex-col items-center justify-center overflow-hidden border-l border-line-subtle bg-sunken px-10",
        className
      )}
    >
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,#18181b_1px,transparent_1px),linear-gradient(to_bottom,#18181b_1px,transparent_1px)] bg-[size:4rem_4rem] opacity-40 [mask-image:radial-gradient(ellipse_70%_60%_at_50%_45%,#000_40%,transparent_100%)]" />
      <div className="pointer-events-none absolute left-1/2 top-[42%] h-[520px] w-[520px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(99,102,241,0.14),transparent)]" />

      <div className="relative flex w-full max-w-md flex-col items-center gap-12">
        <ExplodingLogo reduced={reducedMotion} />
        <PipelineStrip reduced={reducedMotion} />
        <div className="flex flex-col items-center gap-5">
          <p className="max-w-xs text-center text-[15px] leading-relaxed text-zinc-300 text-balance">
            From GitHub repository to a verified HTTPS endpoint.
          </p>
          <ul className="space-y-2 text-sm text-zinc-500">
            {[
              "An isolated sandbox for every build",
              "AI repair, re-tested before you see it",
              "Optional sign-off on the exact code that ships",
            ].map((item) => (
              <li key={item} className="flex items-center gap-2.5">
                <Check className="h-3.5 w-3.5 shrink-0 text-success" />
                {item}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </aside>
  );
}

export default AuthBrandPanel;
