"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { motion, AnimatePresence } from "motion/react";
import {
  ArrowRight,
  ArrowUpRight,
  FolderGit2,
  Terminal,
  Sparkles,
  ShieldCheck,
} from "lucide-react";
import PublicNavbar from "@/components/layout/PublicNavbar";
import HeroTopologyGraphic from "@/components/graphics/HeroTopologyGraphic";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";
import BrandHeroShowcase from "@/components/ui/BrandHeroShowcase";

const STAGES = [
  {
    id: "scan",
    num: "01",
    title: "AST Syntax Discovery",
    caption: "Automatically detects frameworks, ports, and entrypoints without running untrusted code.",
    stat: "180ms",
    statLabel: "Static Parse",
    color: "#22d3ee",
    accentText: "text-cyan-400",
    accentBorder: "border-cyan-500/40",
    accentBg: "bg-cyan-500/10",
    icon: FolderGit2,
    href: "/features/scanner",
  },
  {
    id: "sandbox",
    num: "02",
    title: "Isolated Docker Sandbox",
    caption: "Builds and smoke-tests every commit inside a 512MB RAM cgroup-locked container.",
    stat: "512 MB",
    statLabel: "Hard Cgroup Cap",
    color: "#60a5fa",
    accentText: "text-blue-400",
    accentBorder: "border-blue-500/40",
    accentBg: "bg-blue-500/10",
    icon: Terminal,
    href: "/features/sandbox",
  },
  {
    id: "repair",
    num: "03",
    title: "Autonomous AI Repair",
    caption: "Synthesizes minimal Git diffs to fix build or port errors and re-verifies automatically.",
    stat: "3 Cycles",
    statLabel: "Self-Healing Loop",
    color: "#c084fc",
    accentText: "text-purple-400",
    accentBorder: "border-purple-500/40",
    accentBg: "bg-purple-500/10",
    icon: Sparkles,
    href: "/features/remediation",
  },
  {
    id: "ingress",
    num: "04",
    title: "SHA-256 Gate & Ingress",
    caption: "Seals the verified container digest and promotes it to Traefik edge routing with zero downtime.",
    stat: "200 OK",
    statLabel: "12ms Edge Route",
    color: "#34d399",
    accentText: "text-emerald-400",
    accentBorder: "border-emerald-500/40",
    accentBg: "bg-emerald-500/10",
    icon: ShieldCheck,
    href: "/features/gatekeeper",
  },
];

