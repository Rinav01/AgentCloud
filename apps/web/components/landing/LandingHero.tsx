"use client";

import React, { useState, useRef } from "react";
import Link from "next/link";
import {
  motion,
  AnimatePresence,
  useScroll,
  useTransform,
} from "motion/react";
import {
  ArrowRight,
  Terminal,
  ShieldCheck,
  CheckCircle2,
  Sparkles,
  ExternalLink,
  Cpu,
  Layers,
  RefreshCw,
  ChevronDown,
} from "lucide-react";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";
import { ClipPathTabs, SpotlightCard, SpringCounter } from "@/components/motion";
import { BLUR_SWAP_TRANSITION, useMotionEngine } from "@/lib/motion-engine";

type FrameworkKey = "fastapi" | "nextjs" | "gofiber";

interface FrameworkPreset {
  id: FrameworkKey;
  name: string;
  lang: string;
  file: string;
  code: string;
  port: number;
  runtime: string;
  cgroupRam: string;
  cgroupPercent: number;
  subdomain: string;
}

const PRESETS: Record<FrameworkKey, FrameworkPreset> = {
  fastapi: {
    id: "fastapi",
    name: "FastAPI",
    lang: "Python",
    file: "main.py",
    code: `from fastapi import FastAPI\n\napp = FastAPI(title="AgentCloud API")\n\n@app.get("/healthz")\ndef health():\n    return {"status": "healthy", "engine": "autonomous"}\n\n@app.get("/v1/predict")\ndef inference():\n    return {"model": "agentcloud-demo-v1", "latency_ms": 14}`,
    port: 8000,
    runtime: "Python 3.12 (AST Parsed)",
    cgroupRam: "48.2 MB / 512 MB",
    cgroupPercent: 9.4,
    subdomain: "fastapi-service",
  },
  nextjs: {
    id: "nextjs",
    name: "Next.js 15",
    lang: "TypeScript",
    file: "app/api/route.ts",
    code: `import { NextResponse } from "next/server";\n\nexport const dynamic = "force-dynamic";\n\nexport async function GET() {\n  return NextResponse.json({\n    cluster: "edge-us-east",\n    status: "online",\n    cgroup_isolated: true\n  });\n}`,
    port: 3000,
    runtime: "Node.js 22 LTS (SSR)",
    cgroupRam: "84.6 MB / 512 MB",
    cgroupPercent: 16.5,
    subdomain: "edge-next-app",
  },
  gofiber: {
    id: "gofiber",
    name: "Go Fiber",
    lang: "Go",
    file: "main.go",
    code: `package main\n\nimport "github.com/gofiber/fiber/v2"\n\nfunc main() {\n    app := fiber.New()\n    app.Get("/metrics", func(c *fiber.Ctx) error {\n        return c.JSON(fiber.Map{\n            "status": "ready",\n            "threads": 4,\n        })\n    })\n    app.Listen(":8080")\n}`,
    port: 8080,
    runtime: "Go 1.23 Binary (Musl)",
    cgroupRam: "18.4 MB / 512 MB",
    cgroupPercent: 3.6,
    subdomain: "micro-fiber",
  },
};

