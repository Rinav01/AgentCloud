'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Bot,
  FileDiff,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Wrench,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Info,
  Layers,
  Terminal,
  FileText,
  FolderTree,
  Search,
  FilePlus,
  FileEdit,
  Trash2,
  GitCommit,
  ShieldCheck,
  Cpu,
  ArrowRight,
  ExternalLink,
} from 'lucide-react';
import {
  DEMO_TOOL_CALLS,
  DEMO_GIT_DIFF,
  DEMO_USER_ACTIONS,
  DEMO_ANALYSIS_BEFORE,
  DEMO_ANALYSIS_AFTER,
  emitServicePacket,
  type RemediationToolCallStep,
} from '@/lib/services/serviceSimStore';
import { ReadinessGauge } from './RepositoryScannerDAG';

/* ============================================================================
   1. 9-Tool Orbit Metadata & Human Descriptions
   ============================================================================ */

export interface OrbitToolMeta {
  name: RemediationToolCallStep['tool'];
  humanLabel: string;
  category: 'inspect' | 'edit' | 'exec' | 'verify';
  categoryLabel: string;
  color: string;
  bgColor: string;
  borderColor: string;
  description: string;
  iconName: string;
}

export const ORBIT_TOOLS: OrbitToolMeta[] = [
  {
    name: 'list_files',
    humanLabel: 'Map Tree',
    category: 'inspect',
    categoryLabel: 'Inspection',
    color: '#a1a1aa',
    bgColor: 'rgba(161, 161, 170, 0.1)',
    borderColor: 'rgba(161, 161, 170, 0.3)',
    description: 'Explores directory structure and locates configuration manifests, package definitions, and source files.',
    iconName: 'FolderTree',
  },
  {
    name: 'read_file',
    humanLabel: 'Read Code',
    category: 'inspect',
    categoryLabel: 'Inspection',
    color: '#a1a1aa',
    bgColor: 'rgba(161, 161, 170, 0.1)',
    borderColor: 'rgba(161, 161, 170, 0.3)',
    description: 'Reads contents of dependencies (requirements.txt, package.json), source code, and existing environment templates.',
    iconName: 'FileText',
  },
  {
    name: 'search_files',
    humanLabel: 'Grep Patterns',
    category: 'inspect',
    categoryLabel: 'Inspection',
    color: '#a1a1aa',
    bgColor: 'rgba(161, 161, 170, 0.1)',
    borderColor: 'rgba(161, 161, 170, 0.3)',
    description: 'Searches codebase for environment variable references (e.g. VITE_API_URL, DATABASE_URL) and hardcoded ports.',
    iconName: 'Search',
  },
  {
    name: 'write_file',
    humanLabel: 'Write Files',
    category: 'edit',
    categoryLabel: 'Synthesis',
    color: '#10b981',
    bgColor: 'rgba(16, 185, 129, 0.1)',
    borderColor: 'rgba(16, 185, 129, 0.3)',
    description: 'Synthesizes missing Dockerfiles, Nginx configurations, docker-compose orchestration, and environment templates.',
    iconName: 'FilePlus',
  },
  {
    name: 'modify_file',
    humanLabel: 'Patch Code',
    category: 'edit',
    categoryLabel: 'Synthesis',
    color: '#10b981',
    bgColor: 'rgba(16, 185, 129, 0.1)',
    borderColor: 'rgba(16, 185, 129, 0.3)',
    description: 'Applies targeted AST and string patches to fix host bindings (127.0.0.1 -> 0.0.0.0), dynamic CORS, and health probes.',
    iconName: 'FileEdit',
  },
  {
    name: 'delete_file',
    humanLabel: 'Prune Files',
    category: 'edit',
    categoryLabel: 'Synthesis',
    color: '#f43f5e',
    bgColor: 'rgba(244, 63, 94, 0.1)',
    borderColor: 'rgba(244, 63, 94, 0.3)',
    description: 'Removes conflicting lockfiles, stale temporary cache files, or redundant legacy configuration manifests.',
    iconName: 'Trash2',
  },
  {
    name: 'run_command',
    humanLabel: 'Run Sandbox',
    category: 'exec',
    categoryLabel: 'Execution',
    color: '#60a5fa',
    bgColor: 'rgba(96, 165, 250, 0.1)',
    borderColor: 'rgba(96, 165, 250, 0.3)',
    description: 'Executes commands inside the isolated Docker sandbox (e.g. py_compile, build tests) without modifying host environment.',
    iconName: 'Terminal',
  },
  {
    name: 'git_diff',
    humanLabel: 'Compute Diff',
    category: 'verify',
    categoryLabel: 'Verification',
    color: '#818cf8',
    bgColor: 'rgba(129, 140, 248, 0.1)',
    borderColor: 'rgba(129, 140, 248, 0.3)',
    description: 'Computes granular unified git diff across all modified and synthesized files for developer review and sign-off.',
    iconName: 'GitCommit',
  },
  {
    name: 'run_analyzer',
    humanLabel: 'Verify Score',
    category: 'verify',
    categoryLabel: 'Verification',
    color: '#3b82f6',
    bgColor: 'rgba(59, 130, 246, 0.1)',
    borderColor: 'rgba(59, 130, 246, 0.3)',
    description: 'Re-evaluates the repository with AST heuristic engine to measure readiness score improvements and verify zero blockers.',
    iconName: 'ShieldCheck',
  },
];

