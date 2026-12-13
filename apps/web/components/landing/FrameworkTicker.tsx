"use client";

import React from "react";
import { motion } from "motion/react";
import { Box } from "lucide-react";

interface FrameworkItem {
  name: string;
  tag: string;
  color: string;
}

// Strict 2 + 1 Solid Static Color Palette: Indigo (#818cf8) + Blue (#60a5fa) + Emerald (#34d399)
const RUNTIMES: FrameworkItem[] = [
  { name: "FastAPI / Python", tag: "AST Detected", color: "#818cf8" },
  { name: "Next.js / TypeScript", tag: "SSR & Static", color: "#60a5fa" },
  { name: "Go / Gin & Fiber", tag: "Compiled Binary", color: "#60a5fa" },
  { name: "Rust / Axum", tag: "Memory Safe", color: "#818cf8" },
  { name: "Spring Boot / Java", tag: "JVM Enclave", color: "#818cf8" },
  { name: "Docker / OCI", tag: "Rootless Cgroup", color: "#60a5fa" },
  { name: "PostgreSQL & Redis", tag: "Isolated Network", color: "#34d399" },
];

export default function FrameworkTicker() {
  return (
    <motion.div
      initial={{ opacity: 0, y: 28 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.3 }}
      transition={{ duration: 0.5, ease: "easeOut" }}
      className="relative border-y border-[#22242e] bg-[#111216] py-6 px-4"
    >
      <div className="mx-auto max-w-7xl flex flex-col md:flex-row items-center justify-between gap-6">
        <div className="flex items-center gap-3 shrink-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#22242e] bg-[#09090b] text-[#818cf8]">
            <Box className="h-4 w-4" />
          </div>
          <div>
            <span className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-200">
              Native Stack Support
            </span>
            <span className="text-xs text-zinc-400">Zero Dockerfile configuration required</span>
          </div>
        </div>

        {/* Runtime Badges Strip with Staggered Scroll Entrance */}
        <div className="flex flex-wrap items-center justify-center md:justify-end gap-2.5">
          {RUNTIMES.map((rt, idx) => (
            <motion.div
              key={rt.name}
              initial={{ opacity: 0, y: 14 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.35, delay: idx * 0.06, ease: "easeOut" }}
              className="inline-flex items-center gap-2 rounded-lg border border-[#22242e] bg-[#09090b] px-3 py-1.5 transition-colors hover:border-[#60a5fa]"
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: rt.color }}
              />
              <span className="text-xs font-medium text-zinc-200">{rt.name}</span>
              <span className="rounded bg-[#111216] border border-[#22242e] px-1.5 py-0.5 font-mono text-[9px] text-zinc-400">
                {rt.tag}
              </span>
            </motion.div>
          ))}
        </div>
      </div>
    </motion.div>
  );
}
