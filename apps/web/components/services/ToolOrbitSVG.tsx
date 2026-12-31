'use client';

import React, { useMemo } from 'react';
import type { RemediationToolCallStep } from '@/lib/services/serviceSimStore';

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
          <radialGradient id="orbitCoreGradEnhanced" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#818cf8" stopOpacity="0.45" />
            <stop offset="60%" stopColor="#3b82f6" stopOpacity="0.15" />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0.0" />
          </radialGradient>

          <filter id="glowFilter" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>

          <linearGradient id="activeBeamGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#818cf8" />
            <stop offset="100%" stopColor="#10b981" />
          </linearGradient>
        </defs>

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

        <circle
          cx={cx}
          cy={cy}
          r={r * 0.65}
          fill="none"
          stroke="#18181b"
          strokeWidth="1"
          strokeDasharray="2 4"
        />

        <circle cx={cx} cy={cy} r={85} fill="url(#orbitCoreGradEnhanced)" />

        <g>
          {ORBIT_TOOLS.map((t, i) => {
            const ang = (i / ORBIT_TOOLS.length) * Math.PI * 2 - Math.PI / 2;
            const x = cx + Math.cos(ang) * r;
            const y = cy + Math.sin(ang) * r;
            const isActive = activeCall && activeCall.tool === t.name;
            const isHovered = hoveredTool === t.name;

            return (
              <g key={t.name}>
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

        <g transform={`translate(${cx},${cy})`}>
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
                className={`cursor-pointer transition-[color,background-color,border-color,opacity,transform,box-shadow] duration-200 ${
                  count > 0 ? 'opacity-100' : 'opacity-40'
                }`}
              >
                {isActive && (
                  <circle
                    r="34"
                    fill="none"
                    stroke={t.color}
                    strokeWidth="1.5"
                    className="animate-service-ping opacity-75"
                  />
                )}

                <circle
                  r={isActive ? 27 : 24}
                  fill="#09090b"
                  stroke={isActive ? t.color : isHovered ? '#a1a1aa' : count > 0 ? '#3f3f46' : '#27272a'}
                  strokeWidth={isActive ? 2.5 : 1.5}
                  className="transition-[color,background-color,border-color,opacity,transform,box-shadow]"
                />

                <circle
                  r={isActive ? 25 : 22}
                  fill={isActive ? t.bgColor : 'rgba(24, 24, 27, 0.8)'}
                />

                <text
                  textAnchor="middle"
                  y="-2"
                  fill={isActive ? '#fafafa' : '#e4e4e7'}
                  fontSize="8.5"
                  fontWeight="600"
                >
                  {t.humanLabel}
                </text>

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
