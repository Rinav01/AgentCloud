"use client";

import React, { useState, useEffect } from "react";
import { motion } from "motion/react";
import { GitCommit, ShieldCheck, Globe, Sparkles, Cpu } from "lucide-react";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";

const NODES = [
  {
    id: "ast",
    label: "AST Syntax Parser",
    metric: "180ms • Zero-Exec",
    color: "#22d3ee",
    y: 75,
  },
  {
    id: "sandbox",
    label: "Cgroup Sandbox Enclave",
    metric: "512MB RAM • 24/24 Pass",
    color: "#60a5fa",
    y: 170,
  },
  {
    id: "repair",
    label: "Autonomous SWE Patch",
    metric: "agent_repair.diff • Verified",
    color: "#c084fc",
    y: 265,
  },
];

export default function HeroTopologyGraphic() {
  const [selectedLane, setSelectedLane] = useState<number>(1);
  const [autoPulse, setAutoPulse] = useState<boolean>(true);

  useEffect(() => {
    if (!autoPulse) return;
    const timer = setInterval(() => {
      setSelectedLane((prev) => (prev + 1) % 3);
    }, 3600);
    return () => clearInterval(timer);
  }, [autoPulse]);

  const activeNode = NODES[selectedLane];

  return (
    <div className="relative rounded-3xl border border-zinc-800/90 bg-gradient-to-b from-[#111217] to-[#090a0e] p-5 sm:p-6 shadow-2xl overflow-hidden">
      {/* Ambient Radial Backglow */}
      <motion.div
        animate={{
          opacity: [0.15, 0.28, 0.15],
          scale: [0.96, 1.04, 0.96],
        }}
        transition={{ duration: 5, repeat: Infinity, ease: "easeInOut" }}
        className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-64 w-80 rounded-full blur-3xl"
        style={{ backgroundColor: activeNode.color, opacity: 0.15 }}
      />

      {/* Top Minimal HUD Header */}
      <div className="relative z-10 flex items-center justify-between border-b border-zinc-800/80 pb-3.5 mb-2">
        <div className="flex items-center gap-2.5">
          <AgentCloudLogo size={20} animation="ambient" />
          <span className="font-mono text-[11px] font-semibold tracking-wider text-zinc-300">
            AUTONOMOUS PIPELINE TOPOLOGY
          </span>
        </div>

        {/* Lane Selector Pills */}
        <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-[#09090c] p-0.5 font-mono text-[10px]">
          {NODES.map((n, idx) => (
            <button
              key={n.id}
              onClick={() => {
                setSelectedLane(idx);
                setAutoPulse(false);
              }}
              className={`rounded-md px-2 py-1 transition-all ${
                selectedLane === idx
                  ? "bg-zinc-800 text-white font-semibold"
                  : "text-zinc-500 hover:text-zinc-300"
              }`}
            >
              0{idx + 1}
            </button>
          ))}
        </div>
      </div>

      {/* Bespoke Interactive SVG Architecture Graph */}
      <div className="relative z-10 w-full overflow-hidden py-2">
        <svg
          viewBox="0 0 560 330"
          className="w-full h-auto select-none"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <linearGradient id="beamCyan" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.1" />
              <stop offset="50%" stopColor="#22d3ee" stopOpacity="1" />
              <stop offset="100%" stopColor="#34d399" stopOpacity="0.9" />
            </linearGradient>
            <linearGradient id="beamBlue" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#60a5fa" stopOpacity="0.1" />
              <stop offset="50%" stopColor="#60a5fa" stopOpacity="1" />
              <stop offset="100%" stopColor="#34d399" stopOpacity="0.9" />
            </linearGradient>
            <linearGradient id="beamPurple" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#c084fc" stopOpacity="0.1" />
              <stop offset="50%" stopColor="#c084fc" stopOpacity="1" />
              <stop offset="100%" stopColor="#34d399" stopOpacity="0.9" />
            </linearGradient>
            <radialGradient id="hubGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#34d399" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#34d399" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Subtle Technical Grid Lines */}
          <g stroke="#1f1f26" strokeWidth="0.7" strokeDasharray="3 5" opacity="0.6">
            <line x1="0" y1="75" x2="560" y2="75" />
            <line x1="0" y1="170" x2="560" y2="170" />
            <line x1="0" y1="265" x2="560" y2="265" />
            <line x1="65" y1="20" x2="65" y2="310" />
            <line x1="255" y1="20" x2="255" y2="310" />
            <line x1="415" y1="20" x2="415" y2="310" />
          </g>

          {/* ============================================================== */}
          {/* BASE BEZIER PATHS: Git (65,170) -> 3 Enclaves -> Gate (415,170) */}
          {/* ============================================================== */}
          {/* Lane 1: Top (AST) */}
          <path
            d="M 95 170 C 145 170, 155 75, 205 75 L 305 75 C 355 75, 365 170, 390 170"
            stroke="#27272a"
            strokeWidth="1.75"
          />
          {/* Lane 2: Middle (Sandbox) */}
          <path
            d="M 95 170 L 205 170 M 305 170 L 390 170"
            stroke="#27272a"
            strokeWidth="1.75"
          />
          {/* Lane 3: Bottom (AI Repair) */}
          <path
            d="M 95 170 C 145 170, 155 265, 205 265 L 305 265 C 355 265, 365 170, 390 170"
            stroke="#27272a"
            strokeWidth="1.75"
          />
          {/* Final Promotion Path: Gate (440,170) -> Ingress (505,170) */}
          <path d="M 440 170 L 495 170" stroke="#27272a" strokeWidth="2.2" />

          {/* ============================================================== */}
          {/* ANIMATED ENERGY STREAMS ALONG BEZIER CURVES                    */}
          {/* ============================================================== */}
          {/* Stream 1: Cyan AST */}
          <motion.path
            d="M 95 170 C 145 170, 155 75, 205 75 L 305 75 C 355 75, 365 170, 390 170"
            stroke="url(#beamCyan)"
            strokeWidth={selectedLane === 0 ? "2.6" : "1.4"}
            strokeLinecap="round"
            initial={{ pathLength: 0, opacity: 0.2 }}
            animate={{
              pathLength: [0, 1],
              opacity: selectedLane === 0 ? [0.4, 1, 0.4] : 0.25,
            }}
            transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut" }}
          />

          {/* Stream 2: Blue Sandbox */}
          <motion.path
            d="M 95 170 L 390 170"
            stroke="url(#beamBlue)"
            strokeWidth={selectedLane === 1 ? "2.6" : "1.4"}
            strokeLinecap="round"
            initial={{ pathLength: 0, opacity: 0.2 }}
            animate={{
              pathLength: [0, 1],
              opacity: selectedLane === 1 ? [0.4, 1, 0.4] : 0.25,
            }}
            transition={{
              duration: 2.2,
              repeat: Infinity,
              ease: "easeInOut",
              delay: 0.3,
            }}
          />

          {/* Stream 3: Purple Remediation */}
          <motion.path
            d="M 95 170 C 145 170, 155 265, 205 265 L 305 265 C 355 265, 365 170, 390 170"
            stroke="url(#beamPurple)"
            strokeWidth={selectedLane === 2 ? "2.6" : "1.4"}
            strokeLinecap="round"
            initial={{ pathLength: 0, opacity: 0.2 }}
            animate={{
              pathLength: [0, 1],
              opacity: selectedLane === 2 ? [0.4, 1, 0.4] : 0.25,
            }}
            transition={{
              duration: 2.8,
              repeat: Infinity,
              ease: "easeInOut",
              delay: 0.6,
            }}
          />

          {/* Final Output Stream: Gate -> Live Edge */}
          <motion.path
            d="M 440 170 L 495 170"
            stroke="#34d399"
            strokeWidth="2.8"
            strokeLinecap="round"
            animate={{ opacity: [0.3, 1, 0.3] }}
            transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
          />

          {/* ============================================================== */}
          {/* SOURCE NODE (LEFT): GIT COMMIT                                 */}
          {/* ============================================================== */}
          <g transform="translate(65, 170)">
            <motion.circle
              r="30"
              fill="#12131a"
              stroke="#3f3f46"
              strokeWidth="1.5"
              animate={{ scale: [1, 1.05, 1] }}
              transition={{ duration: 3, repeat: Infinity }}
            />
            <circle r="22" fill="#090a0f" stroke="#27272a" strokeWidth="1" />
            {/* Git Commit Vector Icon */}
            <circle cx="0" cy="0" r="5" stroke="#fafafa" strokeWidth="1.8" />
            <line x1="-12" y1="0" x2="-5" y2="0" stroke="#fafafa" strokeWidth="1.8" />
            <line x1="5" y1="0" x2="12" y2="0" stroke="#fafafa" strokeWidth="1.8" />
            <text
              x="0"
              y="46"
              textAnchor="middle"
              fill="#a1a1aa"
              fontSize="9.5"
              fontFamily="monospace"
            >
              git push
            </text>
          </g>

          {/* ============================================================== */}
          {/* 3 CENTER PROCESSING ENCLAVES (CLICKABLE)                       */}
          {/* ============================================================== */}
          {/* Enclave 01: AST Parser (y=75) */}
          <g
            transform="translate(255, 75)"
            className="cursor-pointer"
            onClick={() => {
              setSelectedLane(0);
              setAutoPulse(false);
            }}
          >
            <rect
              x="-52"
              y="-26"
              width="104"
              height="52"
              rx="12"
              fill="#0d0f14"
              stroke={selectedLane === 0 ? "#22d3ee" : "#27272a"}
              strokeWidth={selectedLane === 0 ? "1.8" : "1.2"}
            />
            {/* Mini AST Tree Graphic */}
            <circle cx="-28" cy="0" r="3.5" fill="#22d3ee" />
            <line x1="-24" y1="0" x2="-14" y2="-8" stroke="#22d3ee" strokeWidth="1.4" />
            <line x1="-24" y1="0" x2="-14" y2="8" stroke="#22d3ee" strokeWidth="1.4" />
            <circle cx="-12" cy="-8" r="2.5" fill="#22d3ee" />
            <circle cx="-12" cy="8" r="2.5" fill="#22d3ee" />
            <text x="16" y="-3" textAnchor="middle" fill="#fafafa" fontSize="10" fontWeight="bold" fontFamily="monospace">
              AST SCAN
            </text>
            <text x="16" y="11" textAnchor="middle" fill="#22d3ee" fontSize="8.5" fontFamily="monospace">
              180ms
            </text>
          </g>

          {/* Enclave 02: Cgroup Sandbox (y=170) */}
          <g
            transform="translate(255, 170)"
            className="cursor-pointer"
            onClick={() => {
              setSelectedLane(1);
              setAutoPulse(false);
            }}
          >
            <rect
              x="-52"
              y="-26"
              width="104"
              height="52"
              rx="12"
              fill="#0d0f14"
              stroke={selectedLane === 1 ? "#60a5fa" : "#27272a"}
              strokeWidth={selectedLane === 1 ? "1.8" : "1.2"}
            />
            {/* Isometric Cube Icon */}
            <polygon
              points="-24,-10 -14,-5 -14,6 -24,11 -34,6 -34,-5"
              stroke="#60a5fa"
              strokeWidth="1.4"
              fill="#1e3a8a33"
            />
            <text x="16" y="-3" textAnchor="middle" fill="#fafafa" fontSize="10" fontWeight="bold" fontFamily="monospace">
              SANDBOX
            </text>
            <text x="16" y="11" textAnchor="middle" fill="#60a5fa" fontSize="8.5" fontFamily="monospace">
              512MB Cap
            </text>
          </g>

          {/* Enclave 03: AI SWE Repair (y=265) */}
          <g
            transform="translate(255, 265)"
            className="cursor-pointer"
            onClick={() => {
              setSelectedLane(2);
              setAutoPulse(false);
            }}
          >
            <rect
              x="-52"
              y="-26"
              width="104"
              height="52"
              rx="12"
              fill="#0d0f14"
              stroke={selectedLane === 2 ? "#c084fc" : "#27272a"}
              strokeWidth={selectedLane === 2 ? "1.8" : "1.2"}
            />
            {/* Sparkle / Diff Loop Icon */}
            <circle cx="-24" cy="0" r="8" stroke="#c084fc" strokeWidth="1.4" strokeDasharray="3 2" />
            <circle cx="-24" cy="0" r="3" fill="#c084fc" />
            <text x="16" y="-3" textAnchor="middle" fill="#fafafa" fontSize="10" fontWeight="bold" fontFamily="monospace">
              AI REPAIR
            </text>
            <text x="16" y="11" textAnchor="middle" fill="#c084fc" fontSize="8.5" fontFamily="monospace">
              Git Diff
            </text>
          </g>

          {/* ============================================================== */}
          {/* CRYPTOGRAPHIC GATEKEEPER HUB (x=415, y=170)                    */}
          {/* ============================================================== */}
          <g transform="translate(415, 170)">
            <circle r="42" fill="url(#hubGlow)" />
            <motion.circle
              r="28"
              fill="#0c1015"
              stroke="#34d399"
              strokeWidth="1.5"
              strokeDasharray="4 4"
              animate={{ rotate: 360 }}
              transition={{ duration: 16, repeat: Infinity, ease: "linear" }}
            />
            <circle r="20" fill="#090d11" stroke="#10b981" strokeWidth="1.4" />
            {/* Lock Vector */}
            <rect x="-6" y="-2" width="12" height="9" rx="2" stroke="#34d399" strokeWidth="1.5" />
            <path d="M -3.5 -2 V -5 A 3.5 3.5 0 0 1 3.5 -5 V -2" stroke="#34d399" strokeWidth="1.5" />
            <text
              x="0"
              y="44"
              textAnchor="middle"
              fill="#34d399"
              fontSize="9"
              fontFamily="monospace"
            >
              SHA-256
            </text>
          </g>

          {/* ============================================================== */}
          {/* PRODUCTION INGRESS NODE (x=515, y=170)                         */}
          {/* ============================================================== */}
          <g transform="translate(515, 170)">
            <motion.circle
              r="24"
              fill="#064e3b33"
              stroke="#34d399"
              strokeWidth="1.5"
              animate={{ scale: [1, 1.12, 1] }}
              transition={{ duration: 2.2, repeat: Infinity }}
            />
            <circle r="6" fill="#34d399" />
            <text
              x="0"
              y="40"
              textAnchor="middle"
              fill="#fafafa"
              fontSize="9.5"
              fontWeight="bold"
              fontFamily="monospace"
            >
              LIVE 200
            </text>
          </g>
        </svg>
      </div>

      {/* Bottom Minimal Interactive Telemetry Bar */}
      <div className="relative z-10 mt-2 flex items-center justify-between rounded-xl border border-zinc-800/80 bg-[#09090c] px-4 py-2.5 font-mono text-xs">
        <div className="flex items-center gap-2">
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: activeNode.color }}
          />
          <span className="text-zinc-200 font-semibold">{activeNode.label}</span>
        </div>
        <span className="text-zinc-400 text-[11px]">{activeNode.metric}</span>
      </div>
    </div>
  );
}

