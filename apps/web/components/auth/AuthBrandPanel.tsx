"use client";

import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import { GitBranch } from "lucide-react";
import { ProductFrame } from "@/components/marketing/ProductFrame";
import { useMotionEngine } from "@/lib/motion-engine";
import { cn } from "@/lib/utils";

// Logo layers (same geometry as AgentCloudLogo, backdrop palette).
const LAYERS = [
  { d: "M55 54 L99 79 L55 104 L11 79 Z", color: "#818cf8", lift: 14 }, // back, indigo
  { d: "M55 34 L99 59 L55 84 L11 59 Z", color: "#93c5fd", lift: 0 }, // mid, blue
  { d: "M55 10 L99 35 L55 60 L11 35 Z", color: "#6ee7b7", lift: -14 }, // front, emerald
];

// Example run, mirroring the landing hero timeline (labelled "Example" in the frame title).
const STEPS = [
  { label: "Detect", color: "#60a5fa", tone: "text-info", time: "0:04", log: "Detected FastAPI on Python 3.12, port 8000" },
  { label: "Build", color: "#60a5fa", tone: "text-info", time: "0:31", log: "Built and started in an isolated sandbox" },
  { label: "Repair", color: "#818cf8", tone: "text-ai", time: "0:58", log: "Health check failed, agent proposed a one-line fix" },
  { label: "Live", color: "#34d399", tone: "text-success", time: "1:13", log: "Re-tested: 200 OK, live over HTTPS" },
];
const STEP_X = [30, 130, 230, 330];
const CYCLE = 4.8;
const STEP_MS = 1800;

function ExplodingLogo({ reduced }: { reduced: boolean }) {
  return (
    <svg viewBox="-10 -20 130 150" className="h-auto w-full max-w-[150px] overflow-visible" fill="none">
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

/** Advances through STEPS while the tab is visible; parked on the last step under reduced motion. */
function usePipelineStep(reduced: boolean): number {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (reduced) return;
    let id: number | undefined;
    const start = () => {
      if (id === undefined) id = window.setInterval(() => setTick((s) => (s + 1) % STEPS.length), STEP_MS);
    };
    const stop = () => {
      if (id !== undefined) window.clearInterval(id);
      id = undefined;
    };
    const onVisibility = () => (document.hidden ? stop() : start());
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [reduced]);

  return reduced ? STEPS.length - 1 : tick;
}

function PipelineStrip({ step, reduced }: { step: number; reduced: boolean }) {
  return (
    <svg viewBox="0 0 360 64" className="mx-auto h-auto w-full max-w-[400px]" fill="none">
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
              fill="#111216"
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

/** Log lines revealed up to the current step, in the landing hero's terminal style. */
function PipelineLog({ step, reduced }: { step: number; reduced: boolean }) {
  return (
    <ol className="space-y-1 border-t border-line-subtle bg-sunken px-5 py-3.5 font-mono text-[12px] leading-5">
      {STEPS.map((s, i) => {
        const shown = i <= step;
        const isCurrent = i === step;
        return (
          <li
            key={s.label}
            className={cn(
              "flex items-baseline gap-3 transition-opacity duration-200",
              shown ? "opacity-100" : "opacity-40",
              shown && !reduced && isCurrent && "ac-term-line-in"
            )}
          >
            <span className="w-10 shrink-0 whitespace-nowrap tabular-nums text-zinc-600">{shown ? s.time : "--:--"}</span>
            <span className={cn("w-14 shrink-0", shown ? s.tone : "text-zinc-600")}>{s.label.toLowerCase()}</span>
            <span className="min-w-0 flex-1 truncate text-zinc-400">
              {shown ? s.log : <span className="text-zinc-700">waiting</span>}
              {isCurrent && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "ml-1.5 inline-block h-[11px] w-[5px] translate-y-[1px] bg-zinc-400/70",
                    !reduced && "ac-term-cursor"
                  )}
                />
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const PROMISES = [
  "An isolated sandbox for every build",
  "AI repair, re-tested before you see it",
  "Optional sign-off on the exact code that ships",
];

/** Decorative product panel for the auth screens (wide viewports only). */
export function AuthBrandPanel({ className }: { className?: string }) {
  const { reducedMotion } = useMotionEngine();
  const step = usePipelineStep(reducedMotion);
  const current = STEPS[step];

  return (
    <aside
      aria-hidden="true"
      data-testid="auth-brand-panel"
      className={cn("relative flex-col items-center gap-7", className)}
    >
      <div className="pointer-events-none absolute left-1/2 top-[18%] h-[420px] w-[420px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(99,102,241,0.16),transparent)]" />

      <div className="relative flex w-full max-w-[540px] flex-col items-center gap-7">
        <ExplodingLogo reduced={reducedMotion} />

        <p className="max-w-md text-center font-display display-tune text-h2 text-zinc-50 text-balance">
          From GitHub repository to <span className="text-brand-gradient">a verified HTTPS endpoint.</span>
        </p>

        <ProductFrame
          className="w-full"
          bodyClassName="p-0"
          title={
            <span className="inline-flex items-center gap-2">
              <GitBranch className="h-3.5 w-3.5 text-zinc-500" />
              demo-fastapi <span className="text-zinc-600">/</span> main
              <span className="rounded-[2px] border border-dashed border-white/15 px-1.5 py-0.5 font-pixel text-[10px] uppercase leading-none text-zinc-500">
                Example
              </span>
            </span>
          }
          meta={
            <span className={cn("inline-flex items-center gap-1.5", current.tone)}>
              <span className="relative inline-flex h-1.5 w-1.5">
                <span
                  className={cn("absolute inset-0 rounded-full bg-current opacity-60", !reducedMotion && "ac-term-pulse-dot")}
                />
                <span className="relative h-1.5 w-1.5 rounded-full bg-current" />
              </span>
              {current.label}
            </span>
          }
        >
          <div className="px-5 pb-1 pt-4">
            <PipelineStrip step={step} reduced={reducedMotion} />
          </div>
          <PipelineLog step={step} reduced={reducedMotion} />
        </ProductFrame>

        <ul className="grid w-full grid-cols-3 gap-px overflow-hidden rounded-xl border border-line bg-line-subtle [@media(max-height:860px)]:hidden">
          {PROMISES.map((item, i) => (
            <li key={item} className="corner-tick bg-canvas px-4 py-3.5">
              <span className="label-pixel">{String(i + 1).padStart(2, "0")}</span>
              <p className="mt-2.5 text-[13px] leading-snug text-zinc-400">{item}</p>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}

export default AuthBrandPanel;
