"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  LucideIcon,
  Play,
  CheckCircle2,
  Copy,
  Check,
  Terminal,
  Activity,
  Layers,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  ChevronRight,
  RefreshCw,
  Code2,
} from "lucide-react";

export interface WorkbenchStep {
  id: string;
  number: string;
  title: string;
  summary: string;
  details: string;
  tags?: string[];
  outputSnippet?: string;
}

export interface WorkbenchTab {
  id: string;
  label: string;
  icon: LucideIcon;
  badge?: string;
  content: React.ReactNode;
}

export interface InteractiveFeatureWorkbenchProps {
  phaseNumber: string;
  phaseBadge: string;
  accentColor: "cyan" | "blue" | "purple" | "emerald";
  title: string;
  description: string;
  steps: WorkbenchStep[];
  tabs: WorkbenchTab[];
  quickSpecs: Array<{ label: string; value: string; icon: LucideIcon }>;
  prevLink?: { title: string; href: string };
  nextLink?: { title: string; href: string };
}

export default function InteractiveFeatureWorkbench({
  phaseNumber,
  phaseBadge,
  accentColor,
  title,
  description,
  steps,
  tabs,
  quickSpecs,
  prevLink,
  nextLink,
}: InteractiveFeatureWorkbenchProps) {
  const [activeStepId, setActiveStepId] = useState<string>(steps[0]?.id || "");
  const [activeTabId, setActiveTabId] = useState<string>(tabs[0]?.id || "");
  const [copied, setCopied] = useState<boolean>(false);
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [simulationLog, setSimulationLog] = useState<string[]>([]);

  const colorMap = {
    cyan: {
      text: "text-blue-400",
      bg: "bg-blue-500/10",
      border: "border-blue-500/30",
      glow: "bg-blue-500/15",
      badge: "border-blue-500/40 bg-blue-950/40 text-blue-300",
      tabActive: "border-blue-500/60 bg-blue-950/30 text-blue-300",
    },
    blue: {
      text: "text-blue-400",
      bg: "bg-blue-500/10",
      border: "border-blue-500/30",
      glow: "bg-blue-500/15",
      badge: "border-blue-500/40 bg-blue-950/40 text-blue-300",
      tabActive: "border-blue-500/60 bg-blue-950/30 text-blue-300",
    },
    purple: {
      text: "text-indigo-400",
      bg: "bg-indigo-500/10",
      border: "border-indigo-500/30",
      glow: "bg-indigo-500/15",
      badge: "border-indigo-500/40 bg-indigo-950/40 text-indigo-300",
      tabActive: "border-indigo-500/60 bg-indigo-950/30 text-indigo-300",
    },
    emerald: {
      text: "text-emerald-400",
      bg: "bg-emerald-500/10",
      border: "border-emerald-500/30",
      glow: "bg-emerald-500/15",
      badge: "border-emerald-500/40 bg-emerald-950/40 text-emerald-300",
      tabActive: "border-emerald-500/60 bg-emerald-950/30 text-emerald-300",
    },
  }[accentColor];

  const handleSimulateAction = () => {
    setIsSimulating(true);
    setSimulationLog([
      `[${new Date().toISOString().substring(11, 19)}] Initiating interactive pipeline trigger...`,
      `[${new Date().toISOString().substring(11, 19)}] Connecting to local AgentCloud daemon...`,
    ]);

    setTimeout(() => {
      setSimulationLog((prev) => [
        ...prev,
        `[${new Date().toISOString().substring(11, 19)}] Verified isolated state context: PASS`,
        `[${new Date().toISOString().substring(11, 19)}] Execution telemetry streamed to client with 14ms latency.`,
      ]);
      setIsSimulating(false);
    }, 1100);
  };

  const handleCopy = () => {
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const currentStep = steps.find((s) => s.id === activeStepId) || steps[0];
  const currentTab = tabs.find((t) => t.id === activeTabId) || tabs[0];

  return (
    <div className="space-y-6">
      {/* Top Split-Screen Workbench Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* ============================================================ */}
        {/* LEFT COLUMN: Sticky Interactive Pipeline Controls & Steps    */}
        {/* ============================================================ */}
        <div className="lg:col-span-5 space-y-5 lg:sticky lg:top-24">
          {/* Header Overview Card */}
          <div className="rounded-xl border border-zinc-800 bg-[#121215] p-5 shadow-lg">
            <div className="flex items-center justify-between pb-3 border-b border-zinc-800/80">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium ${colorMap.badge}`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse" />
                <span>{phaseBadge}</span>
              </span>
              <span className="font-mono text-xs text-zinc-500">
                Phase {phaseNumber} of 04
              </span>
            </div>

            <h1 className="mt-3 text-2xl font-bold tracking-tight text-white sm:text-3xl font-heading">
              {title}
            </h1>

            <p className="mt-2 text-sm leading-relaxed text-zinc-300">
              {description}
            </p>

            {/* Quick Spec Metrics Grid */}
            <div className="mt-4 grid grid-cols-3 gap-2 pt-3 border-t border-zinc-800/80">
              {quickSpecs.map((spec, i) => {
                const Icon = spec.icon;
                return (
                  <div
                    key={i}
                    className="rounded-md border border-zinc-800/80 bg-[#09090b] p-2 text-center"
                  >
                    <div className="flex items-center justify-center gap-1 text-[10px] text-zinc-400 font-mono">
                      <Icon className="h-3 w-3 text-zinc-400" />
                      <span>{spec.label}</span>
                    </div>
                    <p className="mt-1 font-mono text-xs font-semibold text-zinc-100">
                      {spec.value}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Interactive Step-by-Step Control Panel */}
          <div className="rounded-xl border border-zinc-800 bg-[#121215] p-5 shadow-lg">
            <div className="flex items-center justify-between pb-3 border-b border-zinc-800/80">
              <div className="flex items-center gap-2">
                <Layers className={`h-4 w-4 ${colorMap.text}`} />
                <span className="font-mono text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  Interactive Pipeline Steps
                </span>
              </div>
              <button
                onClick={handleSimulateAction}
                disabled={isSimulating}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-mono text-xs transition-colors border ${
                  isSimulating
                    ? "border-zinc-700 bg-zinc-800 text-zinc-400 cursor-not-allowed"
                    : `${colorMap.border} ${colorMap.bg} ${colorMap.text} hover:brightness-125`
                }`}
              >
                <RefreshCw
                  className={`h-3 w-3 ${isSimulating ? "animate-spin" : ""}`}
                />
                <span>{isSimulating ? "Simulating..." : "Simulate Trigger"}</span>
              </button>
            </div>

            <div className="mt-3 space-y-2">
              {steps.map((step) => {
                const isSelected = activeStepId === step.id;

                return (
                  <button
                    key={step.id}
                    onClick={() => setActiveStepId(step.id)}
                    className={`w-full text-left rounded-lg p-3 transition-all border ${
                      isSelected
                        ? `bg-zinc-900/90 border-zinc-700 shadow-sm ${colorMap.border}`
                        : "bg-[#0c0c0e] border-zinc-800/70 hover:border-zinc-700 text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded font-mono text-[10px] font-bold border ${
                            isSelected
                              ? colorMap.badge
                              : "border-zinc-800 bg-zinc-950 text-zinc-500"
                          }`}
                        >
                          {step.number}
                        </span>
                        <p
                          className={`text-xs font-medium tracking-tight ${
                            isSelected ? "text-white font-semibold" : "text-zinc-300"
                          }`}
                        >
                          {step.title}
                        </p>
                      </div>
                      <ChevronRight
                        className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                          isSelected
                            ? `${colorMap.text} translate-x-0.5`
                            : "text-zinc-600"
                        }`}
                      />
                    </div>

                    <p className="mt-1.5 text-xs text-zinc-400 pl-7 leading-relaxed">
                      {step.summary}
                    </p>

                    {isSelected && (
                      <div className="mt-2.5 pt-2.5 border-t border-zinc-800/80 pl-7 text-[11px] text-zinc-300 leading-normal animate-fadeIn">
                        <p>{step.details}</p>
                        {step.tags && step.tags.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[10px]">
                            {step.tags.map((t, idx) => (
                              <span
                                key={idx}
                                className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-zinc-400"
                              >
                                {t}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Simulation Feedback Alert */}
            {simulationLog.length > 0 && (
              <div className="mt-4 rounded-lg border border-zinc-800 bg-[#09090b] p-3 font-mono text-[11px] text-zinc-400">
                <span className="text-zinc-500">{"// Interactive Simulator Feedback"}</span>
                {simulationLog.map((line, idx) => (
                  <p key={idx} className="mt-0.5 text-emerald-400">
                    {line}
                  </p>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ============================================================ */}
        {/* RIGHT COLUMN: Live Interactive Sandbox / Telemetry Terminal  */}
        {/* ============================================================ */}
        <div className="lg:col-span-7 min-w-0">
          <div className="rounded-xl border border-zinc-800 bg-[#0c0d11] shadow-2xl overflow-hidden flex flex-col min-h-[580px]">
            {/* Terminal Header Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/90 bg-[#121216] px-4 py-2.5">
              {/* macOS / Unix Traffic Light Indicators */}
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-indigo-500/80" />
                  <span className="h-2.5 w-2.5 rounded-full bg-blue-500/80" />
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-500/80" />
                </div>
                <div className="h-3.5 w-px bg-zinc-800 mx-1" />
                <span className="font-mono text-xs font-semibold text-zinc-300">
                  AGENTCLOUD // SIMULATOR WORKBENCH
                </span>
              </div>

              {/* Live Status Pill & Copy Action */}
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1.5 font-mono text-[11px] text-emerald-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span>DAEMON ACTIVE (14ms)</span>
                </div>
                <button
                  onClick={handleCopy}
                  title="Copy output"
                  className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-400 hover:text-white hover:border-zinc-700 transition-colors"
                >
                  {copied ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Interactive Tab Switcher */}
            <div className="flex items-center gap-1 border-b border-zinc-800/80 bg-[#101014] px-3 pt-2">
              {tabs.map((tab) => {
                const isActive = activeTabId === tab.id;
                const Icon = tab.icon;

                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTabId(tab.id)}
                    className={`inline-flex items-center gap-2 border-b-2 px-3.5 py-2 font-mono text-xs transition-colors ${
                      isActive
                        ? `${colorMap.tabActive} border-b-current font-semibold text-white`
                        : "border-b-transparent text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{tab.label}</span>
                    {tab.badge && (
                      <span className="rounded bg-zinc-800 px-1.5 py-0.2 text-[9px] text-zinc-400">
                        {tab.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Terminal Body Content Area */}
            <div className="flex-1 p-5 font-mono text-xs leading-relaxed text-zinc-300 overflow-x-auto bg-[#09090c]">
              {currentTab ? (
                currentTab.content
              ) : (
                <div className="py-12 text-center text-zinc-500">
                  Select a tab above to inspect telemetry.
                </div>
              )}
            </div>

            {/* Terminal Footer Bar */}
            <div className="flex items-center justify-between border-t border-zinc-800/80 bg-[#121216] px-4 py-2 font-mono text-[11px] text-zinc-500">
              <div className="flex items-center gap-3">
                <span>STAGE: {phaseNumber}</span>
                <span>STEP: {currentStep.number} ({currentStep.title})</span>
              </div>
              <span className="text-zinc-400">PROTOCOL: SSE / HTTPS</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