export default function LandingHero() {
  const { reducedMotion } = useMotionEngine();
  const [activeTab, setActiveTab] = useState<FrameworkKey>("fastapi");
  const [isSimulatingFix, setIsSimulatingFix] = useState(false);
  const [fixMessage, setFixMessage] = useState<string | null>(null);
  const heroRef = useRef<HTMLElement>(null);

  const { scrollYProgress } = useScroll({
    target: heroRef,
    offset: ["start start", "end start"],
  });

  const backdropY = useTransform(scrollYProgress, [0, 1], [0, 110]);
  const backdropScale = useTransform(scrollYProgress, [0, 1], [1, 0.88]);
  const backdropOpacity = useTransform(scrollYProgress, [0, 1], [1, 0.15]);

  const preset = PRESETS[activeTab];

  const handleSimulateFix = () => {
    if (isSimulatingFix) return;
    setIsSimulatingFix(true);
    setFixMessage("AST engine detecting missing port binding...");

    setTimeout(() => {
      setFixMessage("AI SWE synthesized diff: corrected 0.0.0.0 binding");
    }, 1200);

    setTimeout(() => {
      setFixMessage("Verified smoke-test passed • SHA-256 sealed");
      setIsSimulatingFix(false);
      setTimeout(() => setFixMessage(null), 3000);
    }, 2400);
  };

  return (
    <section
      ref={heroRef}
      className="relative pt-12 pb-16 lg:pt-20 lg:pb-24"
    >
      {/* Big Pulsating Light-Tone SVG Logo in the Backdrop */}
      <motion.div
        style={{
          y: backdropY,
          scale: backdropScale,
          opacity: backdropOpacity,
        }}
        className="pointer-events-none select-none absolute inset-0 z-0 flex items-center justify-center lg:justify-start lg:pl-[18%] -top-6"
        aria-hidden="true"
      >
        <motion.div
          animate={{ scale: [0.95, 1.05, 0.95] }}
          transition={{ duration: 3.4, repeat: Infinity, ease: "easeInOut" }}
        >
          <AgentCloudLogo
            size={560}
            variant="backdrop"
            animation={isSimulatingFix ? "loading" : "backdrop"}
          />
        </motion.div>
      </motion.div>

      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 relative z-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-10 items-center">
          {/* Left Column: Headline & Value Proposition */}
          <motion.div
            initial={false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: "easeOut" }}
            className="lg:col-span-6 space-y-8 text-center lg:text-left"
          >
            {/* Solid Static Pill */}
            <div className="inline-flex items-center gap-2.5 rounded-full border border-[#272a3a] bg-[#111216] px-4 py-1.5">
              <span className="h-2 w-2 rounded-full bg-[#818cf8]" />
              <span className="font-mono text-xs font-semibold tracking-wide text-[#818cf8]">
                AUTONOMOUS CLOUD ORCHESTRATION
              </span>
              <span className="h-2 w-2 rounded-full bg-[#34d399]" />
            </div>

            {/* Solid Static Headline */}
            <div className="space-y-4">
              <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-[#fafafa] leading-[1.1]">
                Ship Any GitHub Repo{" "}
                <span className="text-[#818cf8]">
                  With Self-Healing Deploys.
                </span>
              </h1>
              <p className="text-base sm:text-lg text-zinc-300 font-normal leading-relaxed max-w-xl mx-auto lg:mx-0">
                AgentCloud checks your repo readiness, collects only your app secrets, builds in isolated sandboxes, auto-repairs failures, and keeps your service verified live.
              </p>
            </div>

            {/* Solid Static Call to Actions */}
            <div className="flex flex-col sm:flex-row items-center justify-center lg:justify-start gap-4 pt-2">
              <Link
                href="/projects/new"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#4f46e5] px-7 py-3.5 text-sm font-semibold text-white transition-colors hover:bg-[#4338ca]"
              >
                <span>Deploy your first repo</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/services"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-[#272a3a] bg-[#111216] px-6 py-3.5 text-sm font-semibold text-zinc-200 transition-colors hover:border-[#60a5fa] hover:text-white"
              >
                <span>Interactive Architecture Tour</span>
                <ExternalLink className="h-3.5 w-3.5 text-[#60a5fa]" />
              </Link>
            </div>

            {/* 30-second Guided Flow Visual */}
            <div className="relative overflow-hidden rounded-xl border border-[#22242e] bg-[#111216] p-3 text-left">
              <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 mb-2">
                7-Step Autonomous Deployment Pipeline
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-zinc-200">
                {[
                  "Connect GitHub",
                  "Select Repo",
                  "Readiness Check",
                  "Configure Secrets",
                  "Deploy",
                  "Live (2xx Verified)",
                  "Monitor & Auto-Heal",
                ].map((label, idx, arr) => (
                  <span key={label} className="inline-flex items-center gap-1.5">
                    <span className="rounded border border-zinc-800 bg-[#09090b] px-2 py-0.5 text-zinc-300">
                      {label}
                    </span>
                    {idx < arr.length - 1 && (
                      <span className="text-zinc-600">→</span>
                    )}
                  </span>
                ))}
              </div>
              {isSimulatingFix && !reducedMotion && (
                <motion.div
                  aria-hidden="true"
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 2.4, ease: "linear" }}
                  style={{ transformOrigin: "left" }}
                  className="absolute bottom-0 left-0 right-0 h-0.5 bg-indigo-400"
                />
              )}
            </div>

            {/* Quick Micro-Metrics */}
            <div className="pt-2 flex flex-wrap items-center justify-center lg:justify-start gap-y-2 gap-x-6 text-xs text-zinc-300 font-mono">
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#34d399]" />
                <span>Zero Dockerfile required</span>
              </div>
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#60a5fa]" />
                <span>512MB hard cgroup jail</span>
              </div>
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#818cf8]" />
                <span>Blue/Green zero downtime</span>
              </div>
            </div>
          </motion.div>

          {/* Right Column: Solid Architectural Sandbox Console (No Glassmorphism) */}
          <motion.div
            initial={false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: "easeOut" }}
            className="lg:col-span-6"
          >
            <SpotlightCard
              enableTilt
              maxTiltDeg={4}
              spotlightColor="rgba(129, 140, 248, 0.14)"
              className="rounded-2xl border border-[#22242e] bg-[#111216] p-5 sm:p-6 shadow-2xl"
            >
              <div className="space-y-4">
                {/* Console Header Bar */}
                <div className="flex items-center justify-between border-b border-[#22242e] pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="flex items-center gap-1.5">
                      <div className="h-2.5 w-2.5 rounded-full bg-[#818cf8]" />
                      <div className="h-2.5 w-2.5 rounded-full bg-[#60a5fa]" />
                      <div className="h-2.5 w-2.5 rounded-full bg-[#34d399]" />
                    </div>
                    <span className="font-mono text-xs text-zinc-300 font-medium pl-1">
                      orchestrator :: sandbox-live
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-[#34d399]" />
                    <span className="font-mono text-[11px] font-semibold text-[#34d399]">
                      LIVE ENCLAVE
                    </span>
                  </div>
                </div>

                {/* Framework Selector Tabs */}
                <ClipPathTabs
                  ariaLabel="Framework presets"
                  value={activeTab}
                  onChange={(k) => setActiveTab(k as FrameworkKey)}
                  className="w-full grid grid-cols-3 border-[#22242e] bg-[#09090b]"
                  activeLayerClassName="bg-[#4f46e5] text-white"
                  itemClassName="flex-1 w-full justify-center"
                  items={(Object.keys(PRESETS) as FrameworkKey[]).map((key) => ({
                    key,
                    label: PRESETS[key].name,
                  }))}
                />

                {/* Solid Code Window with Blur-Masked Swap */}
                <div className="rounded-xl border border-[#22242e] bg-[#09090b] p-3.5 font-mono text-[11px] leading-relaxed">
                  <motion.div
                    key={preset.id}
                    initial={
                      reducedMotion
                        ? { opacity: 0 }
                        : { opacity: 0, y: 4, filter: "blur(2px)" }
                    }
                    animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                    transition={BLUR_SWAP_TRANSITION}
                  >
                    <div className="flex items-center justify-between text-zinc-400 border-b border-[#181920] pb-2 mb-2.5">
                      <div className="flex items-center gap-2">
                        <Terminal className="h-3.5 w-3.5 text-[#818cf8]" />
                        <span className="text-zinc-200">{preset.file}</span>
                      </div>
                      <span className="text-[10px] text-[#60a5fa]">{preset.runtime}</span>
                    </div>
                    <pre className="text-zinc-200 overflow-x-auto whitespace-pre font-mono py-1">
                      {preset.code}
                    </pre>
                  </motion.div>
                </div>

                {/* Solid Pipeline Status Bridge */}
                <div className="rounded-xl border border-[#22242e] bg-[#09090b] p-4">
                  <div className="flex items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                        <Layers className="h-3.5 w-3.5 text-[#60a5fa]" />
                        <span>AST Ingestion</span>
                      </div>
                      <div className="font-mono text-[11px] text-[#60a5fa]">
                        <SpringCounter value={preset.port} prefix="Port " /> &bull; Clean Entrypoint
                      </div>
                    </div>

                    <div className="flex flex-col items-center justify-center shrink-0 px-3 py-1 rounded-lg border border-[#22242e] bg-[#111216]">
                      <span className="font-mono text-[10px] text-[#818cf8] font-semibold tracking-wider uppercase">
                        {isSimulatingFix ? "REPAIRING DIFF" : "SANDBOX VERIFIED"}
                      </span>
                      <span className="font-mono text-[10px] text-zinc-400 mt-0.5">
                        SHA-256 SEALED
                      </span>
                    </div>

                    <div className="space-y-1 text-right">
                      <div className="flex items-center justify-end gap-1.5 text-xs font-semibold text-zinc-200">
                        <ShieldCheck className="h-3.5 w-3.5 text-[#34d399]" />
                        <span>Edge Route</span>
                      </div>
                      <div className="font-mono text-[11px] text-[#34d399] truncate max-w-[140px]">
                        {preset.subdomain}.agentcloud.app
                      </div>
                    </div>
                  </div>

                  <AnimatePresence>
                    {fixMessage && (
                      <motion.div
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        className="mt-3 rounded-lg border border-[#818cf8] bg-[#111216] p-2 font-mono text-[11px] text-[#818cf8] flex items-center gap-2"
                      >
                        <Sparkles className="h-3.5 w-3.5 text-[#34d399] shrink-0 animate-spin" />
                        <span className="truncate">{fixMessage}</span>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Sandbox Telemetry Footer */}
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="rounded-lg border border-[#22242e] bg-[#09090b] p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-mono">
                      <span className="text-zinc-400 flex items-center gap-1">
                        <Cpu className="h-3 w-3 text-[#60a5fa]" />
                        Cgroup RAM
                      </span>
                      <span className="text-zinc-200 font-medium tabular-nums">
                        {preset.cgroupRam} (<SpringCounter value={preset.cgroupPercent} decimals={1} suffix="%" />)
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[#181920] overflow-hidden">
                      <motion.div
                        className="h-full w-full bg-[#60a5fa]"
                        style={{ transformOrigin: "left" }}
                        initial={false}
                        animate={{ scaleX: preset.cgroupPercent / 100 }}
                        transition={
                          reducedMotion
                            ? { duration: 0 }
                            : { type: "spring", stiffness: 320, damping: 30 }
                        }
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleSimulateFix}
                    disabled={isSimulatingFix}
                    className="flex items-center justify-center gap-2 rounded-lg border border-[#818cf8] bg-[#111216] px-3 py-2 text-xs font-mono font-medium text-[#818cf8] transition-[color,background-color,transform] duration-150 hover:bg-[#4f46e5] hover:text-white active:scale-[0.97] disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isSimulatingFix ? "animate-spin" : ""}`} />
                    <span>{isSimulatingFix ? "Synthesizing..." : "Simulate Auto-Fix"}</span>
                  </button>
                </div>
              </div>
            </SpotlightCard>
          </motion.div>
        </div>

        {/* Scroll Down Animation Cue */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.7, duration: 0.6 }}
          className="mt-14 flex flex-col items-center justify-center gap-2 text-zinc-400"
        >
          <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-zinc-400">
            Scroll to Explore Pipeline
          </span>
          <motion.div
            animate={{ y: [0, 6, 0] }}
            transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
            className="flex h-7 w-7 items-center justify-center rounded-full border border-[#22242e] bg-[#111216] text-[#818cf8]"
          >
            <ChevronDown className="h-4 w-4" />
          </motion.div>
        </motion.div>
      </div>
    </section>
  );
}
