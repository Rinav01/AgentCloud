"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { motion, AnimatePresence } from "motion/react";
import { Terminal, GitCommit, CheckCircle2, RotateCw, ExternalLink } from "lucide-react";
import StatusBadge from "@/components/ui/StatusBadge";

interface StageItem {
  id: string;
  step: string;
  label: string;
  status: string;
  color: string;
  accent: string;
  href: string;
}

interface LogLine {
  id: string;
  time: string;
  level: "INFO" | "PATCH" | "PASS" | "LIVE";
  text: string;
}

const STAGES: StageItem[] = [
  {
    id: "scan",
    step: "1. SCAN",
    label: "✓ Ready",
    status: "AstParsed",
    color: "text-emerald-400",
    accent: "group-hover:text-blue-400",
    href: "/features/scanner",
  },
  {
    id: "sandbox",
    step: "2. SANDBOX",
    label: "✓ 24 Passed",
    status: "Isolated",
    color: "text-emerald-400",
    accent: "group-hover:text-blue-400",
    href: "/features/sandbox",
  },
  {
    id: "patch",
    step: "3. AI PATCH",
    label: "+18 / -2",
    status: "Verified",
    color: "text-indigo-400",
    accent: "group-hover:text-indigo-400",
    href: "/features/remediation",
  },
  {
    id: "ingress",
    step: "4. INGRESS",
    label: "200 OK (12ms)",
    status: "Production",
    color: "text-emerald-400",
    accent: "group-hover:text-emerald-400",
    href: "/features/gatekeeper",
  },
];

const INITIAL_LOGS: LogLine[] = [
  { id: "1", time: "14:02:18", level: "INFO", text: "Detected FastAPI on Python 3.12, needs PostgreSQL" },
  { id: "2", time: "14:02:21", level: "PATCH", text: "Agent patched host binding: 127.0.0.1 → 0.0.0.0" },
  { id: "3", time: "14:02:26", level: "PASS", text: "Sandbox health check passed on :8000 (200 OK)" },
  { id: "4", time: "14:02:29", level: "LIVE", text: "Released code hash sha256:7f83b165 over HTTPS" },
];

