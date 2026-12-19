"use client";

import React, { useRef } from "react";
import { motion, useScroll, useTransform } from "motion/react";
import { ArrowRight, Check, GitBranch, Wrench, X } from "lucide-react";
import HeroLogo3D from "./hero3d/HeroLogo3D";
import { ButtonLink } from "@/components/ui/Button";
import { AnnouncementPill } from "@/components/marketing/AnnouncementPill";
import { ProductFrame } from "@/components/marketing/ProductFrame";
import { CONTAINER } from "@/components/marketing/Section";
import { useMotionEngine } from "@/lib/motion-engine";
import { cn } from "@/lib/utils";

type Tone = "neutral" | "error" | "ai" | "success";

interface TimelineEvent {
  time: string;
  tone: Tone;
  text: React.ReactNode;
  detail?: React.ReactNode;
}

const TONE_STYLES: Record<Tone, { dot: string; icon: React.ReactNode }> = {
  neutral: { dot: "border-line bg-elevated text-zinc-400", icon: <Check className="h-3 w-3" /> },
  error: { dot: "border-rose-500/40 bg-rose-500/10 text-rose-400", icon: <X className="h-3 w-3" /> },
  ai: { dot: "border-ai/40 bg-ai/10 text-ai", icon: <Wrench className="h-3 w-3" /> },
  success: { dot: "border-success/40 bg-success/10 text-success", icon: <Check className="h-3 w-3" /> },
};

const EVENTS: TimelineEvent[] = [
  {
    time: "0:02",
    tone: "neutral",
    text: (
      <>
        Cloned <span className="text-zinc-100">agentcloud/demo-fastapi</span> at{" "}
        <span className="font-mono text-zinc-300">a1c9e03</span>
      </>
    ),
  },
  {
    time: "0:04",
    tone: "neutral",
    text: "Detected FastAPI on Python 3.12, listening on port 8000",
  },
  {
    time: "0:41",
    tone: "error",
    text: "Health check failed: connection refused on :8000",
  },
  {
    time: "0:58",
    tone: "ai",
    text: "Agent found the cause and proposed a one-line fix",
    detail: (
      <div className="mt-2.5 overflow-hidden rounded-md border border-line-subtle bg-sunken font-mono text-[12px] leading-6">
        <div className="border-b border-line-subtle px-3 py-1 text-[11px] text-zinc-500">main.py</div>
        <div className="overflow-x-auto whitespace-pre">
          <div className="min-w-max">
            <div className="bg-rose-500/[0.07] px-3 text-rose-300/90">
              <span className="select-none text-rose-400/60">− </span>uvicorn.run(app, host=&quot;127.0.0.1&quot;)
            </div>
            <div className="bg-emerald-500/[0.07] px-3 text-emerald-300/90">
              <span className="select-none text-emerald-400/60">+ </span>uvicorn.run(app, host=&quot;0.0.0.0&quot;, port=8000)
            </div>
          </div>
        </div>
      </div>
    ),
  },
  {
    time: "1:12",
    tone: "success",
    text: "Rebuilt and re-tested in the sandbox: 200 OK",
  },
  {
    time: "1:13",
    tone: "success",
    text: (
      <>
        Live at <span className="font-mono text-zinc-100">demo-fastapi.apps.agentcloud.dev</span>
      </>
    ),
  },
];

