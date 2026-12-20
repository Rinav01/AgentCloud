"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import {
  motion,
  useScroll,
  useSpring,
} from "motion/react";
import {
  FolderGit2,
  Terminal,
  Sparkles,
  ShieldCheck,
  ArrowUpRight,
} from "lucide-react";
import { SpotlightCard } from "@/components/motion";
import { BLUR_SWAP_TRANSITION, useMotionEngine } from "@/lib/motion-engine";

export interface PipelineStage {
  id: string;
  num: string;
  title: string;
  caption: string;
  stat: string;
  statLabel: string;
  color: string;
  accentText: string;
  accentBorder: string;
  accentBg: string;
  icon: typeof FolderGit2;
  href: string;
}

// Strict 2 + 1 Solid Static Color Palette:
// Blue (#60a5fa), Indigo (#818cf8), Emerald (#34d399)
export const STAGES: PipelineStage[] = [
  {
    id: "scan",
    num: "01",
    title: "AST Syntax Discovery",
    caption:
      "Statically analyzes abstract syntax trees to auto-detect framework, ports, and entrypoints without executing untrusted code.",
    stat: "180ms",
    statLabel: "Static Parse",
    color: "#60a5fa",
    accentText: "text-[#60a5fa]",
    accentBorder: "border-[#60a5fa]",
    accentBg: "bg-[#09090b]",
    icon: FolderGit2,
    href: "/features/scanner",
  },
  {
    id: "sandbox",
    num: "02",
    title: "Isolated Docker Sandbox",
    caption:
      "Builds and smoke-tests every commit inside an isolated container enclave locked to a 512MB RAM kernel cgroup.",
    stat: "512 MB",
    statLabel: "Hard Cgroup Cap",
    color: "#818cf8",
    accentText: "text-[#818cf8]",
    accentBorder: "border-[#818cf8]",
    accentBg: "bg-[#09090b]",
    icon: Terminal,
    href: "/features/sandbox",
  },
  {
    id: "repair",
    num: "03",
    title: "Autonomous AI Repair",
    caption:
      "When runtime faults occur, our AI SWE agent synthesizes minimal Git diffs to fix ports or dependencies and re-tests autonomously.",
    stat: "3 Cycles",
    statLabel: "Self-Healing Loop",
    color: "#818cf8",
    accentText: "text-[#818cf8]",
    accentBorder: "border-[#818cf8]",
    accentBg: "bg-[#09090b]",
    icon: Sparkles,
    href: "/features/remediation",
  },
  {
    id: "ingress",
    num: "04",
    title: "SHA-256 Gate & Ingress",
    caption:
      "Cryptographically seals the verified container digest and executes a zero-downtime blue/green cutover via Traefik edge routing.",
    stat: "200 OK",
    statLabel: "12ms Edge Route",
    color: "#34d399",
    accentText: "text-[#34d399]",
    accentBorder: "border-[#34d399]",
    accentBg: "bg-[#09090b]",
    icon: ShieldCheck,
    href: "/features/gatekeeper",
  },
];

