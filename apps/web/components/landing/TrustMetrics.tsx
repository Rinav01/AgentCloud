"use client";

import React from "react";
import { motion } from "motion/react";
import { Zap, ShieldCheck, Cpu, Network } from "lucide-react";

interface MetricItem {
  icon: typeof Zap;
  value: string;
  label: string;
  desc: string;
  color: string;
}

// Strict 2 + 1 Solid Static Color Palette: Blue (#60a5fa), Indigo (#818cf8), Emerald (#34d399)
const METRICS: MetricItem[] = [
  {
    icon: Zap,
    value: "180ms",
    label: "Static AST Parse",
    desc: "Detects entrypoints and ports statically without running untrusted code on host.",
    color: "#60a5fa",
  },
  {
    icon: Cpu,
    value: "512 MB",
    label: "Hard Cgroup Cap",
    desc: "Kernel-level memory and CPU ceilings prevent runaway processes and noisy neighbors.",
    color: "#818cf8",
  },
  {
    icon: ShieldCheck,
    value: "3 Cycles",
    label: "Autonomous Self-Healing",
    desc: "AI SWE loop synthesizes minimal diffs to repair build breaks and port mismatches.",
    color: "#818cf8",
  },
  {
    icon: Network,
    value: "100%",
    label: "Tenant Network Isolation",
    desc: "Every sandbox runs inside a segregated Docker network routed through Traefik edge.",
    color: "#34d399",
  },
];

export default function TrustMetrics() {
  return (
    <motion.section
      initial={{ opacity: 0, y: 28 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.25 }}
      transition={{ duration: 0.5, ease: "easeOut" }}
      className="relative overflow-hidden rounded-3xl border border-[#22242e] bg-[#111216] p-8 sm:p-12 shadow-2xl"
    >
      <div className="mx-auto max-w-7xl">
        <div className="text-center max-w-xl mx-auto mb-10 space-y-2">
          <span className="font-mono text-xs uppercase tracking-widest text-[#818cf8] font-semibold">
            Engine Specifications
          </span>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Built for Zero-Trust Production
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {METRICS.map((m, idx) => {
            const Icon = m.icon;
            return (
              <motion.div
                key={m.label}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.4, delay: idx * 0.1, ease: "easeOut" }}
                className="rounded-2xl border border-[#22242e] bg-[#09090b] p-6 space-y-3 transition-colors hover:border-[#60a5fa]"
              >
                <div className="flex items-center justify-between">
                  <div
                    className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#22242e] bg-[#111216]"
                    style={{ color: m.color }}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: m.color }} />
                </div>
                <div>
                  <div className="font-mono text-3xl font-extrabold text-white tracking-tight">
                    {m.value}
                  </div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-zinc-300 mt-1 font-mono">
                    {m.label}
                  </div>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {m.desc}
                </p>
              </motion.div>
            );
          })}
        </div>
      </div>
    </motion.section>
  );
}
