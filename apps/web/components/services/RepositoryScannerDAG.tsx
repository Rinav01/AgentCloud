'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  CheckCircle2,
  FileCode2,
  Play,
  Radar,
  RotateCcw,
  Sparkles,
  AlertTriangle,
  Info,
  XCircle,
} from 'lucide-react';
import {
  DEMO_ANALYSIS_BEFORE,
  DEMO_ANALYSIS_AFTER,
  emitServicePacket,
  type ScannerAnalysisResult,
} from '@/lib/services/serviceSimStore';
import { servicesApi } from '@/lib/api/servicesApi';
import {
  computeSunburstPartition,
  type SunburstNodeData,
  type PartitionedSunburstArc,
} from '@/lib/services/svgChartUtils';

/* ============================================================================
   1. Readiness Gauge (240° SVG Arc Gauge with Before/After Delta)
   ============================================================================ */

export interface ReadinessGaugeProps {
  value: number;
  ghost?: number | null;
  size?: number;
}

export function ReadinessGauge({ value = 0, ghost = null, size = 190 }: ReadinessGaugeProps) {
  const r = 78;
  const cx = 100;
  const cy = 102;
  const arcSpan = 240;
  const circ = 2 * Math.PI * r;
  const arcLen = (arcSpan / 360) * circ;

  const pct = Math.max(0, Math.min(100, value)) / 100;
  const ghostPct = ghost != null ? Math.max(0, Math.min(100, ghost)) / 100 : null;

  const color =
    value >= 80 ? '#10b981' : value >= 60 ? '#60a5fa' : '#818cf8';
  const label =
    value >= 80 ? 'Ready to deploy' : value >= 60 ? 'Needs attention' : 'Not ready';

  return (
    <div className="flex flex-col items-center justify-center">
      <svg
        viewBox="0 0 200 175"
        width={size}
        height={size * 0.88}
        className="overflow-visible select-none"
      >
        <g transform={`translate(${cx},${cy}) rotate(150)`}>
          {/* Background Track */}
          <circle
            r={r}
            fill="none"
            stroke="#27272a"
            strokeWidth="12"
            strokeDasharray={`${arcLen} ${circ}`}
            strokeLinecap="round"
          />
          {/* Ghost Before Arc */}
          {ghostPct != null && (
            <circle
              r={r}
              fill="none"
              stroke="#52525b"
              strokeWidth="12"
              strokeDasharray={`${arcLen * ghostPct} ${circ}`}
              strokeLinecap="round"
            />
          )}
          {/* Foreground Value Arc */}
          <circle
            r={r}
            fill="none"
            stroke={color}
            strokeWidth="12"
            strokeDasharray={`${arcLen * pct} ${circ}`}
            strokeLinecap="round"
            style={{
              transition: 'stroke-dasharray 0.7s cubic-bezier(0.22, 1, 0.36, 1), stroke 0.4s',
            }}
          />
        </g>

        <text
          x={cx}
          y={cy - 2}
          textAnchor="middle"
          fill="#fafafa"
          fontSize="36"
          fontWeight="700"
          fontFamily="monospace"
        >
          {Math.round(value)}
        </text>
        <text
          x={cx}
          y={cy + 18}
          textAnchor="middle"
          fill="#71717a"
          fontSize="10.5"
          fontFamily="monospace"
        >
          / 100 READINESS
        </text>
        <text
          x={cx}
          y={cy + 40}
          textAnchor="middle"
          fill={color}
          fontSize="11.5"
          fontWeight="600"
        >
          {label}
        </text>

        {ghost != null && ghost !== value && (
          <g transform={`translate(${cx}, ${cy + 58})`}>
            <rect
              x="-44"
              y="-11"
              width="88"
              height="18"
              rx="9"
              fill="rgba(16, 185, 129, 0.14)"
              stroke="rgba(16, 185, 129, 0.4)"
            />
            <text
              textAnchor="middle"
              y="2"
              fill="#34d399"
              fontSize="10"
              fontFamily="monospace"
              fontWeight="600"
            >
              {value > ghost ? `+${value - ghost}` : value - ghost} from {ghost}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}

/* ============================================================================
   2. 9-Stage Analyzer Pipeline DAG (Ported from apipe in demo HTML)
   ============================================================================ */

interface DagStage {
  id: string;
  label: string;
  sub: string;
  x: number;
  y: number;
  w: number;
}

const DAG_STAGES: DagStage[] = [
  { id: 'root', label: 'Repo Root', sub: 'file tree walk', x: 70, y: 110, w: 0 },
  { id: 'evidence', label: 'Evidence Collector', sub: 'manifest + AST clues', x: 210, y: 110, w: 1 },
  { id: 'frontend', label: 'Frontend Detector', sub: 'React · Next · Vue · Vite', x: 370, y: 50, w: 2 },
  { id: 'backend', label: 'Backend Detector', sub: 'FastAPI · Django · Express', x: 370, y: 170, w: 2 },
  { id: 'classifier', label: 'Repo Classifier', sub: 'Full-Stack / API / Static', x: 530, y: 110, w: 3 },
  { id: 'database', label: 'DB & Migrations', sub: 'Postgres · Prisma · Alembic', x: 700, y: 30, w: 4 },
  { id: 'infra', label: 'Infra Inspector', sub: 'Dockerfile · Compose · Nginx', x: 700, y: 110, w: 4 },
  { id: 'env', label: 'Env Extractor', sub: 'os.getenv · import.meta.env', x: 700, y: 190, w: 4 },
  { id: 'readiness', label: 'Readiness Scorer', sub: '0–100 + remediation list', x: 880, y: 110, w: 5 },
];

const DAG_LINKS: [string, string][] = [
  ['root', 'evidence'],
  ['evidence', 'frontend'],
  ['evidence', 'backend'],
  ['frontend', 'classifier'],
  ['backend', 'classifier'],
  ['classifier', 'database'],
  ['classifier', 'infra'],
  ['classifier', 'env'],
  ['database', 'readiness'],
  ['infra', 'readiness'],
  ['env', 'readiness'],
];

export interface AnalyzerPipelineDAGProps {
  data: ScannerAnalysisResult;
  scanning?: boolean;
  onTriggerRescan?: () => void;
}

export function AnalyzerPipelineDAG({
  data,
  scanning = false,
  onTriggerRescan,
}: AnalyzerPipelineDAGProps) {
  const [wave, setWave] = useState<number>(scanning ? 0 : 99);

  useEffect(() => {
    if (scanning) {
      setWave(0);
      const id = setInterval(() => {
        setWave((w) => (w < 6 ? w + 1 : 0));
      }, 420);
      return () => clearInterval(id);
    } else {
      setWave(99);
    }
  }, [scanning]);

  const byId = useMemo(
    () => Object.fromEntries(DAG_STAGES.map((s) => [s.id, s])),
    []
  );

  const findings: Record<string, string | undefined> = {
    root: 'cloned -> /workspace',
    evidence: '4 signal channels',
    frontend: data.components?.frontend
      ? `${data.components.frontend.framework} (${Math.round(
          (data.components.frontend.confidence || 0) * 100
        )}%)`
      : 'none',
    backend: data.components?.backend
      ? `${data.components.backend.framework} (${Math.round(
          (data.components.backend.confidence || 0) * 100
        )}%)`
      : 'none',
    classifier: data.classification,
    database: data.infrastructure?.database
      ? `${data.infrastructure.database}${
          data.infrastructure.migration_tool
            ? ' · ' + data.infrastructure.migration_tool
            : ''
        }`
      : 'none detected',
    infra: data.infrastructure
      ? [
          data.infrastructure.has_dockerfile ? 'Dockerfile ✓' : 'Dockerfile ✗',
          data.infrastructure.has_docker_compose ? 'Compose ✓' : 'Compose ✗',
        ].join(' · ')
      : '',
    env: `${(data.environment_variables || []).length} vars found`,
    readiness: `Score ${data.readiness_score}/100`,
  };

  return (
    <div className="rounded-md border border-zinc-800 bg-[#121215] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2.5">
          <Radar className="h-4 w-4 text-emerald-400" />
          <span className="text-xs font-mono uppercase tracking-wider text-zinc-200 font-semibold">
            9-Stage Heuristic &amp; AST Analyzer Pipeline
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-[11px] font-mono text-zinc-400">
            Zero LLM tokens · Deterministic sandbox execution
          </span>
          {onTriggerRescan && (
            <button
              type="button"
              onClick={onTriggerRescan}
              className="inline-flex items-center gap-1.5 rounded border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-[11px] font-mono text-zinc-200 transition-colors cursor-pointer"
            >
              <Play className="h-3 w-3 text-emerald-400" />
              Animate Scan Wave
            </button>
          )}
        </div>
      </div>

      <svg
        viewBox="0 -14 960 250"
        className="w-full h-auto select-none"
        role="img"
        aria-label="Analyzer 9-stage pipeline DAG"
      >
        {/* Cubic Bezier Links */}
        <g>
          {DAG_LINKS.map(([a, b]) => {
            const s = byId[a];
            const t = byId[b];
            const mx = (s.x + t.x) / 2;
            const pathD = `M ${s.x},${s.y} C ${mx},${s.y} ${mx},${t.y} ${t.x},${t.y}`;
            const done = wave > t.w;
            const active = wave === t.w;

            return (
              <path
                key={`${a}-${b}`}
                d={pathD}
                fill="none"
                stroke={active ? '#34d399' : done ? '#10b981' : '#27272a'}
                strokeWidth={active ? 2.2 : 1.6}
                opacity={done ? 0.65 : 1}
                className={active ? 'animate-service-flow' : undefined}
              />
            );
          })}
        </g>

        {/* Stage Nodes */}
        <g>
          {DAG_STAGES.map((s) => {
            const done = wave > s.w;
            const active = wave === s.w;
            const finding = findings[s.id];

            return (
              <g key={s.id} transform={`translate(${s.x},${s.y})`}>
                {active && (
                  <circle
                    r="28"
                    fill="none"
                    stroke="#34d399"
                    strokeWidth="2"
                    className="animate-service-scan"
                  />
                )}
                <circle
                  r="20"
                  fill="#09090b"
                  stroke={active ? '#34d399' : done ? '#10b981' : '#3f3f46'}
                  strokeWidth={active ? 2.2 : 1.6}
                />
                {done && !scanning ? (
                  <path
                    d="M-5 0.5 L-1.5 4 L5.5 -3.5"
                    fill="none"
                    stroke="#10b981"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ) : (
                  <circle
                    r="4"
                    fill={active ? '#34d399' : done ? '#10b981' : '#52525b'}
                  />
                )}
                <text
                  y="-28"
                  textAnchor="middle"
                  fill="#fafafa"
                  fontSize="11"
                  fontWeight="600"
                >
                  {s.label}
                </text>
                <text
                  y="34"
                  textAnchor="middle"
                  fill={done ? '#34d399' : '#71717a'}
                  fontSize="9.5"
                  fontFamily="monospace"
                >
                  {done && finding ? finding : s.sub}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}

/* ============================================================================
   3. Evidence Sunburst (3-Depth Radial Partition Chart)
   ============================================================================ */

const SUNBURST_CAT_META: {
  key: 'dependencies' | 'config_files' | 'folder_names' | 'source_files';
  label: string;
  color: string;
}[] = [
  { key: 'dependencies', label: 'Dependencies', color: '#10b981' },
  { key: 'config_files', label: 'Config files', color: '#818cf8' },
  { key: 'folder_names', label: 'Folder names', color: '#60a5fa' },
  { key: 'source_files', label: 'Source files', color: '#e4e4e7' },
];

const COMP_COLORS: Record<string, string> = {
  frontend: '#10b981',
  backend: '#818cf8',
};

const CAT_COLORS: Record<string, string> = Object.fromEntries(
  SUNBURST_CAT_META.map((c) => [c.key, c.color])
);

export function EvidenceSunburst({ data }: { data: ScannerAnalysisResult }) {
  const [hoveredArc, setHoveredArc] = useState<PartitionedSunburstArc | null>(null);

  const { arcs, totalSignals } = useMemo(() => {
    const comps = data.components || {};
    const children: SunburstNodeData[] = Object.entries(comps).map(([role, comp]) => {
      const ev = comp.evidence || {
        dependencies: [],
        config_files: [],
        folder_names: [],
        source_files: [],
      };
      const catChildren: SunburstNodeData[] = SUNBURST_CAT_META.map((cat) => {
        const items = ev[cat.key] || [];
        return {
          name: cat.label,
          cat: cat.key,
          comp: role,
          children: items.map((item) => ({
            name: String(item),
            value: 1,
            cat: cat.key,
            comp: role,
          })),
        };
      }).filter((c) => (c.children?.length || 0) > 0);

      return {
        name: `${role}: ${comp.framework}`,
        comp: role,
        children: catChildren,
      };
    });

    const tree: SunburstNodeData = { name: 'Signals', children };
    const computed = computeSunburstPartition(tree, 122);
    const leafCount = computed.filter((a) => a.depth === 3).length;
    return { arcs: computed, totalSignals: leafCount };
  }, [data]);

  const getArcFill = (arc: PartitionedSunburstArc) => {
    if (arc.depth === 1) return COMP_COLORS[arc.comp || 'frontend'] || '#10b981';
    if (arc.depth === 2) return CAT_COLORS[arc.cat || 'dependencies'] || '#a1a1aa';
    return CAT_COLORS[arc.cat || 'dependencies'] || '#d4d4d8';
  };

  return (
    <div className="flex flex-col sm:flex-row items-center gap-6">
      <div className="relative shrink-0">
        <svg
          viewBox="-130 -130 260 260"
          width={240}
          height={240}
          className="select-none"
        >
          <g>
            {arcs.map((arc, idx) => (
              <path
                key={`${arc.name}-${idx}`}
                d={arc.path}
                fill={getArcFill(arc)}
                fillOpacity={arc.depth === 3 ? 0.62 : arc.depth === 2 ? 0.82 : 0.95}
                stroke="#09090b"
                strokeWidth="1.2"
                onMouseEnter={() => setHoveredArc(arc)}
                onMouseLeave={() => setHoveredArc(null)}
                className="cursor-pointer transition-opacity hover:opacity-100"
              />
            ))}
          </g>
          <text
            textAnchor="middle"
            y="-3"
            fill="#fafafa"
            fontSize="20"
            fontWeight="700"
            fontFamily="monospace"
          >
            {totalSignals}
          </text>
          <text
            textAnchor="middle"
            y="13"
            fill="#71717a"
            fontSize="9.5"
            fontFamily="monospace"
          >
            SIGNALS
          </text>
        </svg>
      </div>

      <div className="flex-1 space-y-3 w-full">
        <div className="grid grid-cols-2 gap-2">
          {SUNBURST_CAT_META.map((c) => (
            <div
              key={c.key}
              className="flex items-center gap-2 rounded border border-zinc-800/80 bg-[#09090b] px-2.5 py-1.5 text-xs text-zinc-300"
            >
              <span
                className="h-2.5 w-2.5 rounded-sm shrink-0"
                style={{ backgroundColor: c.color }}
              />
              <span className="truncate">{c.label}</span>
            </div>
          ))}
        </div>

        <div className="rounded border border-zinc-800 bg-[#09090b] p-3 min-h-[68px] flex flex-col justify-center">
          {hoveredArc ? (
            <>
              <div className="text-[10px] font-mono uppercase tracking-wider text-emerald-400">
                {hoveredArc.comp || 'signal'}{' '}
                {hoveredArc.cat ? `· ${hoveredArc.cat.replace('_', ' ')}` : ''}
              </div>
              <div className="text-xs font-mono text-zinc-100 mt-0.5 break-all">
                {hoveredArc.name}
              </div>
            </>
          ) : (
            <div className="text-xs font-mono text-zinc-500">
              Hover any ring segment to inspect the exact file, dependency, or AST signal.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   4. Complete RepositoryScannerDAG Composite View
   ============================================================================ */

export interface RepositoryScannerDAGProps {
  initialRemediated?: boolean;
  repositoryId?: number;
}

export function RepositoryScannerDAG({
  initialRemediated = false,
  repositoryId = 101,
}: RepositoryScannerDAGProps) {
  const [showAfter, setShowAfter] = useState(initialRemediated);
  const [scanning, setScanning] = useState(false);
  const [liveAnalysis, setLiveAnalysis] = useState<ScannerAnalysisResult | null>(null);

  const data = liveAnalysis || (showAfter ? DEMO_ANALYSIS_AFTER : DEMO_ANALYSIS_BEFORE);
  const ghostScore = showAfter ? DEMO_ANALYSIS_BEFORE.readiness_score : null;

  const triggerScanWave = () => {
    setScanning(true);
    emitServicePacket(
      ['web', 'api', 'sandbox', 'analyzer', 'api', 'web'],
      'analyzer',
      `POST /github/analyze (${data.readiness_score}/100)`
    );
    servicesApi
      .analyzeRepository(repositoryId)
      .then((res) => {
        if (res && typeof res.readiness_score === 'number') {
          setLiveAnalysis(res);
        }
      })
      .catch(() => {
        // Fallback to deterministic demo dataset when sandbox/GitHub token not active
      })
      .finally(() => {
        setTimeout(() => setScanning(false), 2200);
      });
  };

  return (
    <div className="space-y-6">
      {/* Top Control Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-zinc-800 bg-[#121215] p-5">
        <div>
          <div className="inline-flex items-center gap-2 rounded border border-zinc-800 bg-[#09090b] px-2.5 py-1 text-[11px] font-mono uppercase tracking-wider text-zinc-300 mb-2">
            <FileCode2 className="h-3.5 w-3.5 text-emerald-400" />
            Service 02 · Repository Scanner &amp; Readiness Engine
          </div>
          <h3 className="text-lg font-semibold text-zinc-100 tracking-tight">
            Classification: <span className="text-emerald-400">{data.classification}</span>
          </h3>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border border-zinc-800 bg-[#09090b] p-1">
            <button
              type="button"
              onClick={() => {
                setShowAfter(false);
                emitServicePacket(['sandbox', 'analyzer', 'api'], 'analyzer', 'Initial Scan (58/100)');
              }}
              className={`rounded px-3 py-1.5 text-xs font-mono transition-colors cursor-pointer ${
                !showAfter
                  ? 'bg-zinc-800 text-zinc-100 font-semibold'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Initial Scan (58)
            </button>
            <button
              type="button"
              onClick={() => {
                setShowAfter(true);
                emitServicePacket(['sandbox', 'analyzer', 'api'], 'analyzer', 'Post-Remediation Scan (94/100)');
              }}
              className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-mono transition-colors cursor-pointer ${
                showAfter
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-semibold'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Sparkles className="h-3 w-3" />
              After Agent Fixes (94)
            </button>
          </div>

          <button
            type="button"
            onClick={triggerScanWave}
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3 py-2 text-xs font-mono text-zinc-200 transition-colors cursor-pointer"
          >
            <RotateCcw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin text-emerald-400' : ''}`} />
            Re-run DAG
          </button>
        </div>
      </div>

      {/* 9-Stage Pipeline DAG */}
      <AnalyzerPipelineDAG
        data={data}
        scanning={scanning}
        onTriggerRescan={triggerScanWave}
      />

      {/* Gauge + Evidence Sunburst Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 rounded-md border border-zinc-800 bg-[#121215] p-5 flex flex-col justify-between">
          <div>
            <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
              Deployment Readiness Score
            </span>
            <h4 className="text-sm font-semibold text-zinc-100 mt-0.5">
              Weighted Architecture Audit
            </h4>
          </div>
          <div className="my-2">
            <ReadinessGauge value={data.readiness_score} ghost={ghostScore} />
          </div>
          <p className="text-xs text-zinc-400 text-center">
            Evaluates Dockerfiles, Compose orchestration, health endpoints, CORS, and env documentation.
          </p>
        </div>

        <div className="lg:col-span-8 rounded-md border border-zinc-800 bg-[#121215] p-5 flex flex-col justify-between">
          <div className="mb-3">
            <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
              Multi-Channel Heuristic Clues
            </span>
            <h4 className="text-sm font-semibold text-zinc-100 mt-0.5">
              Evidence Sunburst (Inner: Component &rarr; Middle: Channel &rarr; Outer: File/Package)
            </h4>
          </div>
          <EvidenceSunburst data={data} />
        </div>
      </div>

      {/* Detected Components & Infrastructure Tiles */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Detected Components */}
        <div className="rounded-md border border-zinc-800 bg-[#121215] p-5 space-y-4">
          <div>
            <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
              Stack Fingerprinting
            </span>
            <h4 className="text-sm font-semibold text-zinc-100 mt-0.5">
              Detected Components &amp; Runtime Commands
            </h4>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {(['frontend', 'backend'] as const).map((role) => {
              const comp = data.components[role];
              const confPct = Math.round(comp.confidence * 100);
              return (
                <div
                  key={role}
                  className="rounded-md border border-zinc-800 bg-[#09090b] p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] font-mono uppercase text-zinc-300">
                      {role}
                    </span>
                    <span className="text-xs font-mono text-emerald-400 font-semibold">
                      {confPct}% confidence
                    </span>
                  </div>
                  <div>
                    <div className="text-base font-semibold text-zinc-100">
                      {comp.framework}
                    </div>
                    <div className="text-xs font-mono text-zinc-400">
                      {comp.language} · <code className="text-zinc-300">{comp.path}</code> · :{comp.port}
                    </div>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 rounded-full transition-all duration-500"
                      style={{ width: `${confPct}%` }}
                    />
                  </div>
                  <div className="pt-1 border-t border-zinc-800/80 text-[11px] font-mono text-zinc-400 truncate">
                    $ <span className="text-zinc-200">{comp.start_cmd}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Infrastructure & Environment Matrix */}
        <div className="rounded-md border border-zinc-800 bg-[#121215] p-5 space-y-4">
          <div>
            <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
              Container &amp; Runtime Readiness
            </span>
            <h4 className="text-sm font-semibold text-zinc-100 mt-0.5">
              Infrastructure Artifacts &amp; Environment Variables
            </h4>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            {[
              { label: 'Dockerfile', ok: data.infrastructure.has_dockerfile, val: data.infrastructure.has_dockerfile ? 'Present' : 'Missing' },
              { label: 'Compose', ok: data.infrastructure.has_docker_compose, val: data.infrastructure.has_docker_compose ? 'Present' : 'Missing' },
              { label: 'Nginx', ok: data.infrastructure.has_nginx_config, val: data.infrastructure.has_nginx_config ? 'Configured' : 'None' },
              { label: 'Database', ok: true, val: data.infrastructure.database },
              { label: 'Migrations', ok: true, val: data.infrastructure.migration_tool },
            ].map((tile) => (
              <div
                key={tile.label}
                className={`rounded border p-2.5 ${
                  tile.ok
                    ? 'border-emerald-500/30 bg-emerald-500/[0.05]'
                    : 'border-rose-500/30 bg-rose-500/[0.05]'
                }`}
              >
                <div className="text-[10px] font-mono uppercase text-zinc-400">
                  {tile.label}
                </div>
                <div
                  className={`text-xs font-mono font-semibold mt-1 ${
                    tile.ok ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {tile.val}
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {data.environment_variables.map((ev) => (
              <div
                key={ev.key}
                className="flex items-center justify-between rounded border border-zinc-800 bg-[#09090b] px-3 py-2 text-xs font-mono"
              >
                <div>
                  <div className="text-zinc-100 font-semibold">{ev.key}</div>
                  <div className="text-[10px] text-zinc-500">{ev.source}</div>
                </div>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] ${
                    ev.required && !ev.has_default
                      ? 'bg-indigo-500/10 text-indigo-400 border border-indigo-500/20'
                      : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {ev.required ? 'required' : 'optional'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Diagnostic Issues List */}
      <div className="rounded-md border border-zinc-800 bg-[#121215] p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
              Diagnostic Findings ({data.issues.length})
            </span>
            <h4 className="text-sm font-semibold text-zinc-100 mt-0.5">
              Detected Blockers &amp; Recommended Remediations
            </h4>
          </div>
          {showAfter && (
            <span className="inline-flex items-center gap-1.5 rounded border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-mono text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />5 Blocking Issues Auto-Resolved
            </span>
          )}
        </div>

        <div className="space-y-2.5">
          {data.issues.map((iss, idx) => (
            <div
              key={idx}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-md border border-zinc-800 bg-[#09090b] p-3.5"
            >
              <div className="flex items-start gap-3">
                {iss.severity === 'error' ? (
                  <XCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                ) : iss.severity === 'warning' ? (
                  <AlertTriangle className="h-4 w-4 text-indigo-400 shrink-0 mt-0.5" />
                ) : (
                  <Info className="h-4 w-4 text-zinc-400 shrink-0 mt-0.5" />
                )}
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-zinc-100">
                      {iss.message}
                    </span>
                    <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] font-mono text-zinc-400">
                      {iss.component}
                    </span>
                  </div>
                  <div className="text-xs text-zinc-400 mt-1">
                    Fix: <span className="text-zinc-300">{iss.remediation}</span>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

