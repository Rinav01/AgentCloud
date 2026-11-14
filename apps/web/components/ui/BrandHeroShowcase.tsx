"use client";

import { useState } from "react";
import AgentCloudLogo, { LogoAnimation } from "@/components/ui/AgentCloudLogo";
import { Sparkles, Layers, Activity, RotateCcw } from "lucide-react";

export default function BrandHeroShowcase() {
  const [mode, setMode] = useState<LogoAnimation>("ambient");
  const [scale, setScale] = useState<number>(128);

  const MODES: { id: LogoAnimation; label: string; desc: string; icon: typeof Sparkles }[] = [
    {
      id: "ambient",
      label: "Ambient Float",
      desc: "Continuous phase-staggered sinusoidal wave levitating all three diamond tiers.",
      icon: Sparkles,
    },
    {
      id: "hover",
      label: "Exploded Stack",
      desc: "Isometric accordion expansion spreading the front, middle, and back layers.",
      icon: Layers,
    },
    {
      id: "loading",
      label: "Code Trace Wave",
      desc: "Synchronized vector path tracing across the </> glyph with pulsing layer glow.",
      icon: Activity,
    },
  ];

  return (
    <div className="relative overflow-hidden rounded-3xl border border-zinc-800/90 bg-gradient-to-b from-[#121319] via-[#0c0d12] to-[#09090c] p-6 sm:p-10 shadow-2xl">
      {/* Background ambient lighting */}
      <div className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 h-72 w-96 rounded-full bg-indigo-500/10 blur-[100px]" />
      <div className="pointer-events-none absolute -bottom-24 right-1/4 h-64 w-80 rounded-full bg-sky-500/10 blur-[100px]" />

      <div className="relative z-10 grid items-center gap-8 lg:grid-cols-12">
        {/* Left: Giant Animated Logo Stage */}
        <div className="lg:col-span-6 flex flex-col items-center justify-center p-6 sm:p-10 rounded-2xl border border-zinc-800/60 bg-[#07070a]/80 shadow-inner group cursor-pointer relative overflow-hidden">
          {/* Subtle grid pattern */}
          <div className="absolute inset-0 bg-[linear-gradient(to_right,#1f2029_1px,transparent_1px),linear-gradient(to_bottom,#1f2029_1px,transparent_1px)] bg-[size:2rem_2rem] opacity-20 [mask-image:radial-gradient(ellipse_60%_60%_at_50%_50%,#000_70%,transparent_100%)] pointer-events-none" />

          {/* Size Pill */}
          <div className="absolute top-4 left-4 inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/90 px-3 py-1 font-mono text-[10px] text-zinc-400">
            <span className="h-1.5 w-1.5 rounded-full bg-indigo-400 animate-pulse" />
            <span>DISPLAY: {scale}px</span>
          </div>

          {/* Size Toggle Buttons */}
          <div className="absolute top-4 right-4 flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/90 p-0.5 font-mono text-[10px]">
            {[72, 100, 128, 160].map((s) => (
              <button
                key={s}
                onClick={(e) => {
                  e.stopPropagation();
                  setScale(s);
                }}
                className={`rounded px-2 py-0.5 transition-colors ${
                  scale === s ? "bg-indigo-600 text-white font-semibold" : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                {s}px
              </button>
            ))}
          </div>

          {/* The Large Animated Vector Logo */}
          <div className="py-8 flex items-center justify-center">
            <AgentCloudLogo size={scale} animation={mode} />
          </div>

          {/* Wordmark below the mark */}
          <div className="text-center mt-2 space-y-1">
            <div className="text-2xl font-bold tracking-tight">
              <span className="text-[#e6e4fb]">Agent</span>
              <span className="text-[#8f88fa]">Cloud</span>
            </div>
            <p className="font-mono text-[11px] font-medium tracking-[0.25em] text-zinc-400 uppercase">
              From Code to Deployed
            </p>
          </div>

          <p className="text-[11px] text-zinc-500 mt-4 text-center">
            {mode === "hover" ? "Hover cursor over box to expand accordion stack" : "Continuous GPU vector animation active"}
          </p>
        </div>

        {/* Right: Interactive Mode Controls & Architecture Insights */}
        <div className="lg:col-span-6 space-y-6">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 text-[11px] font-semibold text-indigo-300 mb-3">
              <Sparkles className="h-3 w-3" />
              <span>Interactive Brand System</span>
            </div>
            <h3 className="text-2xl sm:text-3xl font-bold tracking-tight text-white font-heading">
              Stacked Rhombus Identity.
            </h3>
            <p className="text-sm text-zinc-400 mt-2 leading-relaxed">
              Crafted as three decoupled isometric vector tiers that represent AgentCloud&apos;s pipeline layers: syntax detection, Docker sandbox runtime, and autonomous code repair.
            </p>
          </div>

          {/* Mode Selector Cards */}
          <div className="space-y-2.5">
            {MODES.map((m) => {
              const Icon = m.icon;
              const isSelected = mode === m.id;
              return (
                <button
                  key={m.id}
                  onClick={() => setMode(m.id)}
                  className={`w-full flex items-start gap-3.5 p-3.5 rounded-xl border text-left transition-all ${
                    isSelected
                      ? "border-indigo-500/60 bg-indigo-950/20 shadow-[0_0_20px_-5px_rgba(99,102,241,0.25)]"
                      : "border-zinc-800/80 bg-zinc-900/40 hover:border-zinc-700 hover:bg-zinc-900/70"
                  }`}
                >
                  <div
                    className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                      isSelected
                        ? "border-indigo-500/60 bg-indigo-500/20 text-indigo-300"
                        : "border-zinc-800 bg-zinc-900 text-zinc-400"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between">
                      <span className={`text-xs font-semibold ${isSelected ? "text-white" : "text-zinc-200"}`}>
                        {m.label}
                      </span>
                      {isSelected && (
                        <span className="text-[10px] font-mono text-indigo-400 font-medium">ACTIVE</span>
                      )}
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5 line-clamp-2 leading-relaxed">
                      {m.desc}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Specifications Grid */}
          <div className="grid grid-cols-3 gap-3 pt-2 border-t border-zinc-800/80 text-center font-mono">
            <div className="rounded-lg border border-zinc-800/60 bg-zinc-900/30 p-2.5">
              <span className="block text-[10px] text-zinc-500 uppercase tracking-wider">Format</span>
              <span className="text-xs font-bold text-zinc-200">Pure SVG</span>
            </div>
            <div className="rounded-lg border border-zinc-800/60 bg-zinc-900/30 p-2.5">
              <span className="block text-[10px] text-zinc-500 uppercase tracking-wider">Engine</span>
              <span className="text-xs font-bold text-zinc-200">CSS3 GPU</span>
            </div>
            <div className="rounded-lg border border-zinc-800/60 bg-zinc-900/30 p-2.5">
              <span className="block text-[10px] text-zinc-500 uppercase tracking-wider">Payload</span>
              <span className="text-xs font-bold text-zinc-200">&lt; 2 KB</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