export default function InteractiveConsolePreview() {
  const [activeStageIndex, setActiveStageIndex] = useState(3);
  const [logs, setLogs] = useState<LogLine[]>(INITIAL_LOGS);
  const [isSimulating, setIsSimulating] = useState(false);

  // Periodic subtle pipeline tick to bring the console to life
  useEffect(() => {
    const timer = setInterval(() => {
      setActiveStageIndex((prev) => (prev + 1) % 4);
    }, 4500);
    return () => clearInterval(timer);
  }, []);

  const handleRerun = () => {
    setIsSimulating(true);
    setActiveStageIndex(0);
    const now = new Date();
    const ts = now.toTimeString().split(" ")[0];

    setTimeout(() => setActiveStageIndex(1), 1000);
    setTimeout(() => setActiveStageIndex(2), 2200);
    setTimeout(() => {
      setActiveStageIndex(3);
      setIsSimulating(false);
      setLogs((prev) => [
        ...prev.slice(-3),
        {
          id: String(Date.now()),
          time: ts,
          level: "LIVE",
          text: `Re-verified code hash sha256:${Math.random().toString(16).slice(2, 10)}`,
        },
      ]);
    }, 3600);
  };

  return (
    <div className="relative overflow-hidden rounded-xl border border-zinc-800 bg-surface shadow-2xl transition-[color,background-color,border-color,opacity,transform,box-shadow]">
      {/* Top Console Titlebar */}
      <div className="flex items-center justify-between gap-3 border-b border-zinc-800/90 bg-sidebar px-4 py-3 text-xs">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href="/projects"
            title="Open project cockpit"
            className="group flex min-w-0 items-center gap-2 font-mono text-zinc-300 transition-colors hover:text-white"
          >
            <div className="flex h-5 w-5 items-center justify-center rounded border border-zinc-700 bg-zinc-900 text-zinc-400 group-hover:border-blue-500/50 group-hover:text-blue-400">
              <Terminal className="h-3 w-3" />
            </div>
            <span className="truncate font-semibold text-zinc-200 group-hover:underline">
              agentcloud/fastapi-gateway
            </span>
            <span className="hidden shrink-0 items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[11px] text-zinc-400 xl:inline-flex">
              <GitCommit className="h-2.5 w-2.5" />
              e4b819f
            </span>
          </Link>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <button
            type="button"
            onClick={handleRerun}
            disabled={isSimulating}
            className="hidden items-center gap-1.5 whitespace-nowrap rounded border border-zinc-800 bg-zinc-900/80 px-2 py-1 font-mono text-[11px] text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200 sm:inline-flex disabled:opacity-50"
            title="Replay the example run"
          >
            <RotateCw className={`h-2.5 w-2.5 ${isSimulating ? "animate-spin text-blue-400" : ""}`} />
            <span>{isSimulating ? "Replaying…" : "Replay demo"}</span>
          </button>
          <StatusBadge state="RUNNING" size="sm" />
        </div>
      </div>

      {/* Main Console Body */}
      <div className="p-4 sm:p-5">
        {/* Interactive 4-Stage Stepper Grid */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {STAGES.map((s, idx) => {
            const isActive = activeStageIndex === idx;
            const isCompleted = activeStageIndex >= idx;

            return (
              <Link
                key={s.id}
                href={s.href}
                className={`group relative overflow-hidden rounded-lg border p-3 font-mono transition-[color,background-color,border-color,opacity,transform,box-shadow] duration-200 ${
                  isActive
                    ? "border-blue-500/50 bg-raised"
                    : "border-zinc-800/80 bg-canvas hover:border-zinc-700 hover:bg-zinc-900"
                }`}
              >
                {/* Active Stage Indicator Line on Top */}
                {isActive && (
                  <motion.div
                    layoutId="activeStageGlow"
                    className="absolute inset-x-0 top-0 h-0.5 bg-blue-500"
                    transition={{ type: "spring", stiffness: 350, damping: 30 }}
                  />
                )}

                <div className="flex items-center justify-between text-[11px]">
                  <span
                    className={`font-medium ${
                      isActive ? "text-blue-400 font-semibold" : "text-zinc-500 " + s.accent
                    }`}
                  >
                    {s.step}
                  </span>
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                </div>

                <p className={`mt-1.5 text-xs font-semibold ${s.color}`}>
                  {s.label}
                </p>

                <div className="mt-1 flex items-center justify-between text-[11px] text-zinc-500">
                  <span>{s.status}</span>
                  <ExternalLink className="h-2.5 w-2.5 opacity-0 transition-opacity group-hover:opacity-100 text-zinc-400" />
                </div>
              </Link>
            );
          })}
        </div>

        {/* Real-time Flow Connector Beam */}
        <div className="relative my-3.5 h-1 w-full overflow-hidden rounded-full bg-zinc-900">
          <motion.div
            className="absolute h-full w-28 bg-blue-400/75"
            animate={{ x: ["-100%", "400%"] }}
            transition={{ duration: 2.8, repeat: Infinity, ease: "linear" }}
          />
        </div>

        {/* Live ANSI Stream Terminal Box */}
        <div className="rounded-lg border border-zinc-800/80 bg-canvas p-3.5 font-mono text-[11px] leading-relaxed">
          <div className="mb-2 flex items-center justify-between border-b border-zinc-800/60 pb-2 text-[11px] text-zinc-500">
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span>Example deployment log</span>
            </span>
            <span className="text-[11px] text-zinc-600">streamed live</span>
          </div>

          <div className="space-y-1.5">
            <AnimatePresence initial={false}>
              {logs.map((log) => {
                const badgeColor =
                  log.level === "INFO"
                    ? "text-blue-400 bg-blue-950/40 border-blue-800/40"
                    : log.level === "PATCH"
                    ? "text-indigo-400 bg-indigo-950/40 border-indigo-800/40"
                    : log.level === "PASS"
                    ? "text-emerald-400 bg-emerald-950/40 border-emerald-800/40"
                    : "text-emerald-300 bg-emerald-950/60 border-emerald-600/50";

                return (
                  <motion.div
                    key={log.id}
                    initial={{ opacity: 0, x: -6 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.25 }}
                    className="flex items-baseline gap-2.5 hover:bg-zinc-900/40 px-1 py-0.5 rounded transition-colors"
                  >
                    <span className="shrink-0 text-zinc-600 select-none text-[11px]">
                      {log.time}
                    </span>
                    <span
                      className={`shrink-0 rounded border px-1.5 py-0.2 font-mono text-[11px] font-semibold tracking-wider ${badgeColor}`}
                    >
                      {log.level}
                    </span>
                    <span className="truncate text-zinc-300">
                      {log.text}
                    </span>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>

          {/* Terminal Input Prompt Cursor */}
          <div className="mt-2.5 flex items-center gap-2 pt-2 border-t border-zinc-900 text-zinc-500 text-[11px]">
            <span className="text-blue-500 font-bold">&gt;</span>
            <span className="text-zinc-400">Live at </span>
            <span className="text-emerald-400 font-semibold underline underline-offset-2">
              https://demo-fastapi.apps.agentcloud.dev
            </span>
            <span className="inline-block h-3 w-1.5 bg-blue-400 animate-pulse ml-0.5" />
          </div>
        </div>
      </div>
    </div>
  );
}

