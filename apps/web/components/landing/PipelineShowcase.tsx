"use client";

import React, { useEffect, useRef, useState } from "react";
import { motion, useScroll, useSpring } from "motion/react";
import { Section, SectionHeader } from "@/components/marketing/Section";
import { ProductFrame } from "@/components/marketing/ProductFrame";
import { StageDiagram } from "./StageDiagram";
import { useMotionEngine } from "@/lib/motion-engine";
import { cn } from "@/lib/utils";

export interface PipelineStep {
  id: string;
  title: string;
  body: string;
}

export const STEPS: PipelineStep[] = [
  {
    id: "detect",
    title: "Detect",
    body: "We scan your code and config to find the framework, entrypoint, port and build command, and whether the app needs a database or secrets.",
  },
  {
    id: "build",
    title: "Build in a sandbox",
    body: "Every build runs in its own container with fixed CPU, memory and process limits, then gets a real HTTP health check.",
  },
  {
    id: "repair",
    title: "Repair",
    body: "If the build or health check fails, an AI agent reads the logs and files, proposes a minimal diff, and re-tests it. Up to three attempts.",
  },
  {
    id: "live",
    title: "Go live",
    body: "Review the changes and sign off, or let it ship automatically. The exact code that passed testing goes live on HTTPS and is monitored from then on.",
  },
];

function Row({ k, v, mono = false }: { k: string; v: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-6 border-b border-line-subtle py-2.5 last:border-0">
      <dt className="text-sm text-zinc-500">{k}</dt>
      <dd className={cn("text-right text-sm text-zinc-200", mono && "font-mono text-[13px]")}>{v}</dd>
    </div>
  );
}

function TermStatusMeta({
  label,
  dotClass,
  reducedMotion,
}: {
  label: string;
  dotClass: string;
  reducedMotion: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 text-zinc-400">
      <span className="relative inline-flex h-1.5 w-1.5" aria-hidden="true">
        <span
          className={cn(
            "absolute inset-0 rounded-full opacity-60",
            dotClass,
            !reducedMotion && "ac-term-pulse-dot"
          )}
        />
        <span className={cn("relative h-1.5 w-1.5 rounded-full", dotClass)} />
      </span>
      {label}
    </span>
  );
}

function DetectVisual({ reducedMotion }: { reducedMotion: boolean }) {
  const rows: { k: string; v: React.ReactNode; mono?: boolean }[] = [
    { k: "Framework", v: "FastAPI" },
    { k: "Runtime", v: "Python 3.12" },
    { k: "Entrypoint", v: "main:app", mono: true },
    { k: "Port", v: "8000", mono: true },
    { k: "Database", v: "PostgreSQL, provisioned for you" },
    { k: "Secrets needed", v: "DATABASE_URL, SECRET_KEY", mono: true },
  ];
  return (
    <ProductFrame
      title="Detection report"
      meta={<TermStatusMeta label="parsed" dotClass="bg-info" reducedMotion={reducedMotion} />}
    >
      <dl>
        {rows.map((r, i) => (
          <motion.div
            key={r.k}
            initial={reducedMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, delay: 0.03 + i * 0.045, ease: [0.23, 1, 0.32, 1] }}
          >
            <Row k={r.k} v={r.v} mono={r.mono} />
          </motion.div>
        ))}
      </dl>
    </ProductFrame>
  );
}

function BuildVisual({ reducedMotion }: { reducedMotion: boolean }) {
  const lines: { t: string; c?: string }[] = [
    { t: "sandbox  1 CPU · 512 MB · 100 processes", c: "text-zinc-500" },
    { t: "$ pip install -r requirements.txt" },
    { t: "  Installed 23 packages in 6.1s", c: "text-zinc-500" },
    { t: "$ uvicorn main:app" },
    { t: "  Uvicorn running on http://127.0.0.1:8000", c: "text-zinc-500" },
    { t: "→ GET /healthz" },
    { t: "✕ connection refused", c: "text-rose-400" },
  ];
  return (
    <ProductFrame
      title="Sandbox build log"
      meta={<TermStatusMeta label="sandbox" dotClass="bg-rose-400" reducedMotion={reducedMotion} />}
      bodyClassName="p-0"
    >
      <pre className="overflow-x-auto px-5 py-4 font-mono text-[13px] leading-7 text-zinc-300">
        {lines.map((l, i) => {
          const isLast = i === lines.length - 1;
          return (
            <motion.div
              key={i}
              initial={reducedMotion ? false : { opacity: 0, x: -4 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.18, delay: 0.04 + i * 0.085, ease: [0.23, 1, 0.32, 1] }}
              className={l.c}
            >
              {l.t}
              {isLast && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "ml-1.5 inline-block h-[12px] w-[6px] translate-y-[2px] bg-rose-400/75",
                    !reducedMotion && "ac-term-cursor"
                  )}
                />
              )}
            </motion.div>
          );
        })}
      </pre>
    </ProductFrame>
  );
}

