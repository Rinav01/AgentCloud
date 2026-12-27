"use client";

import React, { useEffect, useRef, useState } from "react";
import { motion, useInView } from "motion/react";
import { Activity, Boxes, FileDiff } from "lucide-react";
import { ClipPathTabs, SpotlightCard } from "@/components/motion";
import { Section, SectionHeader } from "@/components/marketing/Section";
import { BLUR_SWAP_TRANSITION, useMotionEngine } from "@/lib/motion-engine";
import { cn } from "@/lib/utils";

const CARD = "card-retro corner-tick h-full rounded-2xl border border-line bg-surface p-6 sm:p-8";
const EASE_OUT = [0.23, 1, 0.32, 1] as const;

function CardHeading({
  icon: Icon,
  label,
  title,
  body,
  tone,
}: {
  icon: typeof Activity;
  label: string;
  title: string;
  body: string;
  tone: string;
}) {
  return (
    <div>
      <div className="flex items-center gap-2">
        <Icon className={cn("h-4 w-4", tone)} aria-hidden="true" />
        <span className={cn("font-pixel text-[11px] uppercase leading-none tracking-[0.02em]", tone)}>{label}</span>
      </div>
      <h3 className="mt-2 font-heading text-h3 font-semibold text-zinc-50">
        {title}
      </h3>
      <p className="mt-2 max-w-md text-[15px] leading-relaxed text-zinc-400">
        {body}
      </p>
    </div>
  );
}

