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

function DetectVisual() {
  return (
    <ProductFrame title="Detection report">
      <dl>
        <Row k="Framework" v="FastAPI" />
        <Row k="Runtime" v="Python 3.12" />
        <Row k="Entrypoint" v="main:app" mono />
        <Row k="Port" v="8000" mono />
        <Row k="Database" v="PostgreSQL, provisioned for you" />
        <Row k="Secrets needed" v="DATABASE_URL, SECRET_KEY" mono />
      </dl>
    </ProductFrame>
  );
}

function BuildVisual() {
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
    <ProductFrame title="Sandbox build log" bodyClassName="p-0">
      <pre className="overflow-x-auto px-5 py-4 font-mono text-[13px] leading-7 text-zinc-300">
        {lines.map((l, i) => (
          <div key={i} className={l.c}>
            {l.t}
          </div>
        ))}
      </pre>
    </ProductFrame>
  );
}

function RepairVisual() {
  return (
    <ProductFrame title="Proposed fix · attempt 1 of 3" bodyClassName="p-0">
      <div className="border-b border-line-subtle px-5 py-4">
        <p className="text-sm text-zinc-300">
          <span className="text-ai">Cause:</span> the server binds to 127.0.0.1, so nothing outside
          the container can reach it.
        </p>
      </div>
      <div className="overflow-x-auto font-mono text-[13px] leading-7">
        <div className="min-w-max">
          <div className="px-5 text-zinc-500">  if __name__ == &quot;__main__&quot;:</div>
          <div className="bg-rose-500/[0.07] px-5 text-rose-300/90">−     uvicorn.run(app, host=&quot;127.0.0.1&quot;)</div>
          <div className="bg-emerald-500/[0.07] px-5 text-emerald-300/90">+     uvicorn.run(app, host=&quot;0.0.0.0&quot;, port=8000)</div>
        </div>
      </div>
      <div className="border-t border-line-subtle px-5 py-3 text-sm text-zinc-400">
        Re-tested in sandbox: <span className="text-success">200 OK in 38 ms</span>
      </div>
    </ProductFrame>
  );
}

function LiveVisual() {
  return (
    <ProductFrame title="Ready to deploy · sign-off">
      <dl>
        <Row k="Changes" v="1 file, +1 −1" />
        <Row k="Health check" v={<span className="text-success">Passing</span>} />
        <Row k="Code hash" v="sha256:9f2c…e41a" mono />
        <Row k="URL" v="demo-fastapi.apps.agentcloud.dev" mono />
      </dl>
      <div className="mt-4 flex items-center justify-between gap-4 rounded-lg border border-line-subtle bg-sunken px-4 py-3">
        <span className="text-sm text-zinc-400">Deploy this exact build?</span>
        <span aria-hidden="true" className="rounded-md bg-brand px-3 py-1.5 text-xs font-medium text-white">
          Approve
        </span>
      </div>
    </ProductFrame>
  );
}

const VISUALS: Record<string, () => React.ReactElement> = {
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
    <Section id="how" data-scene-pose="how" divided className="scroll-mt-14">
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
              <Visual />
            </motion.div>
          </div>
        </div>
      </div>
    </Section>
  );
}
