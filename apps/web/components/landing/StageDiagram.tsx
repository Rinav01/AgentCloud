"use client";

import React from "react";
import { motion } from "motion/react";
import { useMotionEngine } from "@/lib/motion-engine";

// Animated signature diagrams for the four pipeline stages.
// Colors are the theme's raw hex values (SVG attributes can't take Tailwind classes):
// info #60a5fa · ai #818cf8 · success #34d399 · line #22242e · surface #111216 · canvas #09090b
const LINE = "#22242e";
const SURFACE = "#111216";
const CANVAS = "#09090b";

function loop(reduced: boolean, duration: number, extra: Record<string, unknown> = {}) {
  return reduced ? { duration: 0 } : { duration, repeat: Infinity, ...extra };
}

function DetectDiagram({ reduced }: { reduced: boolean }) {
  const nodes = [
    { x: 105, y: 45, label: "pyproject.toml" },
    { x: 105, y: 135, label: "Dockerfile" },
    { x: 315, y: 45, label: "port 8000" },
    { x: 315, y: 135, label: "FastAPI()" },
  ];
  return (
    <svg viewBox="0 0 420 180" className="h-auto w-full" fill="none" aria-hidden="true">
      <circle cx="210" cy="90" r="72" stroke={LINE} strokeDasharray="3 4" />
      <circle cx="210" cy="90" r="46" stroke={LINE} />
      <motion.circle
        cx="210"
        cy="90"
        r="72"
        stroke="#60a5fa"
        strokeWidth="1.5"
        strokeDasharray="45 200"
        animate={reduced ? undefined : { rotate: 360 }}
        transition={loop(reduced, 6, { ease: "linear" })}
        style={{ originX: 0.5, originY: 0.5 }}
      />
      {nodes.map((n, i) => (
        <g key={n.label}>
          <motion.line
            x1="210"
            y1="90"
            x2={n.x}
            y2={n.y}
            stroke="#60a5fa"
            strokeWidth="1.4"
            strokeOpacity="0.55"
            initial={reduced ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.8, delay: i * 0.12 }}
          />
          <rect x={n.x - 48} y={n.y - 14} width="96" height="28" rx="8" fill={CANVAS} stroke="#60a5fa" strokeOpacity="0.65" />
          <text x={n.x} y={n.y + 4} textAnchor="middle" fill="#fafafa" fontSize="11" className="font-mono">
            {n.label}
          </text>
        </g>
      ))}
      <circle cx="210" cy="90" r="20" fill={SURFACE} stroke="#60a5fa" strokeWidth="2" />
      <text x="210" y="94" textAnchor="middle" fill="#60a5fa" fontSize="10" fontWeight="bold" className="font-mono">
        SCAN
      </text>
    </svg>
  );
}

function BuildDiagram({ reduced }: { reduced: boolean }) {
  const bars = [
    { y: 66, label: "CPU · 1 core", width: 110, color: "#60a5fa" },
    { y: 96, label: "Memory · 512 MB", width: 82, color: "#818cf8" },
    { y: 126, label: "Processes · 100", width: 40, color: "#34d399" },
  ];
  return (
    <svg viewBox="0 0 420 180" className="h-auto w-full" fill="none" aria-hidden="true">
      <rect x="55" y="22" width="310" height="136" rx="16" stroke="#818cf8" strokeWidth="1.5" strokeDasharray="6 4" fill={SURFACE} />
      <text x="75" y="44" fill="#818cf8" fontSize="11" className="font-mono">
        sandbox · isolated container
      </text>
      {bars.map((b, i) => (
        <g key={b.label}>
          <text x="75" y={b.y + 9} fill="#a1a1aa" fontSize="11" className="font-mono">
            {b.label}
          </text>
          <rect x="195" y={b.y} width="150" height="10" rx="5" fill="#181920" />
          <motion.rect
            x="195"
            y={b.y}
            height="10"
            rx="5"
            fill={b.color}
            initial={{ width: b.width }}
            animate={reduced ? undefined : { width: [b.width - 15, b.width, b.width - 15] }}
            transition={loop(reduced, 2.5, { delay: i * 0.3 })}
          />
        </g>
      ))}
    </svg>
  );
}