/* Step human narrative mapping */
export interface StepDetailInfo {
  step: number;
  title: string;
  intent: string;
  duration: string;
}

export const STEP_DETAILS: Record<number, StepDetailInfo> = {
  1: {
    step: 1,
    title: 'Map Repository Root Structure',
    intent: 'Discovers repository layout to verify service boundaries and locate missing container manifests.',
    duration: '85ms',
  },
  2: {
    step: 2,
    title: 'Inspect Backend Python Dependencies',
    intent: 'Analyzes requirements.txt to detect framework (FastAPI 0.110.0), ASGI server (Uvicorn), and ORM libraries.',
    duration: '110ms',
  },
  3: {
    step: 3,
    title: 'Inspect Backend Entrypoint & CORS',
    intent: 'Reads backend/app/main.py to check host binding, CORS middleware origins, and health check route definitions.',
    duration: '142ms',
  },
  4: {
    step: 4,
    title: 'Inspect Frontend Manifest & Scripts',
    intent: 'Reviews package.json to identify build targets, Vite dev scripts, and production build output conventions.',
    duration: '95ms',
  },
  5: {
    step: 5,
    title: 'Search Frontend Environment Bindings',
    intent: 'Locates API base URL references to verify how frontend communicates with the backend container.',
    duration: '130ms',
  },
  6: {
    step: 6,
    title: 'Patch CORS Origins & Add Health Probe',
    intent: 'Updates main.py with dynamic CORS_ORIGINS from environment variables and adds /health HTTP endpoint.',
    duration: '210ms',
  },
  7: {
    step: 7,
    title: 'Synthesize Multi-Stage Python Dockerfile',
    intent: 'Creates production-grade container specification for FastAPI with non-root appuser and port 8000 exposure.',
    duration: '315ms',
  },
  8: {
    step: 8,
    title: 'Synthesize Multi-Stage Frontend Dockerfile',
    intent: 'Generates Node 20 build stage and Nginx Alpine runtime stage for high-performance static SPA serving.',
    duration: '290ms',
  },
  9: {
    step: 9,
    title: 'Synthesize Nginx Reverse Proxy Config',
    intent: 'Configures client routing (try_files) and proxies /api traffic directly to the internal backend container.',
    duration: '180ms',
  },
  10: {
    step: 10,
    title: 'Synthesize docker-compose Orchestration',
    intent: 'Generates multi-container definition uniting PostgreSQL 16, FastAPI backend, and Frontend with healthchecks.',
    duration: '340ms',
  },
  11: {
    step: 11,
    title: 'Synthesize Environment Template (.env.example)',
    intent: 'Documents all required secrets and configuration keys discovered during static code analysis.',
    duration: '160ms',
  },
  12: {
    step: 12,
    title: 'Test Python Syntax in Isolated Sandbox',
    intent: 'Executes py_compile on patched files inside sandbox to verify zero syntax errors or import defects.',
    duration: '180ms',
  },
  13: {
    step: 13,
    title: 'Re-evaluate AST Readiness Analyzer',
    intent: 'Re-runs AST heuristic pipeline; confirms blocker issues resolved and score raised from 58 to 94.',
    duration: '420ms',
  },
  14: {
    step: 14,
    title: 'Review Unified Git Diff Patch',
    intent: 'Calculates complete unified git diff (5 files changed, +134 lines) for operator safety review.',
    duration: '125ms',
  },
  15: {
    step: 15,
    title: 'Verify Clean Sandbox Working Tree',
    intent: 'Runs git status --short to ensure container working copy is clean and ready for deployment sign-off.',
    duration: '140ms',
  },
};

/* ============================================================================
   2. Enhanced 9-Tool Orbit SVG
   ============================================================================ */

