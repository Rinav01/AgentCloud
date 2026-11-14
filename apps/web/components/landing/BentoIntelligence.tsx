"use client";

import React, { useState, useEffect } from "react";
import { motion } from "motion/react";
import { Wrench, Shield, Activity } from "lucide-react";

// Strict 2 + 1 Solid Static Color Palette:
// Indigo (#818cf8) + Blue (#60a5fa) [2 harmonious] | Emerald (#34d399) [1 contrasting]
export default function BentoIntelligence() {
  const [healedMode, setHealedMode] = useState(true);
  const [activeNode, setActiveNode] = useState(4);
  const [ramTick, setRamTick] = useState(28);

  useEffect(() => {
    const wave = setInterval(() => {
      setActiveNode((prev) => (prev + 1) % 5);
      setRamTick((prev) => (prev === 28 ? 31 : 28));
    }, 2800);
    return () => clearInterval(wave);
  }, []);

  return (
    <section className="space-y-10">
      <motion.div
        initial={{ opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.3 }}
        transition={{ duration: 0.5, ease: "easeOut" }}
        className="text-center max-w-2xl mx-auto space-y-3"
      >
        <span className="font-mono text-xs uppercase tracking-widest text-[#34d399] font-semibold">
          Built-In Intelligence
        </span>
        <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">
          Visual Telemetry. Self-Healing Builds.
        </h2>
        <p className="text-sm text-zinc-400">
          Autonomous agents diagnose failing smoke tests in isolated sandboxes and apply synthesized diffs in seconds.
        </p>
      </motion.div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* BENTO CARD 1 (Span 7): Interactive Visual Self-Healing Switch */}
        <motion.div
          initial={{ opacity: 0, y: 32 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.5, ease: "easeOut" }}
          className="lg:col-span-7 rounded-3xl border border-[#22242e] bg-[#111216] p-6 sm:p-8 flex flex-col justify-between shadow-xl"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
            <div>
              <div className="flex items-center gap-2">
                <Wrench className="h-4 w-4 text-[#818cf8]" />
                <span className="font-mono text-[11px] text-[#818cf8] uppercase tracking-wider font-semibold">
                  Autonomous Remediation
                </span>
              </div>
              <h3 className="text-xl font-bold text-white mt-1">
                One-Click Self-Healing Diffs
              </h3>
            </div>

            {/* Interactive Before / After Pill Switch */}
            <div className="inline-flex rounded-xl border border-[#22242e] bg-[#09090b] p-1 font-mono text-xs">
              <button
                onClick={() => setHealedMode(false)}
                className={`rounded-lg px-3 py-1.5 transition-all ${
                  !healedMode
                    ? "bg-[#1e2235] text-[#60a5fa] border border-[#60a5fa] font-semibold"
                    : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                Broken Build
              </button>
              <button
                onClick={() => setHealedMode(true)}
                className={`rounded-lg px-3 py-1.5 transition-all ${
                  healedMode
                    ? "bg-[#0d241c] text-[#34d399] border border-[#34d399] font-semibold"
                    : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                AI Healed
              </button>
            </div>
          </div>

          {/* Visual Diagram of Port Alignment */}
          <div className="rounded-2xl border border-[#22242e] bg-[#09090b] p-6 space-y-5">
            <div className="flex items-center justify-between gap-4">
              {/* Node A: Dockerfile */}
              <div className="flex-1 rounded-xl border border-[#22242e] bg-[#111216] p-4 text-center">
                <span className="font-mono text-[10px] text-zinc-500 block">
                  DOCKERFILE
                </span>
                <motion.span
                  key={healedMode ? "8000" : "3000"}
                  initial={{ scale: 0.9, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  className={`font-mono text-lg font-bold mt-1 block ${
                    healedMode ? "text-[#34d399]" : "text-[#818cf8]"
                  }`}
                >
                  {healedMode ? "EXPOSE 8000" : "EXPOSE 3000"}
                </motion.span>
              </div>

              {/* Animated Signal Pulse Connector */}
              <div className="flex flex-col items-center gap-1.5 shrink-0">
                <span
                  className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold border ${
                    healedMode
                      ? "border-[#34d399] bg-[#0d241c] text-[#34d399]"
                      : "border-[#818cf8] bg-[#1e1f33] text-[#818cf8]"
                  }`}
                >
                  {healedMode ? "MATCHED ✓" : "MISMATCH ×"}
                </span>
                <div className="relative h-0.5 w-14 sm:w-24 bg-[#181920] overflow-hidden rounded-full">
                  <motion.div
                    key={healedMode ? "pulse-ok" : "pulse-err"}
                    initial={{ x: "-100%" }}
                    animate={{ x: "100%" }}
                    transition={{ duration: 1.4, repeat: Infinity, ease: "linear" }}
                    className={`h-full w-1/2 rounded-full ${
                      healedMode ? "bg-[#34d399]" : "bg-[#818cf8]"
                    }`}
                  />
                </div>
              </div>

              {/* Node B: FastAPI App */}
              <div className="flex-1 rounded-xl border border-[#22242e] bg-[#111216] p-4 text-center">
                <span className="font-mono text-[10px] text-zinc-500 block">
                  FASTAPI SERVER
                </span>
                <span className="font-mono text-lg font-bold text-[#60a5fa] mt-1 block">
                  PORT 8000
                </span>
              </div>
            </div>

            {/* Minimal 2-Line Visual Diff Strip */}
            <div className="rounded-xl border border-[#22242e] bg-[#111216] px-4 py-3 font-mono text-xs flex items-center justify-between">
              {healedMode ? (
                <>
                  <span className="text-[#34d399] font-medium truncate pr-2">
                    + EXPOSE 8000 &bull; CMD [&quot;uvicorn&quot;, &quot;main:app&quot;, &quot;--port&quot;, &quot;8000&quot;]
                  </span>
                  <span className="text-zinc-500 text-[10px] shrink-0">PASS (12ms)</span>
                </>
              ) : (
                <>
                  <span className="text-[#818cf8] font-medium truncate pr-2">
                    - EXPOSE 3000 &bull; Connection refused on container probe
                  </span>
                  <span className="text-[#818cf8] text-[10px] shrink-0">EXIT 124</span>
                </>
              )}
            </div>
          </div>
        </motion.div>

        {/* BENTO CARD 2 (Span 5): Breathing Cgroup Radial Instrument Gauges */}
        <motion.div
          initial={{ opacity: 0, y: 32 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.5, delay: 0.12, ease: "easeOut" }}
          className="lg:col-span-5 rounded-3xl border border-[#22242e] bg-[#111216] p-6 sm:p-8 flex flex-col justify-between shadow-xl"
        >
          <div>
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-[#60a5fa]" />
              <span className="font-mono text-[11px] text-[#60a5fa] uppercase tracking-wider font-semibold">
                Hermetic Isolation
              </span>
            </div>
            <h3 className="text-xl font-bold text-white mt-1">
              Kernel Cgroup Quotas
            </h3>
          </div>

          {/* 3 Visual Radial Gauges (Exact 2+1 Solid Palette) */}
          <div className="grid grid-cols-3 gap-3 my-6">
            {[
              { label: "RAM Cap", val: "512M", pct: ramTick, color: "#60a5fa" },
              { label: "vCPU", val: "1.0", pct: 42, color: "#818cf8" },
              { label: "PIDs", val: "18/100", pct: 18, color: "#34d399" },
            ].map((g, i) => (
              <div
                key={i}
                className="rounded-2xl border border-[#22242e] bg-[#09090b] p-4 flex flex-col items-center justify-center"
              >
                <div className="relative h-16 w-16 flex items-center justify-center">
                  <svg className="h-full w-full -rotate-90" viewBox="0 0 36 36">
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

          <div className="flex items-center justify-between font-mono text-xs text-zinc-400 border-t border-[#22242e] pt-4">
            <span>Root Filesystem</span>
            <span className="text-[#34d399] font-semibold">READ-ONLY + TMPFS</span>
          </div>
        </motion.div>

        {/* BENTO CARD 3 (Span 12): Continuous State-Machine Wave Track */}
        <motion.div
          initial={{ opacity: 0, y: 32 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.5, delay: 0.2, ease: "easeOut" }}
          className="lg:col-span-12 rounded-3xl border border-[#22242e] bg-[#111216] p-6 sm:p-8 shadow-xl space-y-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-[#34d399]" />
                <span className="font-mono text-[11px] text-[#34d399] uppercase tracking-wider font-semibold">
                  Optimistic Concurrency Control
                </span>
              </div>
              <h3 className="text-xl font-bold text-white mt-1">
                Deterministic State Machine
              </h3>
            </div>
            <span className="rounded-full border border-[#34d399] bg-[#0d241c] px-3 py-1 font-mono text-xs text-[#34d399]">
              Zero Race Conditions
            </span>
          </div>

          {/* Interactive Glowing Node Track */}
          <div className="rounded-2xl border border-[#22242e] bg-[#09090b] p-6">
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
                        ? "border-[#34d399] bg-[#111216] shadow-lg scale-[1.02]"
                        : isPassed
                        ? "border-[#22242e] bg-[#111216]"
                        : "border-[#181920] bg-[#09090b] opacity-60"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span
                        className={`h-2.5 w-2.5 rounded-full ${
                          isActive
                            ? "bg-[#34d399] animate-ping"
                            : isPassed
                            ? "bg-[#34d399]"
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
                    <p className="font-mono text-[11px] text-[#34d399] mt-0.5">
                      {n.time}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