function RepairDiagram({ reduced }: { reduced: boolean }) {
  return (
    <svg viewBox="0 0 420 180" className="h-auto w-full" fill="none" aria-hidden="true">
      <rect x="35" y="55" width="120" height="70" rx="12" fill={SURFACE} stroke="#f43f5e" strokeOpacity="0.7" strokeWidth="1.5" />
      <text x="95" y="84" textAnchor="middle" fill="#fb7185" fontSize="11" fontWeight="bold" className="font-mono">
        REFUSED
      </text>
      <text x="95" y="103" textAnchor="middle" fill="#fda4af" fontSize="10" className="font-mono">
        − 127.0.0.1
      </text>
      <motion.path
        d="M 155 90 L 265 90"
        stroke="#818cf8"
        strokeWidth="2.5"
        strokeDasharray="6 4"
        animate={reduced ? undefined : { strokeDashoffset: [20, 0] }}
        transition={loop(reduced, 1.2, { ease: "linear" })}
      />
      <circle cx="210" cy="90" r="26" fill={SURFACE} stroke="#818cf8" strokeWidth="2" />
      <text x="210" y="94" textAnchor="middle" fill="#fafafa" fontSize="10" fontWeight="bold" className="font-mono">
        AI FIX
      </text>
      <rect x="265" y="55" width="120" height="70" rx="12" fill={SURFACE} stroke="#34d399" strokeWidth="1.5" />
      <text x="325" y="84" textAnchor="middle" fill="#34d399" fontSize="11" fontWeight="bold" className="font-mono">
        200 OK
      </text>
      <text x="325" y="103" textAnchor="middle" fill="#6ee7b7" fontSize="10" fontWeight="normal" className="font-mono">
        + 0.0.0.0
      </text>
    </svg>
  );
}

function LiveDiagram({ reduced }: { reduced: boolean }) {
  return (
    <svg viewBox="0 0 420 180" className="h-auto w-full" fill="none" aria-hidden="true">
      <motion.circle
        cx="210"
        cy="90"
        r="58"
        stroke="#34d399"
        strokeWidth="1.2"
        strokeOpacity="0.4"
        animate={reduced ? undefined : { scale: [0.9, 1.15, 0.9], opacity: [0.45, 0.15, 0.45] }}
        transition={loop(reduced, 3)}
        style={{ originX: 0.5, originY: 0.5 }}
      />
      <circle cx="210" cy="90" r="38" fill={SURFACE} stroke="#34d399" strokeWidth="2" />
      <text x="210" y="88" textAnchor="middle" fill="#fafafa" fontSize="11" fontWeight="bold" className="font-mono">
        SHA-256
      </text>
      <text x="210" y="103" textAnchor="middle" fill="#34d399" fontSize="10" className="font-mono">
        VERIFIED
      </text>
      {[
        { x1: 70, x2: 172, delay: 0 },
        { x1: 248, x2: 350, delay: 0.4 },
      ].map((l) => (
        <motion.line
          key={l.x1}
          x1={l.x1}
          y1="90"
          x2={l.x2}
          y2="90"
          stroke="#34d399"
          strokeWidth="2"
          animate={reduced ? undefined : { opacity: [0.3, 1, 0.3] }}
          transition={loop(reduced, 1.5, { delay: l.delay })}
        />
      ))}
      <text x="70" y="78" fill="#71717a" fontSize="10" className="font-mono">tested code</text>
      <text x="350" y="78" textAnchor="end" fill="#71717a" fontSize="10" className="font-mono">https://</text>
    </svg>
  );
}

const DIAGRAMS: Record<string, React.ComponentType<{ reduced: boolean }>> = {
  detect: DetectDiagram,
  build: BuildDiagram,
  repair: RepairDiagram,
  live: LiveDiagram,
};

export function StageDiagram({ stageId, className }: { stageId: string; className?: string }) {
  const { reducedMotion } = useMotionEngine();
  const Diagram = DIAGRAMS[stageId];
  if (!Diagram) return null;
  return (
    <div className={className}>
      <Diagram reduced={reducedMotion} />
    </div>
  );
}

export default StageDiagram;