export interface ToolOrbitSVGProps {
  calls: RemediationToolCallStep[];
  activeIdx: number;
  onSelectCall: (idx: number) => void;
  hoveredTool: string | null;
  onHoverTool: (toolName: string | null) => void;
}

export function ToolOrbitSVG({
  calls,
  activeIdx,
  onSelectCall,
  hoveredTool,
  onHoverTool,
}: ToolOrbitSVGProps) {
  const cx = 260;
  const cy = 205;
  const r = 152;

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    calls.forEach((tc) => {
      c[tc.tool] = (c[tc.tool] || 0) + 1;
    });
    return c;
  }, [calls]);

  const activeCall = calls[activeIdx] || null;

  return (
    <div className="relative w-full">
      <svg
        viewBox="0 0 520 410"
        className="w-full h-auto select-none max-h-[380px] drop-shadow-md"
        role="img"
        aria-label="Gemini Remediation Agent 9-tool orbit"
      >
        <defs>
          {/* Radial gradient for central core aura */}
          <radialGradient id="orbitCoreGradEnhanced" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#818cf8" stopOpacity="0.45" />
            <stop offset="60%" stopColor="#3b82f6" stopOpacity="0.15" />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0.0" />
          </radialGradient>

          {/* Glowing filter for laser beams */}
          <filter id="glowFilter" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>

          {/* Active beam linear gradient */}
          <linearGradient id="activeBeamGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#818cf8" />
            <stop offset="100%" stopColor="#10b981" />
          </linearGradient>
        </defs>

        {/* Orbit track ring */}
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill="none"
          stroke="#27272a"
          strokeWidth="1.5"
          strokeDasharray="4 6"
          opacity="0.8"
        />

        {/* Inner secondary guide ring */}
        <circle
          cx={cx}
          cy={cy}
          r={r * 0.65}
          fill="none"
          stroke="#18181b"
          strokeWidth="1"
          strokeDasharray="2 4"
        />

        {/* Core background aura */}
        <circle cx={cx} cy={cy} r={85} fill="url(#orbitCoreGradEnhanced)" />

        {/* Spokes connecting Center to Tool Nodes */}
        <g>
          {ORBIT_TOOLS.map((t, i) => {
            const ang = (i / ORBIT_TOOLS.length) * Math.PI * 2 - Math.PI / 2;
            const x = cx + Math.cos(ang) * r;
            const y = cy + Math.sin(ang) * r;
            const isActive = activeCall && activeCall.tool === t.name;
            const isHovered = hoveredTool === t.name;

            return (
              <g key={t.name}>
                {/* Background Spoke Line */}
                <line
                  x1={cx}
                  y1={cy}
                  x2={x}
                  y2={y}
                  stroke={isActive ? t.color : isHovered ? '#71717a' : '#27272a'}
                  strokeWidth={isActive ? 2 : isHovered ? 1.5 : 1}
                  strokeDasharray={isActive ? 'none' : '2 3'}
                  opacity={isActive ? 1 : isHovered ? 0.8 : 0.35}
                />

                {/* Active Animated Laser Beam */}
                {isActive && (
                  <>
                    <line
                      x1={cx}
                      y1={cy}
                      x2={x}
                      y2={y}
                      stroke={t.color}
                      strokeWidth="4"
                      strokeLinecap="round"
                      filter="url(#glowFilter)"
                      opacity="0.75"
                    />
                    <line
                      x1={cx}
                      y1={cy}
                      x2={x}
                      y2={y}
                      stroke="#ffffff"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeDasharray="6 8"
                      className="animate-service-beam"
                    />
                  </>
                )}
              </g>
            );
          })}
        </g>

        {/* Center Gemini 2.5 Core */}
        <g transform={`translate(${cx},${cy})`}>
          {/* Animated breathing pulse */}
          <circle
            r="56"
            fill="none"
            stroke="rgba(129, 140, 248, 0.4)"
            strokeWidth="1.5"
            className="animate-service-breathe"
          />
          <circle
            r="48"
            fill="#09090b"
            stroke="url(#activeBeamGrad)"
            strokeWidth="2.5"
          />

          {/* AI Sparkle Icon Indicator */}
          <circle
            r="40"
            fill="rgba(129, 140, 248, 0.08)"
          />

          <text
            textAnchor="middle"
            y="-10"
            fill="#fafafa"
            fontSize="13"
            fontWeight="700"
            letterSpacing="-0.2px"
          >
            Gemini 2.5
          </text>

          <text
            textAnchor="middle"
            y="6"
            fill="#818cf8"
            fontSize="8.5"
            fontFamily="monospace"
            fontWeight="700"
            letterSpacing="0.8px"
          >
            REPAIR CORE
          </text>

          <text
            textAnchor="middle"
            y="21"
            fill="#a1a1aa"
            fontSize="9"
            fontFamily="monospace"
          >
            {activeCall ? `step ${activeCall.step}/${calls.length}` : `${calls.length} steps`}
          </text>
        </g>

        {/* 9 Tool Nodes Orbiting Ring */}
        <g>
          {ORBIT_TOOLS.map((t, i) => {
            const ang = (i / ORBIT_TOOLS.length) * Math.PI * 2 - Math.PI / 2;
            const x = cx + Math.cos(ang) * r;
            const y = cy + Math.sin(ang) * r;
            const count = counts[t.name] || 0;
            const isActive = activeCall && activeCall.tool === t.name;
            const isHovered = hoveredTool === t.name;

            return (
              <g
                key={t.name}
                transform={`translate(${x},${y})`}
                onClick={() => {
                  const idx = calls.findIndex((c) => c.tool === t.name);
                  if (idx >= 0) onSelectCall(idx);
                }}
                onMouseEnter={() => onHoverTool(t.name)}
                onMouseLeave={() => onHoverTool(null)}
                className={`cursor-pointer transition-all duration-200 ${
                  count > 0 ? 'opacity-100' : 'opacity-40'
                }`}
              >
                {/* Active Ripple Wave */}
                {isActive && (
                  <circle
                    r="34"
                    fill="none"
                    stroke={t.color}
                    strokeWidth="1.5"
                    className="animate-service-ping opacity-75"
                  />
                )}

                {/* Node Outer Ring */}
                <circle
                  r={isActive ? 27 : 24}
                  fill="#09090b"
                  stroke={isActive ? t.color : isHovered ? '#a1a1aa' : count > 0 ? '#3f3f46' : '#27272a'}
                  strokeWidth={isActive ? 2.5 : 1.5}
                  className="transition-all"
                />

                {/* Inner Fill Tint */}
                <circle
                  r={isActive ? 25 : 22}
                  fill={isActive ? t.bgColor : 'rgba(24, 24, 27, 0.8)'}
                />

                {/* Human Friendly Label */}
                <text
                  textAnchor="middle"
                  y="-2"
                  fill={isActive ? '#fafafa' : '#e4e4e7'}
                  fontSize="8.5"
                  fontWeight="600"
                >
                  {t.humanLabel}
                </text>

                {/* Technical Tool Name */}
                <text
                  textAnchor="middle"
                  y="10"
                  fill={isActive ? t.color : '#71717a'}
                  fontSize="7.5"
                  fontFamily="monospace"
                  fontWeight="500"
                >
                  {t.name}()
                </text>

                {/* Invocation Count Badge with explicit label */}
                {count > 0 && (
                  <g transform="translate(19,-17)">
                    <rect
                      x="-11"
                      y="-8"
                      width="22"
                      height="15"
                      rx="7.5"
                      fill={t.color}
                      stroke="#09090b"
                      strokeWidth="1.5"
                    />
                    <text
                      textAnchor="middle"
                      y="2.5"
                      fill="#09090b"
                      fontSize="8.5"
                      fontFamily="monospace"
                      fontWeight="800"
                    >
                      {count}x
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}

/* ============================================================================
   3. Unified Diff Viewer
   ============================================================================ */

interface ParsedDiffFile {
  name: string;
  lines: string[];
  add: number;
  del: number;
}

export function SandboxDiffViewer({ diffText }: { diffText: string }) {
  const files: ParsedDiffFile[] = useMemo(() => {
    if (!diffText) return [];
    const out: ParsedDiffFile[] = [];
    let cur: ParsedDiffFile | null = null;

    diffText.split('\n').forEach((line) => {
      if (line.startsWith('diff --git')) {
        const m = line.match(/b\/(.+)$/);
        cur = { name: m ? m[1] : line, lines: [], add: 0, del: 0 };
        out.push(cur);
      } else if (cur) {
        cur.lines.push(line);
        if (line.startsWith('+') && !line.startsWith('+++')) cur.add++;
        if (line.startsWith('-') && !line.startsWith('---')) cur.del++;
      }
    });
    return out;
  }, [diffText]);

  const [selectedIdx, setSelectedIdx] = useState(0);
  const currentFile = files[selectedIdx] || files[0];

  if (files.length === 0) return null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 rounded-lg border border-zinc-800 bg-[#09090b] overflow-hidden shadow-inner">
      {/* Left File List */}
      <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-zinc-800 p-3 space-y-1.5 bg-[#121215]">
        <div className="flex items-center justify-between px-2 py-1 text-[11px] font-mono uppercase tracking-wider text-zinc-400">
          <span>Synthesized Files</span>
          <span className="rounded bg-zinc-800 px-1.5 py-0.2 text-[10px] text-zinc-300">
            {files.length} files
          </span>
        </div>
        {files.map((f, i) => {
          const total = Math.max(1, f.add + f.del);
          const isSel = i === selectedIdx;
          return (
            <button
              key={f.name}
              type="button"
              onClick={() => setSelectedIdx(i)}
              className={`w-full text-left rounded border p-2.5 transition-colors cursor-pointer ${
                isSel
                  ? 'border-emerald-500/60 bg-emerald-500/10 shadow-sm'
                  : 'border-zinc-800/80 bg-[#09090b] hover:border-zinc-700'
              }`}
            >
              <div className="flex items-center gap-2">
                <FileText className={`h-3.5 w-3.5 shrink-0 ${isSel ? 'text-emerald-400' : 'text-zinc-400'}`} />
                <span className="font-mono text-xs text-zinc-100 truncate font-medium">
                  {f.name}
                </span>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] font-mono">
                <div className="flex items-center gap-2">
                  <span className="text-emerald-400">+{f.add}</span>
                  <span className="text-rose-400">-{f.del}</span>
                </div>
                <div className="flex h-1.5 w-20 overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className="bg-emerald-500"
                    style={{ width: `${(f.add / total) * 100}%` }}
                  />
                  <div
                    className="bg-rose-500"
                    style={{ width: `${(f.del / total) * 100}%` }}
                  />
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Right Code Diff */}
      <div className="lg:col-span-8 p-4 font-mono text-xs overflow-x-auto max-h-[380px] overflow-y-auto space-y-0.5 bg-[#09090b]">
        {currentFile.lines.map((ln, idx) => {
          let rowClass = 'text-zinc-400';
          if (ln.startsWith('+++') || ln.startsWith('---') || ln.startsWith('index')) {
            rowClass = 'text-zinc-500';
          } else if (ln.startsWith('@@')) {
            rowClass = 'text-indigo-400 bg-indigo-500/10 py-0.5 font-semibold';
          } else if (ln.startsWith('+')) {
            rowClass = 'text-emerald-300 bg-emerald-500/10 font-medium';
          } else if (ln.startsWith('-')) {
            rowClass = 'text-rose-300 bg-rose-500/10 line-through decoration-rose-500/50';
          }
          return (
            <div key={idx} className={`px-2 py-0.5 rounded-xs whitespace-pre ${rowClass}`}>
              {ln}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ============================================================================
   4. Complete RemediationOrbitStudio Composite View
   ============================================================================ */

export interface RemediationOrbitStudioProps {
  compact?: boolean;
}

export function RemediationOrbitStudio({ compact = false }: RemediationOrbitStudioProps) {
  const calls = DEMO_TOOL_CALLS;
  const [activeIdx, setActiveIdx] = useState<number>(calls.length - 1);
  const [playing, setPlaying] = useState<boolean>(false);
  const [hoveredTool, setHoveredTool] = useState<string | null>(null);
  const [showWorkflowGuide, setShowWorkflowGuide] = useState<boolean>(false);

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      setActiveIdx((i) => {
        if (i >= calls.length - 1) {
          setPlaying(false);
          return i;
        }
        const next = calls[i + 1];
        if (next) {
          const route =
            next.tool === 'run_analyzer'
              ? ['agent', 'sandbox', 'analyzer', 'agent']
              : ['agent', 'llm', 'agent', 'sandbox'];
          emitServicePacket(route, 'agent', `${next.tool}()`);
        }
        return i + 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [playing, calls]);

  const currentCall = calls[activeIdx] || calls[0];
  const currentToolMeta = ORBIT_TOOLS.find((t) => t.name === currentCall.tool);
  const currentStepInfo = STEP_DETAILS[currentCall.step] || {
    step: currentCall.step,
    title: `Step ${currentCall.step}: ${currentCall.tool}()`,
    intent: 'Remediating repository deployment blockers.',
    duration: '150ms',
  };

  const hoveredMeta = hoveredTool ? ORBIT_TOOLS.find((t) => t.name === hoveredTool) : null;

  const handleReplayTape = () => {
    setActiveIdx(0);
    setPlaying(true);
    emitServicePacket(
      ['web', 'api', 'agent', 'llm', 'agent', 'sandbox'],
      'agent',
      'Start 15-Step Gemini Tool Loop'
    );
  };

  const handlePrevStep = () => {
    setPlaying(false);
    setActiveIdx((i) => Math.max(0, i - 1));
  };

  const handleNextStep = () => {
    setPlaying(false);
    setActiveIdx((i) => Math.min(calls.length - 1, i + 1));
  };

  return (
    <div className="space-y-6">
      {/* 1. Explainer Header & Mission Banner */}
      <div className="rounded-xl border border-zinc-800 bg-[#121215] p-5 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 text-[11px] font-mono uppercase tracking-wider text-indigo-300 mb-2">
              <Bot className="h-3.5 w-3.5 text-indigo-400" />
              Service 04 · Autonomous Remediation Agent
            </div>
            <h3 className="text-lg font-semibold text-zinc-100 tracking-tight flex items-center gap-2.5">
              <span>Gemini 2.5 Iterative Repair Loop</span>
              <span className="text-zinc-600">·</span>
              <span className="text-emerald-400 font-mono text-base">
                Readiness 58 &rarr; 94 (Verified)
              </span>
            </h3>
            <p className="mt-1 text-xs text-zinc-400 max-w-2xl leading-relaxed">
              When repository scans detect missing Dockerfiles or incorrect port bindings, Gemini autonomously executes 9 sandboxed tools in an isolated container to inspect, synthesize fixes, and verify build stability without modifying your git branch.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowWorkflowGuide((g) => !g)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900/80 hover:bg-zinc-800 px-3 py-2 text-xs font-mono text-zinc-300 transition-colors cursor-pointer"
            >
              <Info className="h-3.5 w-3.5 text-blue-400" />
              {showWorkflowGuide ? 'Hide How It Works' : 'How It Works'}
            </button>

            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 px-3.5 py-2 text-xs font-mono text-emerald-300 font-medium transition-colors cursor-pointer"
            >
              {playing ? (
                <>
                  <Pause className="h-3.5 w-3.5 text-indigo-400" />
                  Pause Loop
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 text-emerald-400" />
                  Play Loop
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleReplayTape}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-[#09090b] hover:bg-zinc-900 px-3 py-2 text-xs font-mono text-zinc-300 transition-colors cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restart (Step 1)
            </button>
          </div>
        </div>

        {/* Expandable 3-Phase Interactive Workflow Guide */}
        {showWorkflowGuide && (
          <div className="mt-4 pt-4 border-t border-zinc-800/80 grid grid-cols-1 md:grid-cols-3 gap-3 animate-in fade-in duration-200">
            <div className="rounded-lg border border-zinc-800 bg-[#09090b] p-3 space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-zinc-800 text-[10px] text-zinc-300 font-mono">1</span>
                <span>1. Deep Codebase Inspection</span>
              </div>
              <p className="text-[11px] text-zinc-400 leading-normal">
                Gemini reads manifests (package.json, requirements.txt) and searches for environment bindings using <span className="text-zinc-200 font-mono">list_files</span> and <span className="text-zinc-200 font-mono">read_file</span>.
              </p>
            </div>

            <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/[0.03] p-3 space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500/20 text-[10px] text-emerald-300 font-mono">2</span>
                <span>2. Sandboxed File Synthesis</span>
              </div>
              <p className="text-[11px] text-zinc-400 leading-normal">
                Generates multi-stage Dockerfiles, Nginx reverse proxy configs, and docker-compose definitions using <span className="text-emerald-400 font-mono">write_file</span> and patches code with <span className="text-emerald-400 font-mono">modify_file</span>.
              </p>
            </div>

            <div className="rounded-lg border border-indigo-500/20 bg-indigo-500/[0.03] p-3 space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-indigo-300">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-indigo-500/20 text-[10px] text-indigo-300 font-mono">3</span>
                <span>3. Build &amp; AST Verification</span>
              </div>
              <p className="text-[11px] text-zinc-400 leading-normal">
                Executes syntax tests in Docker with <span className="text-blue-300 font-mono">run_command</span>, re-runs the readiness engine with <span className="text-blue-400 font-mono">run_analyzer</span>, and surfaces a git diff for approval.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* 2. Tool Orbit Ring (Left) + Execution Trace Tape (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: 9-Tool Orbit SVG & Legend */}
        <div className="lg:col-span-6 rounded-xl border border-zinc-800 bg-[#121215] p-5 flex flex-col justify-between shadow-lg">
          <div>
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                  Sandbox Function-Calling Ring
                </span>
                <h4 className="text-sm font-semibold text-zinc-100 mt-0.5">
                  9 Sandbox Tools Around Gemini Core
                </h4>
              </div>
              <span className="rounded-md border border-zinc-800 bg-[#09090b] px-2.5 py-1 text-[11px] font-mono text-zinc-400">
                Active: <span className="text-emerald-400 font-semibold">{currentCall.tool}()</span>
              </span>
            </div>
          </div>

          {/* Orbit SVG Visual */}
          <ToolOrbitSVG
            calls={calls}
            activeIdx={activeIdx}
            onSelectCall={(idx) => {
              setPlaying(false);
              setActiveIdx(idx);
            }}
            hoveredTool={hoveredTool}
            onHoverTool={setHoveredTool}
          />

          {/* Interactive Tool Description Card on Hover / Active */}
          <div className="rounded-lg border border-zinc-800/90 bg-[#09090b] p-3 my-2">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: (hoveredMeta || currentToolMeta)?.color }}
                />
                <span className="font-semibold text-zinc-100 font-mono">
                  {(hoveredMeta || currentToolMeta)?.name}()
                </span>
                <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] font-mono text-zinc-400">
                  {(hoveredMeta || currentToolMeta)?.categoryLabel} Phase
                </span>
              </div>
              <span className="text-[11px] font-mono text-zinc-400">
                Click any tool node to view its step
              </span>
            </div>
            <p className="mt-1.5 text-xs text-zinc-300 leading-normal">
              {(hoveredMeta || currentToolMeta)?.description}
            </p>
          </div>

          {/* Categorized Phase Legend */}
          <div className="pt-2 border-t border-zinc-800/60 flex flex-wrap items-center justify-between gap-3 text-[11px] font-mono text-zinc-400">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-zinc-400" />
              <span>Inspection (Read/Grep)</span>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
              <span>Synthesis (Write/Patch)</span>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-blue-300" />
              <span>Sandbox Exec (Test)</span>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-blue-500" />
              <span>Verification (Audit/Diff)</span>
            </span>
          </div>
        </div>

        {/* Right: 15-Step Tool Call Tape & Active Call Inspector */}
        <div className="lg:col-span-6 rounded-xl border border-zinc-800 bg-[#121215] p-5 flex flex-col justify-between space-y-4 shadow-lg">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                Execution Trace Tape ({calls.length} Tool Invocations)
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handlePrevStep}
                  disabled={activeIdx === 0}
                  className="rounded border border-zinc-800 bg-[#09090b] p-1 text-zinc-300 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                  title="Previous Step"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="text-xs font-mono font-semibold text-indigo-400 px-1.5">
                  Step {currentCall.step} of {calls.length}
                </span>
                <button
                  type="button"
                  onClick={handleNextStep}
                  disabled={activeIdx === calls.length - 1}
                  className="rounded border border-zinc-800 bg-[#09090b] p-1 text-zinc-300 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                  title="Next Step"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <h4 className="text-sm font-semibold text-zinc-100 mt-0.5">
              Click Any Step to Inspect Arguments &amp; Sandbox Result
            </h4>
          </div>

          {/* 15 Step Cells Grid */}
          <div className="grid grid-cols-5 sm:grid-cols-5 gap-2">
            {calls.map((c, i) => {
              const tMeta = ORBIT_TOOLS.find((t) => t.name === c.tool);
              const isCurrent = i === activeIdx;
              const isPast = i < activeIdx;

              return (
                <button
                  key={c.step}
                  type="button"
                  onClick={() => {
                    setPlaying(false);
                    setActiveIdx(i);
                  }}
                  className={`rounded-lg border px-2 py-2 text-left font-mono transition-all cursor-pointer ${
                    isCurrent
                      ? 'border-emerald-500 bg-emerald-500/15 text-zinc-100 ring-1 ring-emerald-500/30 shadow-sm'
                      : isPast
                      ? 'border-zinc-700 bg-[#09090b] text-zinc-300 hover:border-zinc-600'
                      : 'border-zinc-800/80 bg-[#09090b]/50 text-zinc-500 hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px]">
                    <span className={isCurrent ? 'font-bold text-emerald-400' : 'text-zinc-400'}>
                      #{c.step}
                    </span>
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: tMeta?.color || '#a1a1aa' }}
                    />
                  </div>
                  <div className="text-[10px] font-semibold truncate mt-1">
                    {c.tool}()
                  </div>
                </button>
              );
            })}
          </div>

          {/* Active Call Rich Inspector Card */}
          <div className="rounded-xl border border-zinc-800 bg-[#09090b] p-4 space-y-3 shadow-inner">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 pb-2.5">
              <div>
                <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                  Step #{currentCall.step} Human Intent
                </div>
                <h5 className="text-xs font-semibold text-zinc-100 mt-0.5">
                  {currentStepInfo.title}
                </h5>
              </div>
              <div className="flex items-center gap-1.5">
                <span
                  className="rounded-md border px-2 py-0.5 text-xs font-mono font-semibold"
                  style={{
                    color: currentToolMeta?.color || '#10b981',
                    borderColor: currentToolMeta?.borderColor || 'rgba(16, 185, 129, 0.3)',
                    backgroundColor: currentToolMeta?.bgColor || 'rgba(16, 185, 129, 0.1)',
                  }}
                >
                  {currentCall.tool}()
                </span>
                <span className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[10px] font-mono text-zinc-400">
                  {currentStepInfo.duration}
                </span>
              </div>
            </div>

            {/* Why Gemini did this */}
            <div className="rounded-md border border-indigo-500/20 bg-indigo-500/[0.04] p-2.5">
              <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-indigo-400 font-semibold mb-1">
                <Sparkles className="h-3 w-3" />
                Agent Reasoning &amp; Purpose
              </div>
              <p className="text-xs text-zinc-300 leading-relaxed">
                {currentStepInfo.intent}
              </p>
            </div>

            {/* Tool Arguments */}
            <div>
              <div className="text-[10px] font-mono uppercase text-zinc-500 mb-1">
                Tool Input Arguments
              </div>
              <pre className="rounded-lg border border-zinc-800/90 bg-[#121215] p-2.5 text-xs font-mono text-zinc-200 overflow-x-auto max-h-[110px]">
                {JSON.stringify(currentCall.args, null, 2)}
              </pre>
            </div>

            {/* Sandbox Execution Return */}
            <div>
              <div className="text-[10px] font-mono uppercase text-zinc-500 mb-1 flex items-center justify-between">
                <span>Sandbox Execution Return</span>
                <span className="text-emerald-400 font-normal">Status: Verified OK</span>
              </div>
              <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/[0.05] px-3 py-2 text-xs font-mono text-emerald-300">
                &rarr; {currentCall.result_summary}
              </div>
            </div>
          </div>

          {/* Post-Remediation Operator Notes */}
          <div className="rounded-xl border border-zinc-800 bg-[#09090b] p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase text-indigo-400 font-semibold">
                <Wrench className="h-3.5 w-3.5" />
                Post-Remediation Operator Action Items
              </div>
              <span className="text-[10px] font-mono text-zinc-500">2 Actions Pending</span>
            </div>
            {DEMO_USER_ACTIONS.map((note, idx) => (
              <div key={idx} className="text-xs text-zinc-300 flex items-start gap-2 bg-[#121215] p-2 rounded-lg border border-zinc-800/60">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />
                <span className="leading-snug">{note}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 3. Unified Git Diff Studio & Before/After Score */}
      {!compact && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 rounded-xl border border-zinc-800 bg-[#121215] p-5 flex flex-col justify-between shadow-lg">
            <div>
              <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                Verification Delta
              </span>
              <h4 className="text-sm font-semibold text-zinc-100 mt-0.5">
                Before &amp; After Readiness Audit
              </h4>
              <p className="mt-1 text-xs text-zinc-400">
                Readiness score recalculated in isolated Docker sandbox after applying synthesized patches.
              </p>
            </div>
            <div className="py-2">
              <ReadinessGauge
                value={DEMO_ANALYSIS_AFTER.readiness_score}
                ghost={DEMO_ANALYSIS_BEFORE.readiness_score}
              />
            </div>
            <div className="text-xs font-mono text-zinc-300 text-center rounded-lg border border-emerald-500/20 bg-emerald-500/10 py-2">
              <span className="text-emerald-400 font-bold">+36 Point Improvement</span> · 5 files synthesized · 134 insertions(+)
            </div>
          </div>

          <div className="lg:col-span-8 rounded-xl border border-zinc-800 bg-[#121215] p-5 space-y-3 shadow-lg">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileDiff className="h-4 w-4 text-emerald-400" />
                <div>
                  <h4 className="text-sm font-semibold text-zinc-100">
                    Synthesized Sandbox Patch (`git diff`)
                  </h4>
                  <p className="text-[11px] text-zinc-400">
                    Inspected and verified inside isolated container before production deployment
                  </p>
                </div>
              </div>
              <span className="text-xs font-mono text-emerald-400 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1">
                Zero Host Mutation
              </span>
            </div>
            <SandboxDiffViewer diffText={DEMO_GIT_DIFF} />
          </div>
        </div>
      )}
    </div>
  );
}