function RepairVisual({ reducedMotion }: { reducedMotion: boolean }) {
  const diffLines = [
    { text: '  if __name__ == "__main__":', cls: "px-5 text-zinc-500" },
    { text: '−     uvicorn.run(app, host="127.0.0.1")', cls: "bg-rose-500/[0.07] px-5 text-rose-300/90" },
    { text: '+     uvicorn.run(app, host="0.0.0.0", port=8000)', cls: "bg-emerald-500/[0.07] px-5 text-emerald-300/90" },
  ];
  return (
    <ProductFrame
      title="Proposed fix · attempt 1 of 3"
      meta={<TermStatusMeta label="patch" dotClass="bg-ai" reducedMotion={reducedMotion} />}
      bodyClassName="p-0"
    >
      <motion.div
        initial={reducedMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.18, delay: 0.03, ease: [0.23, 1, 0.32, 1] }}
        className="border-b border-line-subtle px-5 py-4"
      >
        <p className="text-sm text-zinc-300">
          <span className="text-ai">Cause:</span> the server binds to 127.0.0.1, so nothing outside
          the container can reach it.
        </p>
      </motion.div>
      <div className="overflow-x-auto font-mono text-[13px] leading-7">
        <div className="min-w-max">
          {diffLines.map((line, i) => (
            <motion.div
              key={i}
              initial={reducedMotion ? false : { opacity: 0, clipPath: "inset(0 100% 0 0)" }}
              animate={{ opacity: 1, clipPath: "inset(0 0% 0 0)" }}
              transition={{ duration: 0.24, delay: 0.12 + i * 0.08, ease: [0.23, 1, 0.32, 1] }}
              className={line.cls}
            >
              {line.text}
            </motion.div>
          ))}
        </div>
      </div>
      <motion.div
        initial={reducedMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.2, delay: 0.38, ease: [0.23, 1, 0.32, 1] }}
        className="flex items-center gap-2 border-t border-line-subtle px-5 py-3 text-sm text-zinc-400"
      >
        <span className="relative inline-flex h-1.5 w-1.5" aria-hidden="true">
          <span
            className={cn(
              "absolute inset-0 rounded-full bg-success/60",
              !reducedMotion && "ac-term-pulse-dot"
            )}
          />
          <span className="relative h-1.5 w-1.5 rounded-full bg-success" />
        </span>
        <span>
          Re-tested in sandbox: <span className="text-success">200 OK in 38 ms</span>
        </span>
      </motion.div>
    </ProductFrame>
  );
}

function LiveVisual({ reducedMotion }: { reducedMotion: boolean }) {
  const rows: { k: string; v: React.ReactNode; mono?: boolean }[] = [
    { k: "Changes", v: "1 file, +1 −1" },
    {
      k: "Health check",
      v: (
        <span className="inline-flex items-center gap-1.5 text-success">
          <span className="relative inline-flex h-1.5 w-1.5" aria-hidden="true">
            <span
              className={cn(
                "absolute inset-0 rounded-full bg-success/60",
                !reducedMotion && "ac-term-pulse-dot"
              )}
            />
            <span className="relative h-1.5 w-1.5 rounded-full bg-success" />
          </span>
          Passing
        </span>
      ),
    },
    { k: "Code hash", v: "sha256:9f2c…e41a", mono: true },
    { k: "URL", v: "demo-fastapi.apps.agentcloud.dev", mono: true },
  ];
  return (
    <ProductFrame title="Ready to deploy · sign-off">
      <dl>
        {rows.map((r, i) => (
          <motion.div
            key={r.k}
            initial={reducedMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, delay: 0.03 + i * 0.045, ease: [0.23, 1, 0.32, 1] }}
          >
            <Row k={r.k} v={r.v} mono={r.mono} />
          </motion.div>
        ))}
      </dl>
      <motion.div
        initial={reducedMotion ? false : { opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, delay: 0.24, ease: [0.23, 1, 0.32, 1] }}
        className="mt-4 flex items-center justify-between gap-4 rounded-lg border border-line-subtle bg-sunken px-4 py-3"
      >
        <span className="text-sm text-zinc-400">Deploy this exact build?</span>
        <span aria-hidden="true" className="rounded-md bg-brand px-3 py-1.5 text-xs font-medium text-white">
          Approve
        </span>
      </motion.div>
    </ProductFrame>
  );
}