function Reveal({
  children,
  className,
  delay = 0,
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
}) {
  const { reducedMotion } = useMotionEngine();
  return (
    <motion.div
      initial={reducedMotion ? false : { opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 0.5, delay, ease: EASE_OUT }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/* ── Card 1: the repair, before and after ─────────────────────────── */

function RepairCard() {
  const { reducedMotion } = useMotionEngine();
  const [fixed, setFixed] = useState(true);
  const stroke = fixed ? "#34d399" : "#818cf8";

  return (
    <SpotlightCard
      spotlightColor={
        fixed ? "rgba(52, 211, 153, 0.12)" : "rgba(129, 140, 248, 0.12)"
      }
      className={CARD}
    >
      <div className="flex h-full flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <CardHeading
            icon={FileDiff}
            label="AI repair"
            tone="text-ai"
            title="Fixes you can read"
            body="The agent tells you what broke and why, then shows the smallest diff that fixes it."
          />
          <ClipPathTabs
            ariaLabel="Build state"
            value={fixed ? "fixed" : "broken"}
            onChange={(k) => setFixed(k === "fixed")}
            className="rounded-lg border-line bg-canvas"
            activeLayerClassName={
              fixed ? "bg-success/15 text-success" : "bg-ai/15 text-ai"
            }
            items={[
              { key: "broken", label: "Before" },
              { key: "fixed", label: "After" },
            ]}
          />
        </div>

        <div className="mt-auto space-y-4 rounded-xl border border-line bg-canvas p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1 rounded-lg border border-line bg-surface p-3 text-center sm:p-4">
              <span className="block text-[11px] text-zinc-500">
                Dockerfile
              </span>
              <motion.span
                key={fixed ? "8000" : "3000"}
                initial={
                  reducedMotion
                    ? { opacity: 0 }
                    : { scale: 0.95, opacity: 0, filter: "blur(2px)" }
                }
                animate={{ scale: 1, opacity: 1, filter: "blur(0px)" }}
                transition={BLUR_SWAP_TRANSITION}
                className={cn(
                  "mt-1 block font-mono text-sm font-semibold sm:text-base",
                  fixed ? "text-success" : "text-ai",
                )}
              >
                EXPOSE {fixed ? "8000" : "3000"}
              </motion.span>
            </div>

            <div className="flex shrink-0 flex-col items-center gap-1.5">
              <motion.span
                key={fixed ? "match" : "mismatch"}
                initial={
                  reducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, y: 2, filter: "blur(2px)" }
                }
                animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                transition={BLUR_SWAP_TRANSITION}
                className={cn(
                  "rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium",
                  fixed
                    ? "border-success/50 bg-success/10 text-success"
                    : "border-ai/50 bg-ai/10 text-ai",
                )}
              >
                {fixed ? "match" : "mismatch"}
              </motion.span>
              <svg
                viewBox="0 0 96 18"
                className="h-4 w-14 overflow-visible sm:w-24"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M 4 9 Q 48 2 92 9"
                  stroke="#181920"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <motion.path
                  d="M 4 9 Q 48 2 92 9"
                  stroke={stroke}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeDasharray={fixed ? undefined : "5 5"}
                  animate={
                    reducedMotion ? undefined : { strokeDashoffset: [20, 0] }
                  }
                  transition={{
                    duration: 1.1,
                    repeat: Infinity,
                    ease: "linear",
                  }}
                />
                {!reducedMotion && (
                  <motion.circle
                    r="3"
                    fill={stroke}
                    animate={{
                      cx: [6, 90],
                      cy: [9, 6, 9],
                      opacity: [0.3, 1, 0.3],
                    }}
                    transition={{
                      duration: 1.4,
                      repeat: Infinity,
                      ease: "easeInOut",
                    }}
                  />
                )}
              </svg>
            </div>

            <div className="min-w-0 flex-1 rounded-lg border border-line bg-surface p-3 text-center sm:p-4">
              <span className="block text-[11px] text-zinc-500">
                FastAPI server
              </span>
              <span className="mt-1 block font-mono text-sm font-semibold text-info sm:text-base">
                port 8000
              </span>
            </div>
          </div>

          <div className="overflow-hidden rounded-lg border border-line bg-surface px-4 py-2.5 font-mono text-[12px]">
            <motion.div
              key={fixed ? "diff-fixed" : "diff-broken"}
              initial={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, clipPath: "inset(0 100% 0 0)" }
              }
              animate={{ opacity: 1, clipPath: "inset(0 0% 0 0)" }}
              transition={{
                duration: reducedMotion ? 0.14 : 0.28,
                ease: EASE_OUT,
              }}
              className="flex items-center justify-between gap-3"
            >
              {fixed ? (
                <>
                  <span className="truncate text-emerald-300/90">
                    + EXPOSE 8000
                  </span>
                  <span className="shrink-0 text-[11px] text-success">
                    health check passed
                  </span>
                </>
              ) : (
                <>
                  <span className="truncate text-rose-300/90">
                    − EXPOSE 3000
                  </span>
                  <span className="shrink-0 text-[11px] text-rose-400">
                    connection refused
                  </span>
                </>
              )}
            </motion.div>
          </div>
        </div>
      </div>
    </SpotlightCard>
  );
}

/* ── Card 2: sandbox limits as radial gauges ──────────────────────── */

// Example usage of a running build against its configured limits (docker-tester config).
const GAUGES = [
  { label: "CPU", limit: "1 core", pct: 42, color: "#60a5fa" },
  { label: "Memory", limit: "512 MB", pct: 31, color: "#818cf8" },
  { label: "Processes", limit: "100", pct: 18, color: "#34d399" },
];

function IsolationCard() {
  const { reducedMotion } = useMotionEngine();
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, amount: 0.4 });
  const circumference = 2 * Math.PI * 15;

  return (
    <SpotlightCard spotlightColor="rgba(96, 165, 250, 0.12)" className={CARD}>
      <div className="flex h-full flex-col gap-6">
        <CardHeading
          icon={Boxes}
          label="Sandbox"
          tone="text-info"
          title="Isolated by default"
          body="Every build gets its own container with hard limits, so one runaway app can't starve the others."
        />

        <div ref={ref} className="mt-auto grid grid-cols-3 gap-3">
          {GAUGES.map((g, i) => (
            <div
              key={g.label}
              className="flex flex-col items-center rounded-xl border border-line bg-canvas p-3 sm:p-4"
            >
              <div className="relative flex h-16 w-16 items-center justify-center">
                <svg
                  className="h-full w-full -rotate-90"
                  viewBox="0 0 36 36"
                  aria-hidden="true"
                >
                  <circle
                    cx="18"
                    cy="18"
                    r="15"
                    fill="none"
                    stroke="#181920"
                    strokeWidth="3.2"
                  />
                  <motion.circle
                    cx="18"
                    cy="18"
                    r="15"
                    fill="none"
                    stroke={g.color}
                    strokeWidth="3.2"
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    initial={{
                      strokeDashoffset: reducedMotion
                        ? circumference * (1 - g.pct / 100)
                        : circumference,
                    }}
                    animate={
                      inView
                        ? {
                            strokeDashoffset: circumference * (1 - g.pct / 100),
                          }
                        : undefined
                    }
                    transition={
                      reducedMotion
                        ? { duration: 0 }
                        : {
                            type: "spring",
                            stiffness: 120,
                            damping: 22,
                            delay: i * 0.12,
                          }
                    }
                  />
                </svg>
                <span className="absolute font-mono text-[11px] font-semibold text-zinc-100">
                  {g.pct}%
                </span>
              </div>
              <span className="mt-2 text-xs text-zinc-300">{g.label}</span>
              <span className="font-mono text-[11px] text-zinc-500">
                of {g.limit}
              </span>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between border-t border-line pt-4 text-xs text-zinc-500">
          <span>Health check timeout</span>
          <span className="font-mono text-zinc-300">30 s</span>
        </div>
      </div>
    </SpotlightCard>
  );
}

/* ── Card 3: deployment state track + health history ──────────────── */

const STATES = [
  { name: "Queued", note: "waiting for a worker" },
  { name: "Scanning", note: "stack detected" },
  { name: "Sandbox", note: "build + health check" },
  { name: "Repair", note: "fix verified" },
  { name: "Live", note: "200 OK" },
];

// Deterministic illustrative health-check history (oldest → newest).
const CHECKS = Array.from({ length: 48 }, (_, i) => (i === 29 ? "warn" : "ok"));

function LifecycleCard() {
  const { reducedMotion } = useMotionEngine();
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { amount: 0.3 });
  const [active, setActive] = useState(STATES.length - 1);
  const [paused, setPaused] = useState(false);

  // Walk through the lifecycle while the card is on screen.
  useEffect(() => {
    if (reducedMotion || paused || !inView) return;
    const id = window.setInterval(
      () => setActive((a) => (a + 1) % STATES.length),
      2800,
    );
    return () => window.clearInterval(id);
  }, [reducedMotion, paused, inView]);

  return (
    <SpotlightCard spotlightColor="rgba(52, 211, 153, 0.10)" className={CARD}>
      <div className="space-y-6">
        <CardHeading
          icon={Activity}
          label="Monitoring"
          tone="text-success"
          title="Watched from first build to long after launch"
          body="Every deployment moves through the same visible stages. Once live, it gets regular HTTP health probes and uptime tracking."
        />

        <div
          ref={ref}
          className="rounded-xl border border-line bg-canvas p-4 sm:p-5"
        >
          <div
            className="grid grid-cols-2 gap-3 sm:grid-cols-5"
            onMouseLeave={() => setPaused(false)}
          >
            {STATES.map((s, idx) => {
              const isActive = active === idx;
              const isPassed = idx <= active;
              return (
                <button
                  key={s.name}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => {
                    setActive(idx);
                    setPaused(true);
                  }}
                  className={cn(
                    "relative cursor-pointer rounded-lg border p-3.5 text-left transition-[border-color,background-color,opacity,transform] duration-200 active:scale-[0.98]",
                    isActive
                      ? "border-transparent bg-surface"
                      : isPassed
                        ? "border-line bg-surface"
                        : "border-line-subtle bg-canvas opacity-60",
                  )}
                >
                  {isActive && (
                    <motion.span
                      layoutId="lifecycle-active-ring"
                      aria-hidden="true"
                      transition={
                        reducedMotion
                          ? { duration: 0 }
                          : { type: "spring", stiffness: 420, damping: 34 }
                      }
                      className="pointer-events-none absolute inset-0 rounded-lg border border-success"
                    />
                  )}
                  <span className="relative flex items-center gap-2">
                    <span className="relative flex h-2 w-2">
                      {isActive && !reducedMotion && (
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60" />
                      )}
                      <span
                        className={cn(
                          "relative inline-flex h-2 w-2 rounded-full",
                          isPassed ? "bg-success" : "bg-zinc-700",
                        )}
                      />
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                  </span>
                  <span className="relative mt-2 block text-sm font-medium text-zinc-100">
                    {s.name}
                  </span>
                  <span className="relative mt-0.5 block text-[11px] text-zinc-500">
                    {s.note}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-5 border-t border-line-subtle pt-4">
            <div className="mb-2 flex items-center justify-between text-[11px] text-zinc-500">
              <span>Health checks, last 48</span>
              <span className="text-success">47 passing</span>
            </div>
            <div className="flex h-7 items-end gap-[3px]" aria-hidden="true">
              {CHECKS.map((c, i) => (
                <motion.span
                  key={i}
                  initial={reducedMotion ? false : { scaleY: 0.2, opacity: 0 }}
                  whileInView={{ scaleY: 1, opacity: 1 }}
                  viewport={{ once: true }}
                  transition={{
                    duration: 0.3,
                    delay: i * 0.015,
                    ease: EASE_OUT,
                  }}
                  className={cn(
                    "h-full flex-1 origin-bottom rounded-[1px]",
                    c === "ok" ? "bg-success/50" : "bg-warning",
                  )}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </SpotlightCard>
  );
}

export default function BentoIntelligence() {
  return (
    <Section divided>
      <SectionHeader
        title="Automation you can inspect"
        lede="AgentCloud does the tedious parts of deploying, and always shows you what it did."
      />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Reveal className="min-w-0 lg:col-span-7">
          <RepairCard />
        </Reveal>
        <Reveal className="min-w-0 lg:col-span-5" delay={0.1}>
          <IsolationCard />
        </Reveal>
        <Reveal className="min-w-0 lg:col-span-12" delay={0.15}>
          <LifecycleCard />
        </Reveal>
      </div>
    </Section>
  );
}