export function LandingStageSvg({ stageId }: { stageId: string }) {
  if (stageId === "scan") {
    return (
      <svg viewBox="0 0 420 180" className="w-full h-44" fill="none">
        <circle cx="210" cy="90" r="72" stroke="#22242e" strokeWidth="1" strokeDasharray="3 4" />
        <circle cx="210" cy="90" r="46" stroke="#22242e" strokeWidth="1" />
        <motion.circle
          cx="210"
          cy="90"
          r="72"
          stroke="#60a5fa"
          strokeWidth="1.5"
          strokeDasharray="45 200"
          animate={{ rotate: 360 }}
          transition={{ duration: 6, repeat: Infinity, ease: "linear" }}
          style={{ originX: "210px", originY: "90px" }}
        />
        {[
          { x: 110, y: 45, label: "pyproject.toml" },
          { x: 110, y: 135, label: "Dockerfile" },
          { x: 310, y: 45, label: "PORT: 8000" },
          { x: 310, y: 135, label: "FastAPI()" },
        ].map((n, i) => (
          <g key={i}>
            <motion.line
              x1="210"
              y1="90"
              x2={n.x}
              y2={n.y}
              stroke="#60a5fa"
              strokeWidth="1.4"
              strokeOpacity="0.55"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.8, delay: i * 0.12 }}
            />
            <rect
              x={n.x - 46}
              y={n.y - 14}
              width="92"
              height="28"
              rx="8"
              fill="#09090b"
              stroke="#60a5fa"
              strokeOpacity="0.65"
            />
            <text
              x={n.x}
              y={n.y + 4}
              textAnchor="middle"
              fill="#fafafa"
              fontSize="10"
              fontFamily="monospace"
            >
              {n.label}
            </text>
          </g>
        ))}
        <circle cx="210" cy="90" r="18" fill="#111216" stroke="#60a5fa" strokeWidth="2" />
        <text x="210" y="94" textAnchor="middle" fill="#60a5fa" fontSize="9.5" fontWeight="bold" fontFamily="monospace">
          AST
        </text>
      </svg>
    );
  }

  if (stageId === "sandbox") {
    return (
      <svg viewBox="0 0 420 180" className="w-full h-44" fill="none">
        <rect
          x="65"
          y="22"
          width="290"
          height="136"
          rx="16"
          stroke="#818cf8"
          strokeWidth="1.5"
          strokeDasharray="6 4"
          fill="#111216"
        />
        <text x="85" y="42" fill="#818cf8" fontSize="9.5" fontFamily="monospace">
          CGROUP_ENCLAVE // 512MB_LIMIT
        </text>
        {[
          { y: 65, label: "pytest-worker-1", width: 170, color: "#60a5fa" },
          { y: 95, label: "uvicorn-probe", width: 140, color: "#818cf8" },
          { y: 125, label: "tmpfs-scratch", width: 95, color: "#34d399" },
        ].map((b, i) => (
          <g key={i}>
            <text x="85" y={b.y + 9} fill="#a1a1aa" fontSize="9.5" fontFamily="monospace">
              {b.label}
            </text>
            <rect x="185" y={b.y} width="150" height="10" rx="5" fill="#181920" />
            <motion.rect
              x="185"
              y={b.y}
              height="10"
              rx="5"
              fill={b.color}
              initial={{ width: 20 }}
              animate={{ width: [b.width - 15, b.width, b.width - 15] }}
              transition={{ duration: 2.5, repeat: Infinity, delay: i * 0.3 }}
            />
          </g>
        ))}
      </svg>
    );
  }

  if (stageId === "repair") {
    return (
      <svg viewBox="0 0 420 180" className="w-full h-44" fill="none">
        <rect x="45" y="55" width="105" height="70" rx="12" fill="#111216" stroke="#60a5fa" strokeWidth="1.5" />
        <text x="97" y="85" textAnchor="middle" fill="#60a5fa" fontSize="10" fontWeight="bold" fontFamily="monospace">
          EXIT 124
        </text>
        <text x="97" y="103" textAnchor="middle" fill="#93c5fd" fontSize="9" fontFamily="monospace">
          - EXPOSE 3000
        </text>

        <motion.path
          d="M 150 90 L 270 90"
          stroke="#818cf8"
          strokeWidth="2.5"
          strokeDasharray="6 4"
          animate={{ strokeDashoffset: [20, 0] }}
          transition={{ duration: 1.2, repeat: Infinity, ease: "linear" }}
        />
        <circle cx="210" cy="90" r="24" fill="#111216" stroke="#818cf8" strokeWidth="2" />
        <text x="210" y="94" textAnchor="middle" fill="#fafafa" fontSize="9.5" fontWeight="bold" fontFamily="monospace">
          AI DIFF
        </text>

        <rect x="270" y="55" width="105" height="70" rx="12" fill="#111216" stroke="#34d399" strokeWidth="1.5" />
        <text x="322" y="85" textAnchor="middle" fill="#34d399" fontSize="10" fontWeight="bold" fontFamily="monospace">
          PASS 200
        </text>
        <text x="322" y="103" textAnchor="middle" fill="#6ee7b7" fontSize="9" fontFamily="monospace">
          + EXPOSE 8000
        </text>
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 420 180" className="w-full h-44" fill="none">
      <motion.circle
        cx="210"
        cy="90"
        r="58"
        stroke="#34d399"
        strokeWidth="1.2"
        strokeOpacity="0.4"
        animate={{ scale: [0.9, 1.15, 0.9], opacity: [0.45, 0.15, 0.45] }}
        transition={{ duration: 3, repeat: Infinity }}
      />
      <circle cx="210" cy="90" r="36" fill="#111216" stroke="#34d399" strokeWidth="2" />
      <text x="210" y="88" textAnchor="middle" fill="#fafafa" fontSize="10" fontWeight="bold" fontFamily="monospace">
        SHA-256
      </text>
      <text x="210" y="102" textAnchor="middle" fill="#34d399" fontSize="8.5" fontFamily="monospace">
        SEALED
      </text>
      <motion.line
        x1="70"
        y1="90"
        x2="174"
        y2="90"
        stroke="#34d399"
        strokeWidth="2"
        animate={{ opacity: [0.3, 1, 0.3] }}
        transition={{ duration: 1.5, repeat: Infinity }}
      />
      <motion.line
        x1="246"
        y1="90"
        x2="350"
        y2="90"
        stroke="#34d399"
        strokeWidth="2"
        animate={{ opacity: [0.3, 1, 0.3] }}
        transition={{ duration: 1.5, repeat: Infinity, delay: 0.4 }}
      />
    </svg>
  );
}