const VISUALS: Record<string, (props: { reducedMotion: boolean }) => React.ReactElement> = {
  detect: DetectVisual,
  build: BuildVisual,
  repair: RepairVisual,
  live: LiveVisual,
};

export default function PipelineShowcase() {
  const { reducedMotion } = useMotionEngine();
  const [active, setActive] = useState(0);
  const stepRefs = useRef<(HTMLLIElement | null)[]>([]);
  const listRef = useRef<HTMLOListElement | null>(null);

  // Progress spine that fills as the steps scroll past.
  const { scrollYProgress } = useScroll({ target: listRef, offset: ["start 70%", "end 50%"] });
  const spine = useSpring(scrollYProgress, { stiffness: 220, damping: 30 });

  // On wide screens the visual is sticky, so advance it as each step crosses the middle of the viewport.
  useEffect(() => {
    if (typeof window === "undefined" || !("IntersectionObserver" in window)) return;
    const mq = window.matchMedia("(min-width: 1024px)");
    if (!mq.matches) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const idx = Number((entry.target as HTMLElement).dataset.index);
            if (!Number.isNaN(idx)) setActive(idx);
          }
        }
      },
      { rootMargin: "-45% 0px -45% 0px" }
    );
    stepRefs.current.forEach((el) => el && observer.observe(el));
    return () => observer.disconnect();
  }, []);

  const Visual = VISUALS[STEPS[active].id];

  return (
    <Section id="how" divided className="scroll-mt-14">
      <SectionHeader
        title="From repository to production in four steps"
        lede="Each step is visible as it happens, and nothing is deployed until it has passed a real health check in the sandbox."
      />

      <div className="grid gap-10 lg:grid-cols-12 lg:gap-16">
        <ol
          ref={listRef}
          role="tablist"
          aria-label="Deployment steps"
          aria-orientation="vertical"
          className="relative min-w-0 lg:col-span-5 lg:py-[6vh]"
        >
          <motion.span
            aria-hidden="true"
            style={{ scaleY: reducedMotion ? 1 : spine }}
            className="pointer-events-none absolute inset-y-0 left-0 hidden w-px origin-top bg-gradient-to-b from-info via-ai to-success opacity-70 lg:block"
          />
          {STEPS.map((step, i) => {
            const selected = i === active;
            return (
              <li
                key={step.id}
                ref={(el) => {
                  stepRefs.current[i] = el;
                }}
                data-index={i}
                role="presentation"
                className="lg:min-h-[22vh]"
              >
                <button
                  type="button"
                  role="tab"
                  id={`step-tab-${step.id}`}
                  aria-selected={selected}
                  aria-controls="step-panel"
                  onClick={() => setActive(i)}
                  className={cn(
                    "group flex w-full cursor-pointer gap-5 border-l py-5 pl-6 text-left transition-[border-color] duration-200",
                    selected ? "border-zinc-200" : "border-line hover:border-line-hover"
                  )}
                >
                  <span
                    className={cn(
                      "font-mono text-sm tabular-nums transition-colors duration-200",
                      selected ? "text-zinc-200" : "text-zinc-600"
                    )}
                  >
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span>
                    <span
                      className={cn(
                        "block font-heading text-h3 font-semibold transition-colors duration-200",
                        selected ? "text-zinc-50" : "text-zinc-500 group-hover:text-zinc-300"
                      )}
                    >
                      {step.title}
                    </span>
                    <span
                      className={cn(
                        "mt-2 block max-w-md text-[15px] leading-relaxed transition-colors duration-200",
                        selected ? "text-zinc-400" : "text-zinc-600"
                      )}
                    >
                      {step.body}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>

        <div className="min-w-0 lg:col-span-7">
          <div
            id="step-panel"
            role="tabpanel"
            aria-labelledby={`step-tab-${STEPS[active].id}`}
            className="lg:sticky lg:top-20"
          >
            <motion.div
              key={STEPS[active].id}
              initial={reducedMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
            >
              <div className="mb-4 rounded-xl border border-line-subtle bg-surface/60 px-4 py-3">
                <StageDiagram stageId={STEPS[active].id} className="mx-auto max-w-[460px]" />
              </div>
              <Visual reducedMotion={reducedMotion} />
            </motion.div>
          </div>
        </div>
      </div>
    </Section>
  );
}