/* Bespoke Stage SVG Canvas unique to the Landing Page */
function LandingStageSvg({ stageId }: { stageId: string }) {
  if (stageId === "scan") {
    return (
      <svg viewBox="0 0 420 180" className="w-full h-44" fill="none">
        {/* Radial Radar Rings */}
        <circle cx="210" cy="90" r="72" stroke="#1e293b" strokeWidth="1" strokeDasharray="3 4" />
        <circle cx="210" cy="90" r="46" stroke="#1e293b" strokeWidth="1" />
        <motion.circle
          cx="210"
          cy="90"
          r="72"
          stroke="#22d3ee"
          strokeWidth="1.5"
          strokeDasharray="45 200"
          animate={{ rotate: 360 }}
          transition={{ duration: 6, repeat: Infinity, ease: "linear" }}
          style={{ originX: "210px", originY: "90px" }}
        />
        {/* Syntax Nodes */}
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
              stroke="#22d3ee"
              strokeWidth="1.4"
              strokeOpacity="0.45"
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
              fill="#0d1117"
              stroke="#22d3ee"
              strokeOpacity="0.6"
            />
            <text
              x={n.x}
              y={n.y + 4}
              textAnchor="middle"
              fill="#e2e8f0"
              fontSize="10"
              fontFamily="monospace"
            >
              {n.label}
            </text>
          </g>
        ))}
        <circle cx="210" cy="90" r="18" fill="#083344" stroke="#22d3ee" strokeWidth="2" />
        <text x="210" y="94" textAnchor="middle" fill="#22d3ee" fontSize="9.5" fontWeight="bold" fontFamily="monospace">
          AST
        </text>
      </svg>
    );
  }

  if (stageId === "sandbox") {
    return (
      <svg viewBox="0 0 420 180" className="w-full h-44" fill="none">
        {/* Outer Cgroup Boundary Frame */}
        <rect
          x="65"
          y="22"
          width="290"
          height="136"
          rx="16"
          stroke="#60a5fa"
          strokeWidth="1.5"
          strokeDasharray="6 4"
          fill="#0b111e"
        />
        <text x="85" y="42" fill="#60a5fa" fontSize="9.5" fontFamily="monospace">
          CGROUP_ENCLAVE // 512MB_LIMIT
        </text>
        {/* 3 Animated Container Workload Bars */}
        {[
          { y: 65, label: "pytest-worker-1", width: 170, color: "#60a5fa" },
          { y: 95, label: "uvicorn-probe", width: 140, color: "#38bdf8" },
          { y: 125, label: "tmpfs-scratch", width: 95, color: "#34d399" },
        ].map((b, i) => (
          <g key={i}>
            <text x="85" y={b.y + 9} fill="#94a3b8" fontSize="9.5" fontFamily="monospace">
              {b.label}
            </text>
            <rect x="185" y={b.y} width="150" height="10" rx="5" fill="#1e293b" />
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
        {/* Left: Failing Block */}
        <rect x="45" y="55" width="105" height="70" rx="12" fill="#1f1218" stroke="#f87171" strokeWidth="1.5" />
        <text x="97" y="85" textAnchor="middle" fill="#f87171" fontSize="10" fontWeight="bold" fontFamily="monospace">
          EXIT 124
        </text>
        <text x="97" y="103" textAnchor="middle" fill="#fca5a5" fontSize="9" fontFamily="monospace">
          - EXPOSE 3000
        </text>

        {/* Center: AI Synthesis Orb */}
        <motion.path
          d="M 150 90 L 270 90"
          stroke="#c084fc"
          strokeWidth="2.5"
          strokeDasharray="6 4"
          animate={{ strokeDashoffset: [20, 0] }}
          transition={{ duration: 1.2, repeat: Infinity, ease: "linear" }}
        />
        <circle cx="210" cy="90" r="24" fill="#2e1065" stroke="#c084fc" strokeWidth="2" />
        <text x="210" y="94" textAnchor="middle" fill="#e9d5ff" fontSize="9.5" fontWeight="bold" fontFamily="monospace">
          AI DIFF
        </text>

        {/* Right: Verified Block */}
        <rect x="270" y="55" width="105" height="70" rx="12" fill="#0c1f17" stroke="#34d399" strokeWidth="1.5" />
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
      {/* SHA-256 Shield & Edge Routing Waves */}
      <motion.circle
        cx="210"
        cy="90"
        r="58"
        stroke="#34d399"
        strokeWidth="1.2"
        strokeOpacity="0.3"
        animate={{ scale: [0.9, 1.15, 0.9], opacity: [0.4, 0.1, 0.4] }}
        transition={{ duration: 3, repeat: Infinity }}
      />
      <circle cx="210" cy="90" r="36" fill="#064e3b" stroke="#34d399" strokeWidth="2" />
      <text x="210" y="88" textAnchor="middle" fill="#ffffff" fontSize="10" fontWeight="bold" fontFamily="monospace">
        SHA-256
      </text>
      <text x="210" y="102" textAnchor="middle" fill="#34d399" fontSize="8.5" fontFamily="monospace">
        SEALED
      </text>
      {/* Outbound Edge Lines */}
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

export default function LandingIntroductionPage() {
  const [activeStage, setActiveStage] = useState(0);
  const [stagePaused, setStagePaused] = useState(false);
  const [healedMode, setHealedMode] = useState(true);
  const [activeNode, setActiveNode] = useState(4);
  const [ramTick, setRamTick] = useState(28);

  /* Subtle Animation 1: Auto-advance Pipeline Stage every 5s unless hovered/clicked */
  useEffect(() => {
    if (stagePaused) return;
    const timer = setInterval(() => {
      setActiveStage((prev) => (prev + 1) % STAGES.length);
    }, 5000);
    return () => clearInterval(timer);
  }, [stagePaused]);

  /* Subtle Animation 2: Continuous State-Machine Wave + Breathing Cgroup Gauge */
  useEffect(() => {
    const wave = setInterval(() => {
      setActiveNode((prev) => (prev + 1) % 5);
      setRamTick((prev) => (prev === 28 ? 30 : 28));
    }, 2800);
    return () => clearInterval(wave);
  }, []);

  const stage = STAGES[activeStage];

  return (
    <main className="relative min-h-screen bg-[#09090b] text-zinc-100 flex flex-col selection:bg-zinc-800 selection:text-zinc-100 overflow-x-hidden">
      {/* Subtle Ambient Lighting & Clean Coordinate Grid */}
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#18181b_1px,transparent_1px),linear-gradient(to_bottom,#18181b_1px,transparent_1px)] bg-[size:5rem_5rem] opacity-25 [mask-image:radial-gradient(ellipse_70%_50%_at_50%_0%,#000_60%,transparent_100%)]" />
        <div className="absolute -top-24 left-1/3 h-[500px] w-[600px] rounded-full bg-emerald-500/6 blur-[140px]" />
        <div className="absolute top-32 right-1/4 h-[450px] w-[500px] rounded-full bg-cyan-500/6 blur-[140px]" />
      </div>

      <PublicNavbar />

      <div className="relative z-10 mx-auto w-full max-w-[1360px] px-4 sm:px-6 lg:px-8 py-12 lg:py-20 space-y-28 lg:space-y-36">
        {/* ================================================================= */}
        {/* 1. SPACIOUS HERO WITH BESPOKE TOPOLOGY SVG                        */}
        {/* ================================================================= */}
        <motion.section
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: "easeOut" }}
          className="grid items-center gap-12 lg:grid-cols-12"
        >
          <div className="lg:col-span-6 space-y-6">
            <div className="inline-flex items-center gap-2.5 rounded-full border border-zinc-800/90 bg-[#121215]/90 px-3.5 py-1.5 text-xs text-zinc-300">
              <AgentCloudLogo size={18} animation="ambient" />
              <span className="font-mono text-[11px] tracking-wide text-zinc-300">
                AUTONOMOUS CLOUD ORCHESTRATION
              </span>
            </div>

            <h1 className="text-4xl font-bold tracking-tight text-white sm:text-5xl lg:text-[54px] lg:leading-[1.08] font-heading">
              Autonomous Cloud Deployment.
              <span className="block mt-2 text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 via-cyan-300 to-blue-400">
                Self-Healing Repositories.
              </span>
            </h1>

            <p className="max-w-lg text-base leading-relaxed text-zinc-400 font-sans">
              Connect any GitHub repository. AgentCloud scans your code, tests in isolated Docker sandboxes, auto-repairs build blockers, and ships verified containers.
            </p>

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <Link
                href="/signup"
                className="group inline-flex h-11 items-center gap-2.5 rounded-lg bg-white px-6 text-xs font-semibold text-zinc-950 transition-all hover:bg-zinc-200 shadow-[0_0_30px_-5px_rgba(255,255,255,0.35)]"
              >
                <span>Deploy Repository</span>
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </Link>

              <Link
                href="/features"
                className="inline-flex h-11 items-center gap-2 rounded-lg border border-zinc-800 bg-[#121215] px-5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-700 hover:bg-zinc-900"
              >
                <span>Explore Features</span>
              </Link>
            </div>

            {/* Live Interactive Brand Showcase Badge */}
            <div className="group rounded-xl border border-zinc-800/80 bg-[#101014]/80 p-3.5 backdrop-blur-sm flex items-center justify-between gap-4 max-w-md transition-all hover:border-indigo-500/40 hover:bg-[#13131a]">
              <div className="flex items-center gap-3">
                <AgentCloudLogo size={36} animation="ambient" />
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-white tracking-tight">AgentCloud Engine</span>
                    <span className="rounded bg-indigo-500/10 border border-indigo-500/30 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-indigo-300">
                      VECTOR LOGO
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400">
                    Ambient floating layers • Hover to expand accordion stack
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 relative">
            <HeroTopologyGraphic />
          </div>
        </motion.section>

        {/* ================================================================= */}
        {/* 1.5. INTERACTIVE BRAND LOGO & ARCHITECTURE SHOWCASE               */}
        {/* ================================================================= */}
        <motion.section
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.15 }}
          transition={{ duration: 0.5 }}
        >
          <BrandHeroShowcase />
        </motion.section>

        {/* ================================================================= */}
        {/* 2. INTERACTIVE VISUAL PIPELINE CANVAS                             */}
        {/* ================================================================= */}
        <motion.section
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.5 }}
          onMouseEnter={() => setStagePaused(true)}
          onMouseLeave={() => setStagePaused(false)}
          className="space-y-10"
        >
          <div className="text-center max-w-2xl mx-auto space-y-3">
            <span className="font-mono text-xs uppercase tracking-widest text-cyan-400">
              Interactive Pipeline
            </span>
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-white font-heading">
              Four Stages. Zero Manual Config.
            </h2>
          </div>

          {/* Interactive 4-Node Visual Selector Track */}
          <div className="relative grid grid-cols-2 lg:grid-cols-4 gap-4">
            {STAGES.map((s, idx) => {
              const Icon = s.icon;
              const isSelected = activeStage === idx;
              return (
                <button
                  key={s.id}
                  onClick={() => setActiveStage(idx)}
                  className={`group relative overflow-hidden rounded-2xl border p-5 text-left transition-all ${
                    isSelected
                      ? `${s.accentBorder} bg-[#13141a] shadow-2xl scale-[1.01]`
                      : "border-zinc-800/80 bg-[#0e0f13] hover:border-zinc-700"
                  }`}
                >
                  <div className="flex items-center justify-between mb-4">
                    <span
                      className={`flex h-10 w-10 items-center justify-center rounded-xl border transition-colors ${
                        isSelected
                          ? `${s.accentBorder} ${s.accentBg} ${s.accentText}`
                          : "border-zinc-800 bg-zinc-900 text-zinc-400"
                      }`}
                    >
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="font-mono text-xs text-zinc-500">
                      {s.num}
                    </span>
                  </div>

                  <p className="text-sm font-semibold text-white">
                    {s.title}
                  </p>
                  <div className="mt-3 flex items-baseline gap-2">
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
                      initial={{ width: "0%" }}
                      animate={{ width: "100%" }}
                      transition={{ duration: stagePaused ? 0.3 : 5, ease: "linear" }}
                      className="absolute bottom-0 left-0 h-0.5"
                      style={{ backgroundColor: s.color }}
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* Spacious Visual Stage Showcase Canvas */}
          <AnimatePresence mode="wait">
            <motion.div
              key={stage.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.25 }}
              className="rounded-3xl border border-zinc-800/90 bg-gradient-to-b from-[#121318] to-[#0b0c10] p-8 lg:p-12 shadow-2xl"
            >
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
                {/* Bespoke Stage SVG Canvas (7 Columns) */}
                <div className="lg:col-span-7 rounded-2xl border border-zinc-800/80 bg-[#09090c] p-6 sm:p-8 shadow-inner">
                  <LandingStageSvg stageId={stage.id} />
                </div>

                {/* Minimal Crisp Stage Summary (5 Columns) */}
                <div className="lg:col-span-5 space-y-5">
                  <div className="inline-flex items-center gap-2 font-mono text-xs">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: stage.color }}
                    />
                    <span className={stage.accentText}>STAGE {stage.num}</span>
                  </div>

                  <h3 className="text-2xl sm:text-3xl font-bold text-white font-heading">
                    {stage.title}
                  </h3>

                  <p className="text-sm sm:text-base text-zinc-400 leading-relaxed">
                    {stage.caption}
                  </p>

                  <div className="pt-2">
                    <Link
                      href={stage.href}
                      className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/90 px-4 py-2.5 text-xs font-medium text-zinc-200 hover:border-zinc-700 hover:text-white transition-colors"
                    >
                      <span>Open Interactive Workbench</span>
                      <ArrowUpRight className="h-4 w-4" />
                    </Link>
                  </div>
                </div>
              </div>
            </motion.div>
          </AnimatePresence>
        </motion.section>

        {/* ================================================================= */}
        {/* 3. VISUAL-FIRST BENTO GRID (GRAPHICS & INTERACTIVE WIDGETS)       */}
        {/* ================================================================= */}
        <motion.section
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.5 }}
          className="space-y-10"
        >
          <div className="text-center max-w-2xl mx-auto space-y-3">
            <span className="font-mono text-xs uppercase tracking-widest text-emerald-400">
              Built-In Intelligence
            </span>
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-white font-heading">
              Visual Telemetry. Self-Healing Builds.
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* BENTO CARD 1 (Span 7): Interactive Visual Self-Healing Switch */}
            <div className="lg:col-span-7 rounded-3xl border border-zinc-800/90 bg-[#101116] p-7 sm:p-8 flex flex-col justify-between shadow-xl">
              <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
                <div>
                  <span className="font-mono text-[11px] text-purple-400 uppercase tracking-wider">
                    Autonomous Remediation
                  </span>
                  <h3 className="text-xl font-bold text-white mt-1 font-heading">
                    One-Click Self-Healing Diffs
                  </h3>
                </div>

                {/* Interactive Before / After Pill Switch */}
                <div className="inline-flex rounded-xl border border-zinc-800 bg-[#09090c] p-1 font-mono text-xs">
                  <button
                    onClick={() => setHealedMode(false)}
                    className={`rounded-lg px-3 py-1.5 transition-all ${
                      !healedMode
                        ? "bg-red-500/20 text-red-300 border border-red-500/40 font-semibold"
                        : "text-zinc-500 hover:text-zinc-300"
                    }`}
                  >
                    Broken Build
                  </button>
                  <button
                    onClick={() => setHealedMode(true)}
                    className={`rounded-lg px-3 py-1.5 transition-all ${
                      healedMode
                        ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-semibold"
                        : "text-zinc-500 hover:text-zinc-300"
                    }`}
                  >
                    AI Healed
                  </button>
                </div>
              </div>

              {/* Visual Diagram of Port Alignment */}
              <div className="rounded-2xl border border-zinc-800 bg-[#09090c] p-6 space-y-5">
                <div className="flex items-center justify-between gap-4">
                  {/* Node A: Dockerfile */}
                  <div className="flex-1 rounded-xl border border-zinc-800 bg-[#121318] p-4 text-center">
                    <span className="font-mono text-[10px] text-zinc-500 block">
                      DOCKERFILE
                    </span>
                    <motion.span
                      key={healedMode ? "8000" : "3000"}
                      initial={{ scale: 0.9, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      className={`font-mono text-lg font-bold mt-1 block ${
                        healedMode ? "text-emerald-400" : "text-red-400"
                      }`}
                    >
                      {healedMode ? "EXPOSE 8000" : "EXPOSE 3000"}
                    </motion.span>
                  </div>

                  {/* Animated Signal Pulse Connector */}
                  <div className="flex flex-col items-center gap-1.5">
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold border ${
                        healedMode
                          ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                          : "border-red-500/40 bg-red-500/15 text-red-300"
                      }`}
                    >
                      {healedMode ? "MATCHED ✓" : "MISMATCH ×"}
                    </span>
                    <div className="relative h-0.5 w-14 sm:w-24 bg-zinc-800 overflow-hidden rounded-full">
                      <motion.div
                        key={healedMode ? "pulse-ok" : "pulse-err"}
                        initial={{ x: "-100%" }}
                        animate={{ x: "100%" }}
                        transition={{ duration: 1.4, repeat: Infinity, ease: "linear" }}
                        className={`h-full w-1/2 rounded-full ${
                          healedMode ? "bg-emerald-400" : "bg-red-500"
                        }`}
                      />
                    </div>
                  </div>

                  {/* Node B: FastAPI App */}
                  <div className="flex-1 rounded-xl border border-zinc-800 bg-[#121318] p-4 text-center">
                    <span className="font-mono text-[10px] text-zinc-500 block">
                      FASTAPI SERVER
                    </span>
                    <span className="font-mono text-lg font-bold text-cyan-400 mt-1 block">
                      PORT 8000
                    </span>
                  </div>
                </div>

                {/* Minimal 2-Line Visual Diff Strip */}
                <div className="rounded-xl border border-zinc-800/80 bg-[#0d0e12] px-4 py-3 font-mono text-xs flex items-center justify-between">
                  {healedMode ? (
                    <>
                      <span className="text-emerald-400">
                        + EXPOSE 8000 &bull; CMD [&quot;uvicorn&quot;, &quot;main:app&quot;, &quot;--port&quot;, &quot;8000&quot;]
                      </span>
                      <span className="text-zinc-500 text-[10px]">PASS (12ms)</span>
                    </>
                  ) : (
                    <>
                      <span className="text-red-400">
                        - EXPOSE 3000 &bull; Connection refused on container probe
                      </span>
                      <span className="text-red-400 text-[10px]">EXIT 124</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* BENTO CARD 2 (Span 5): Breathing Cgroup Radial Instrument Gauges */}
            <div className="lg:col-span-5 rounded-3xl border border-zinc-800/90 bg-[#101116] p-7 sm:p-8 flex flex-col justify-between shadow-xl">
              <div>
                <span className="font-mono text-[11px] text-blue-400 uppercase tracking-wider">
                  Hermetic Isolation
                </span>
                <h3 className="text-xl font-bold text-white mt-1 font-heading">
                  Kernel Cgroup Quotas
                </h3>
              </div>

              {/* 3 Visual Radial Gauges with Live Breathing Telemetry */}
              <div className="grid grid-cols-3 gap-3 my-6">
                {[
                  { label: "RAM Cap", val: "512M", pct: ramTick, color: "#60a5fa" },
                  { label: "vCPU", val: "1.0", pct: 42, color: "#22d3ee" },
                  { label: "PIDs", val: "18/100", pct: 18, color: "#34d399" },
                ].map((g, i) => (
                  <div
                    key={i}
                    className="rounded-2xl border border-zinc-800 bg-[#09090c] p-4 flex flex-col items-center justify-center"
                  >
                    <div className="relative h-16 w-16 flex items-center justify-center">
                      <svg className="h-full w-full -rotate-90" viewBox="0 0 36 36">
                        <circle
                          cx="18"
                          cy="18"
                          r="15"
                          fill="none"
                          stroke="#18181b"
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
                          animate={{ strokeDasharray: `${g.pct}, 100` }}
                          transition={{ duration: 0.8 }}
                        />
                      </svg>
                      <span className="absolute font-mono text-xs font-bold text-white">
                        {g.val}
                      </span>
                    </div>
                    <span className="mt-2 font-mono text-[11px] text-zinc-400">
                      {g.label}
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between font-mono text-xs text-zinc-400 border-t border-zinc-800/80 pt-4">
                <span>Root Filesystem</span>
                <span className="text-emerald-400 font-semibold">READ-ONLY + TMPFS</span>
              </div>
            </div>

            {/* BENTO CARD 3 (Span 12): Continuous State-Machine Wave Track */}
            <div className="lg:col-span-12 rounded-3xl border border-zinc-800/90 bg-[#101116] p-7 sm:p-8 shadow-xl space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <span className="font-mono text-[11px] text-emerald-400 uppercase tracking-wider">
                    Optimistic Concurrency Control
                  </span>
                  <h3 className="text-xl font-bold text-white mt-1 font-heading">
                    Deterministic State Machine
                  </h3>
                </div>
                <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 font-mono text-xs text-emerald-300">
                  Zero Race Conditions
                </span>
              </div>

              {/* Interactive Glowing Node Track */}
              <div className="rounded-2xl border border-zinc-800 bg-[#09090c] p-6">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
                  {[
                    { name: "QUEUED", time: "12ms", version: "v1" },
                    { name: "SCANNING", time: "180ms", version: "v2" },
                    { name: "SANDBOX", time: "1.4s", version: "v3" },
                    { name: "AI REPAIR", time: "Verified", version: "v4" },
                    { name: "RUNNING", time: "200 OK", version: "v5" },
                  ].map((n, idx) => {
                    const isActive = activeNode === idx;
                    const isPassed = idx <= activeNode;
                    return (
                      <button
                        key={n.name}
                        onClick={() => setActiveNode(idx)}
                        className={`rounded-xl border p-4 text-left transition-all ${
                          isActive
                            ? "border-emerald-500/60 bg-emerald-950/20 shadow-lg scale-[1.02]"
                            : isPassed
                            ? "border-zinc-800 bg-[#121318]"
                            : "border-zinc-800/50 bg-[#0c0d10] opacity-60"
                        }`}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <span
                            className={`h-2.5 w-2.5 rounded-full ${
                              isActive
                                ? "bg-emerald-400 animate-ping"
                                : isPassed
                                ? "bg-emerald-400"
                                : "bg-zinc-700"
                            }`}
                          />
                          <span className="font-mono text-[10px] text-zinc-500">
                            OCC {n.version}
                          </span>
                        </div>
                        <p className="font-mono text-xs font-bold text-white">
                          {n.name}
                        </p>
                        <p className="font-mono text-[11px] text-emerald-400 mt-0.5">
                          {n.time}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </motion.section>

        {/* ================================================================= */}
        {/* 4. SPACIOUS LAUNCH BANNER & MINIMAL FOOTER                        */}
        {/* ================================================================= */}
        <motion.section
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.5 }}
          className="relative rounded-3xl border border-zinc-800 bg-gradient-to-b from-[#14151c] to-[#0b0c10] p-10 lg:p-16 text-center space-y-6 shadow-2xl overflow-hidden"
        >
          <div className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 h-56 w-[450px] rounded-full bg-emerald-500/15 blur-3xl" />

          <div className="relative z-10 space-y-4 max-w-xl mx-auto">
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-white font-heading">
              Ready to ship self-healing containers?
            </h2>
            <p className="text-sm sm:text-base text-zinc-400">
              Import any GitHub repository and watch AgentCloud take it from AST scan to live production ingress.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-4 pt-3">
              <Link
                href="/signup"
                className="inline-flex h-11 items-center gap-2 rounded-lg bg-white px-6 text-xs font-semibold text-zinc-950 transition-all hover:bg-zinc-200 shadow-lg"
              >
                <span>Get Started Free</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/features"
                className="inline-flex h-11 items-center gap-2 rounded-lg border border-zinc-800 bg-[#121215] px-5 text-xs font-medium text-zinc-200 hover:border-zinc-700 hover:bg-zinc-900 transition-colors"
              >
                <span>View Features</span>
              </Link>
            </div>
          </div>
        </motion.section>

        <footer className="border-t border-zinc-800/80 pt-8 pb-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-zinc-500">
          <div className="group flex items-center gap-2.5 font-semibold text-zinc-200">
            <AgentCloudLogo size={24} animation="ambient" />
            <span>AgentCloud</span>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <Link href="/features" className="hover:text-zinc-200 transition-colors">
              Features
            </Link>
            <Link href="/features/scanner" className="hover:text-zinc-200 transition-colors">
              Pipeline Specs
            </Link>
            <Link href="/about" className="hover:text-zinc-200 transition-colors">
              Team
            </Link>
            <Link href="/projects" className="hover:text-zinc-200 transition-colors">
              Cockpit
            </Link>
          </div>
        </footer>
      </div>
    </main>
  );
}