export default function PipelineShowcase() {
  const { reducedMotion } = useMotionEngine();
  const sectionRef = useRef<HTMLElement | null>(null);
  const [activeStage, setActiveStage] = useState(0);
  const [stagePaused, setStagePaused] = useState(false);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start 80%", "end 40%"],
  });
  const scrollSpineScale = useSpring(scrollYProgress, {
    stiffness: 220,
    damping: 30,
  });

  useEffect(() => {
    if (stagePaused) return;
    const timer = setInterval(() => {
      setActiveStage((prev) => (prev + 1) % STAGES.length);
    }, 5000);
    return () => clearInterval(timer);
  }, [stagePaused]);

  const currentStage = STAGES[activeStage];

  return (
    <section ref={sectionRef} className="space-y-10">
      <motion.div
        initial={{ opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.3 }}
        transition={{ duration: 0.5, ease: "easeOut" }}
        className="flex flex-col md:flex-row md:items-end justify-between gap-4"
      >
        <div>
          <span className="font-mono text-xs uppercase tracking-widest text-[#818cf8] font-semibold">
            Autonomous Pipeline
          </span>
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-white mt-1">
            4-Stage Closed-Loop Orchestration
          </h2>
        </div>
        <p className="text-sm text-zinc-400 max-w-md">
          Every Git commit runs through static AST analysis, hermetic Docker sandbox verification, and autonomous repair before entering edge ingress.
        </p>
      </motion.div>

      {/* Scroll-linked Pipeline Progress Spine */}
      <div className="relative hidden lg:block h-1 rounded-full bg-[#181920] overflow-hidden" aria-hidden="true">
        <motion.div
          className="h-full w-full rounded-full bg-gradient-to-r from-[#60a5fa] via-[#818cf8] to-[#34d399]"
          style={{
            transformOrigin: "left",
            scaleX: reducedMotion ? 1 : scrollSpineScale,
          }}
        />
      </div>

      {/* 4 Interactive Stage Selector Cards with Staggered Scroll Entrance */}
      <div
        className="grid grid-cols-2 lg:grid-cols-4 gap-4"
        onMouseEnter={() => setStagePaused(true)}
        onMouseLeave={() => setStagePaused(false)}
      >
        {STAGES.map((s, idx) => {
          const isSelected = activeStage === idx;
          const Icon = s.icon;
          return (
            <motion.button
              key={s.id}
              type="button"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.4, delay: idx * 0.08, ease: "easeOut" }}
              onClick={() => setActiveStage(idx)}
              className={`relative overflow-hidden rounded-2xl border p-5 text-left transition-colors active:scale-[0.98] cursor-pointer ${
                isSelected
                  ? "border-transparent bg-[#161722] shadow-lg"
                  : "border-[#22242e] bg-[#111216] hover:border-[#60a5fa]"
              }`}
            >
              {isSelected && (
                <motion.span
                  layoutId="pipeline-showcase-active"
                  aria-hidden="true"
                  transition={
                    reducedMotion
                      ? { duration: 0 }
                      : { type: "spring", stiffness: 420, damping: 34 }
                  }
                  className="pointer-events-none absolute inset-0 rounded-2xl border border-[#818cf8]"
                />
              )}
              <div className="relative z-10 flex items-center justify-between mb-4">
                <span
                  className={`flex h-10 w-10 items-center justify-center rounded-xl border transition-colors ${
                    isSelected
                      ? `${s.accentBorder} ${s.accentBg} ${s.accentText}`
                      : "border-[#22242e] bg-[#09090b] text-zinc-400"
                  }`}
                >
                  <Icon className="h-5 w-5" />
                </span>
                <span className="font-mono text-xs text-zinc-500 font-semibold">
                  {s.num}
                </span>
              </div>

              <p className="relative z-10 text-sm font-semibold text-white">
                {s.title}
              </p>
              <div className="relative z-10 mt-3 flex items-baseline gap-2">
                <span className={`font-mono text-lg font-bold ${s.accentText}`}>
                  {s.stat}
                </span>
                <span className="font-mono text-[11px] text-zinc-500">
                  {s.statLabel}
                </span>
              </div>

              {isSelected && (
                <motion.div
                  key={`progress-${s.id}`}
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: stagePaused || reducedMotion ? 0.2 : 5, ease: "linear" }}
                  style={{ transformOrigin: "left", backgroundColor: s.color }}
                  className="absolute bottom-0 left-0 right-0 h-0.5"
                />
              )}
            </motion.button>
          );
        })}
      </div>

      {/* Visual Stage Showcase Canvas (Solid Matte Surface) */}
      <motion.div
        initial={{ opacity: 0, y: 28 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.2 }}
        transition={{ duration: 0.5, ease: "easeOut" }}
      >
        <motion.div
          key={currentStage.id}
          initial={
            reducedMotion
              ? { opacity: 0 }
              : { opacity: 0, y: 8, filter: "blur(3px)" }
          }
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          transition={BLUR_SWAP_TRANSITION}
        >
          <SpotlightCard
            spotlightColor={`${currentStage.color}22`}
            className="rounded-3xl border border-[#22242e] bg-[#111216] p-6 sm:p-10 lg:p-12 shadow-2xl"
          >
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
              {/* Bespoke Stage SVG Canvas (7 Columns) */}
              <div className="lg:col-span-7 rounded-2xl border border-[#22242e] bg-[#09090b] p-6 sm:p-8 shadow-inner">
                <LandingStageSvg stageId={currentStage.id} />
              </div>

              {/* Stage Summary (5 Columns) */}
              <div className="lg:col-span-5 space-y-5">
                <div className="inline-flex items-center gap-2 font-mono text-xs">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: currentStage.color }}
                  />
                  <span className={currentStage.accentText}>STAGE {currentStage.num}</span>
                </div>

                <h3 className="text-2xl sm:text-3xl font-bold text-white">
                  {currentStage.title}
                </h3>

                <p className="text-sm sm:text-base text-zinc-400 leading-relaxed">
                  {currentStage.caption}
                </p>

                <div className="pt-2">
                  <Link
                    href={currentStage.href}
                    className="inline-flex items-center gap-2 rounded-lg border border-[#272a3a] bg-[#09090b] px-4 py-2.5 text-xs font-medium text-zinc-200 hover:border-[#818cf8] hover:text-white transition-colors"
                  >
                    <span>Open Interactive Workbench</span>
                    <ArrowUpRight className="h-4 w-4" />
                  </Link>
                </div>
              </div>
            </div>
          </SpotlightCard>
        </motion.div>
      </motion.div>
    </section>
  );
}