export default function LandingHero() {
  const { reducedMotion } = useMotionEngine();
  const heroRef = useRef<HTMLElement>(null);

  // The brand mark drifts down and fades as the hero scrolls away.
  const { scrollYProgress } = useScroll({ target: heroRef, offset: ["start start", "end start"] });
  const backdropY = useTransform(scrollYProgress, [0, 1], [0, 110]);
  const backdropScale = useTransform(scrollYProgress, [0, 1], [1, 0.88]);
  const backdropOpacity = useTransform(scrollYProgress, [0, 1], [1, 0.15]);

  return (
    <section ref={heroRef} data-scene-pose="hero" className="relative overflow-hidden pb-20 pt-16 sm:pb-28 sm:pt-24">
      {/* AgentCloud mark: the 2D pulsing logo here; with WebGL a page-wide 3D version takes over */}
      <motion.div
        aria-hidden="true"
        style={reducedMotion ? undefined : { y: backdropY, scale: backdropScale, opacity: backdropOpacity }}
        className="pointer-events-none absolute inset-0 flex select-none items-center justify-center lg:justify-start lg:pl-[18%]"
      >
        <HeroLogo3D className="aspect-square w-[560px] max-w-[90vw]" />
      </motion.div>

      <div className={cn(CONTAINER, "relative grid items-center gap-14 lg:grid-cols-12 lg:gap-12")}>
        <div className="min-w-0 lg:col-span-6">
          <AnnouncementPill href="/features/remediation" className="mb-7">
            The repair agent now remembers past fixes
          </AnnouncementPill>
          <h1 className="font-heading text-h1 font-semibold text-zinc-50 text-balance sm:text-display">
            Deploy from GitHub. Let the agent fix what breaks.
          </h1>
          <p className="mt-6 max-w-lg text-lg leading-relaxed text-zinc-400 text-pretty">
            AgentCloud detects your stack and builds it in an isolated sandbox. When a build
            fails, an AI agent finds the cause and proposes a fix you can review. You end up with
            a verified HTTPS endpoint.
          </p>

          <div className="mt-9 flex flex-col gap-3 sm:flex-row">
            <ButtonLink
              href="/projects/new"
              size="xl"
              rightIcon={<ArrowRight className="h-4 w-4" />}
            >
              Deploy a repository
            </ButtonLink>
            <ButtonLink href="#how" variant="secondary" size="xl">
              See how it works
            </ButtonLink>
          </div>

          <ol className="mt-9 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-zinc-500" aria-label="How to start">
            {["Install the GitHub app", "Pick a repo", "Go live"].map((step, i) => (
              <li key={step} className="flex items-center gap-3">
                {i > 0 && <span aria-hidden="true" className="h-px w-5 bg-line-hover" />}
                <span className="flex items-center gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full border border-line font-mono text-[11px] text-zinc-400">
                    {i + 1}
                  </span>
                  {step}
                </span>
              </li>
            ))}
          </ol>
        </div>

        <div className="min-w-0 lg:col-span-6">
          <ProductFrame
            title={
              <span className="inline-flex items-center gap-2">
                <GitBranch className="h-3.5 w-3.5 text-zinc-500" aria-hidden="true" />
                demo-fastapi <span className="text-zinc-600">/</span> main
              </span>
            }
            meta={
              <span className="inline-flex items-center gap-1.5 text-success">
                <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
                Live
              </span>
            }
            bodyClassName="p-0"
          >
            <ol className="relative px-5 py-5 sm:px-6" aria-label="Example deployment timeline">
              {/* Vertical rail */}
              <span
                aria-hidden="true"
                className="absolute bottom-8 left-[33px] top-8 w-px bg-line-subtle sm:left-[37px]"
              />
              {EVENTS.map((event, i) => {
                const tone = TONE_STYLES[event.tone];
                return (
                  <motion.li
                    key={i}
                    initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.28, delay: 0.25 + i * 0.14, ease: [0.23, 1, 0.32, 1] }}
                    className="relative flex gap-4 py-2"
                  >
                    <span
                      className={cn(
                        "relative z-10 mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
                        tone.dot
                      )}
                      aria-hidden="true"
                    >
                      {tone.icon}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-4">
                        <p className="text-sm leading-relaxed text-zinc-400">{event.text}</p>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-600">
                          {event.time}
                        </span>
                      </div>
                      {event.detail}
                    </div>
                  </motion.li>
                );
              })}
            </ol>
          </ProductFrame>
        </div>
      </div>
    </section>
  );
}
