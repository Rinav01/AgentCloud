'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  HardDrive,
  Play,
  RotateCcw,
  Shield,
  Terminal,
} from 'lucide-react';
import {
  DEMO_SANDBOX_TIMELINE,
  DEMO_SANDBOX_LOGS,
  DEMO_SANDBOX_PROCESSES,
  DEMO_SECURITY_CONTROLS,
  emitServicePacket,
  type SandboxMetricSample,
  type SecurityIsolationControl,
} from '@/lib/services/serviceSimStore';
import {
  buildMonotoneAreaAndLine,
  packProcessBubbles,
  type PackedProcessBubble,
  type ProcessBubbleInput,
} from '@/lib/services/svgChartUtils';
import { servicesApi } from '@/lib/api/servicesApi';

/* ============================================================================
   1. Live Monotone Area Chart (Ported from S9 in demo HTML)
   ============================================================================ */

export interface LiveMetricChartProps {
  title: string;
  unit: string;
  color: string;
  samples: SandboxMetricSample[];
  accessor: (s: SandboxMetricSample) => number;
  yMax: number;
  subtitle?: string;
}

export function LiveMetricChart({
  title,
  unit,
  color,
  samples,
  accessor,
  yMax,
  subtitle,
}: LiveMetricChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const w = 360;
  const h = 136;
  const pad = { l: 34, r: 10, t: 12, b: 22 };
  const iw = w - pad.l - pad.r;
  const ih = h - pad.t - pad.b;

  const latest = samples.length ? accessor(samples[samples.length - 1]) : 0;
  const peak = samples.reduce((m, s) => Math.max(m, accessor(s)), 0);
  const maxVal = Math.max(yMax, peak * 1.15, 1);

  const points: [number, number][] = useMemo(() => {
    if (samples.length === 0) return [];
    const maxIndex = Math.max(1, samples.length - 1);
    return samples.map((s, idx) => {
      const x = pad.l + (idx / maxIndex) * iw;
      const val = Math.max(0, Math.min(maxVal, accessor(s)));
      const y = pad.t + ih - (val / maxVal) * ih;
      return [x, y];
    });
  }, [samples, accessor, maxVal, iw, ih, pad.l, pad.t]);

  const { linePath, areaPath } = useMemo(
    () => buildMonotoneAreaAndLine(points, pad.t + ih),
    [points, pad.t, ih]
  );

  const gradId = `metricGrad-${title.replace(/\W+/g, '')}`;
  const activePoint = hoverIdx != null && points[hoverIdx] ? points[hoverIdx] : null;
  const activeSample = hoverIdx != null && samples[hoverIdx] ? samples[hoverIdx] : null;

  return (
    <div className="rounded-md border border-zinc-800 bg-surface p-4 flex flex-col justify-between">
      <div className="flex items-start justify-between gap-2 mb-2">
        <div>
          <div className="text-xs font-semibold text-zinc-200">{title}</div>
          <div className="text-[11px] font-mono text-zinc-500">
            {subtitle || `peak ${peak.toFixed(1)}${unit}`}
          </div>
        </div>
        <div className="font-mono text-lg font-bold" style={{ color }}>
          {latest.toFixed(unit === '%' || unit === ' MB' ? 1 : 0)}
          <span className="text-xs text-zinc-400 ml-0.5">{unit}</span>
        </div>
      </div>

      <div className="relative">
        <svg
          viewBox={`0 0 ${w} ${h}`}
          className="w-full h-auto select-none overflow-visible"
          onMouseMove={(e) => {
            if (samples.length === 0) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = ((e.clientX - rect.left) / rect.width) * w - pad.l;
            const ratio = Math.max(0, Math.min(1, relX / iw));
            const idx = Math.round(ratio * (samples.length - 1));
            setHoverIdx(idx);
          }}
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.35" />
              <stop offset="100%" stopColor={color} stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Horizontal Y Grid Ticks */}
          {[0, 0.5, 1].map((t) => {
            const val = maxVal * (1 - t);
            const y = pad.t + t * ih;
            return (
              <g key={t}>
                <line
                  x1={pad.l}
                  x2={w - pad.r}
                  y1={y}
                  y2={y}
                  stroke="#27272a"
                  strokeDasharray="2 3"
                />
                <text
                  x={pad.l - 5}
                  y={y + 3}
                  textAnchor="end"
                  fill="#71717a"
                  fontSize="9"
                  fontFamily="monospace"
                >
                  {Math.round(val)}
                </text>
              </g>
            );
          })}

          {/* Area & Smooth Curve */}
          {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
          {linePath && (
            <path
              d={linePath}
              fill="none"
              stroke={color}
              strokeWidth="2"
              strokeLinecap="round"
            />
          )}

          {/* Latest Pulse Dot */}
          {points.length > 0 && (
            <circle
              cx={points[points.length - 1][0]}
              cy={points[points.length - 1][1]}
              r="3.5"
              fill={color}
            />
          )}

          {/* Hover Crosshair */}
          {activePoint && (
            <g>
              <line
                x1={activePoint[0]}
                x2={activePoint[0]}
                y1={pad.t}
                y2={pad.t + ih}
                stroke="#52525b"
                strokeDasharray="2 2"
              />
              <circle
                cx={activePoint[0]}
                cy={activePoint[1]}
                r="4.5"
                fill="#09090b"
                stroke={color}
                strokeWidth="2"
              />
            </g>
          )}
        </svg>

        {activeSample && (
          <div className="mt-1 flex items-center justify-between rounded border border-zinc-800 bg-canvas px-2.5 py-1 text-[10px] font-mono text-zinc-300">
            <span>t={activeSample.t}s · {activeSample.state}</span>
            <span style={{ color }} className="font-semibold">
              {accessor(activeSample).toFixed(1)}
              {unit}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/* ============================================================================
   2. Lifecycle Ribbon (Ported from Bv in demo HTML)
   ============================================================================ */

const LIFECYCLE_STATIONS = [
  'CREATED',
  'PREPARING',
  'BUILDING',
  'STARTING',
  'HEALTH_CHECK',
  'FUNCTIONAL_TEST',
  'COLLECTING',
  'RUNNING',
];

export function LifecycleRibbon({
  samples,
  currentState,
}: {
  samples: SandboxMetricSample[];
  currentState: string;
}) {
  const reachedSet = useMemo(() => {
    const s = new Set(samples.map((x) => x.state));
    s.add(currentState);
    return s;
  }, [samples, currentState]);

  const curIdx = LIFECYCLE_STATIONS.indexOf(currentState);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
        {LIFECYCLE_STATIONS.map((st, idx) => {
          const isCurrent = st === currentState;
          const isDone = reachedSet.has(st) || (curIdx >= 0 && idx < curIdx);

          return (
            <div
              key={st}
              className={`rounded border p-2.5 text-center transition-[color,background-color,border-color,opacity,transform,box-shadow] ${
                isCurrent
                  ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-300'
                  : isDone
                  ? 'border-zinc-700 bg-canvas text-zinc-200'
                  : 'border-zinc-800/70 bg-canvas/50 text-zinc-500'
              }`}
            >
              <div className="flex items-center justify-center mb-1.5">
                <span
                  className={`h-2 w-2 rounded-full ${
                    isCurrent
                      ? 'bg-emerald-400 animate-ping'
                      : isDone
                      ? 'bg-emerald-500'
                      : 'bg-zinc-700'
                  }`}
                />
              </div>
              <div className="text-[10px] font-mono font-semibold truncate">
                {st.replace('_', ' ')}
              </div>
            </div>
          );
        })}
      </div>

      {/* Proportional Striped Ribbon Bar */}
      <div className="flex h-2.5 w-full overflow-hidden rounded-full border border-zinc-800 bg-canvas">
        {LIFECYCLE_STATIONS.map((st, idx) => {
          const isCurrent = st === currentState;
          const isDone = reachedSet.has(st) || (curIdx >= 0 && idx < curIdx);
          return (
            <div
              key={st}
              className={`flex-1 border-r border-zinc-900 last:border-r-0 transition-[color,background-color,border-color,opacity,transform,box-shadow] ${
                isCurrent
                  ? 'animate-service-stripes'
                  : isDone
                  ? 'bg-emerald-500/75'
                  : 'bg-zinc-900'
              }`}
              title={st}
            />
          );
        })}
      </div>
    </div>
  );
}

/* ============================================================================
   3. 6-Point Isolation Shield & Circle-Packed Process Bubbles
   ============================================================================ */

export function IsolationShieldCard({
  controls = DEMO_SECURITY_CONTROLS,
}: {
  controls?: SecurityIsolationControl[];
}) {
  const activeCount = controls.filter((c) => c.active).length;

  return (
    <div className="rounded-md border border-zinc-800 bg-surface p-5 flex flex-col justify-between">
      <div className="flex items-center justify-between mb-4">
        <div>
          <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
            Container Hardening · GET /sandboxes/&#123;id&#125;/security
          </span>
          <h4 className="text-sm font-semibold text-zinc-100 mt-0.5">
            6-Point Kernel Isolation Shield
          </h4>
        </div>
        <div className="inline-flex items-center gap-1.5 rounded border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-mono text-emerald-400 font-semibold">
          <Shield className="h-3.5 w-3.5" />
          {activeCount}/{controls.length} Enforced
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {controls.map((ctrl) => (
          <div
            key={ctrl.key}
            className="flex items-start gap-2.5 rounded border border-zinc-800 bg-canvas p-3"
          >
            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-semibold text-zinc-100">
                {ctrl.label}
              </div>
              <div className="text-[11px] font-mono text-zinc-400 mt-0.5">
                {ctrl.detail}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ProcessBubblesCard({
  processes = DEMO_SANDBOX_PROCESSES,
}: {
  processes?: ProcessBubbleInput[];
}) {
  const [hoveredProc, setHoveredProc] = useState<PackedProcessBubble | null>(null);
  const packed = useMemo(() => packProcessBubbles(processes, 230), [processes]);

  return (
    <div className="rounded-md border border-zinc-800 bg-surface p-5 flex flex-col justify-between">
      <div className="flex items-center justify-between mb-3">
        <div>
          <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
            Container Cgroup Tree · GET /sandboxes/&#123;id&#125;/processes
          </span>
          <h4 className="text-sm font-semibold text-zinc-100 mt-0.5">
            Processes Inside Sandbox (Sized by RAM · Shaded by CPU)
          </h4>
        </div>
        <span className="rounded border border-zinc-800 bg-canvas px-2 py-0.5 text-[11px] font-mono text-zinc-300">
          {processes.length} PIDs
        </span>
      </div>

      <div className="flex flex-col sm:flex-row items-center gap-5">
        <svg
          viewBox="0 0 230 230"
          width={210}
          height={210}
          className="shrink-0 select-none"
        >
          <circle
            cx="115"
            cy="115"
            r="108"
            fill="#09090b"
            stroke="#27272a"
            strokeDasharray="4 4"
          />
          {packed.map((b) => {
            const isHot = b.cpu >= 4;
            const strokeColor = isHot ? '#10b981' : '#818cf8';
            return (
              <g
                key={b.pid}
                transform={`translate(${b.x},${b.y})`}
                onMouseEnter={() => setHoveredProc(b)}
                onMouseLeave={() => setHoveredProc(null)}
                className="cursor-pointer"
              >
                <circle
                  r={b.r}
                  fill={isHot ? 'rgba(16, 185, 129, 0.16)' : 'rgba(129, 140, 248, 0.14)'}
                  stroke={strokeColor}
                  strokeWidth="1.6"
                />
                <text
                  textAnchor="middle"
                  y="-2"
                  fill="#fafafa"
                  fontSize={Math.max(9, Math.min(12, b.r * 0.34))}
                  fontFamily="monospace"
                  fontWeight="600"
                >
                  {b.name}
                </text>
                {b.r > 26 && (
                  <text
                    textAnchor="middle"
                    y="11"
                    fill="#a1a1aa"
                    fontSize="9"
                    fontFamily="monospace"
                  >
                    {b.mem_mb}MB
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        <div className="flex-1 w-full space-y-2">
          {processes.map((p) => (
            <div
              key={p.pid}
              onMouseEnter={() => {
                const found = packed.find((x) => x.pid === p.pid);
                if (found) setHoveredProc(found);
              }}
              className={`flex items-center justify-between rounded border px-3 py-1.5 text-xs font-mono transition-colors ${
                hoveredProc?.pid === p.pid
                  ? 'border-emerald-500/50 bg-emerald-500/10 text-zinc-100'
                  : 'border-zinc-800 bg-canvas text-zinc-300'
              }`}
            >
              <span className="truncate">
                <strong className="text-zinc-100">PID {p.pid}</strong> · {p.name}
              </span>
              <span className="text-zinc-400 shrink-0 ml-2">
                {p.cpu}% · {p.mem_mb}MB
              </span>
            </div>
          ))}

          {hoveredProc && (
            <div className="rounded border border-zinc-800 bg-canvas px-3 py-2 text-[11px] font-mono text-zinc-400 truncate">
              $ <span className="text-emerald-300">{hoveredProc.cmd}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   4. Complete SandboxVitalsDashboard Composite View
   ============================================================================ */

export function SandboxVitalsDashboard({
  sandboxId = 'a9f3c1e204b7',
}: {
  sandboxId?: string;
}) {
  const [stepIdx, setStepIdx] = useState<number>(DEMO_SANDBOX_TIMELINE.length - 1);
  const [playing, setPlaying] = useState<boolean>(false);
  const [liveProcesses, setLiveProcesses] = useState<ProcessBubbleInput[]>(DEMO_SANDBOX_PROCESSES);
  const [liveLogs, setLiveLogs] = useState<string[]>(DEMO_SANDBOX_LOGS);

  useEffect(() => {
    let cancelled = false;
    servicesApi
      .getSandboxProcesses(sandboxId)
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res) ? res : res?.processes;
        if (Array.isArray(list) && list.length > 0) {
          setLiveProcesses(list);
        }
      })
      .catch(() => {});

    servicesApi
      .getSandboxLogs(sandboxId, 50)
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res) ? res : res?.logs;
        if (Array.isArray(list) && list.length > 0) {
          setLiveLogs(
            list.map((item) =>
              typeof item === 'string' ? item : item.message || JSON.stringify(item)
            )
          );
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [sandboxId]);

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      setStepIdx((prev) => {
        if (prev + 1 >= DEMO_SANDBOX_TIMELINE.length) {
          setPlaying(false);
          return DEMO_SANDBOX_TIMELINE.length - 1;
        }
        return prev + 1;
      });
    }, 650);
    return () => clearInterval(id);
  }, [playing]);

  const visibleSamples = useMemo(
    () => DEMO_SANDBOX_TIMELINE.slice(0, Math.max(1, stepIdx + 1)),
    [stepIdx]
  );
  const current = visibleSamples[visibleSamples.length - 1];

  const handleReplay = () => {
    setStepIdx(0);
    setPlaying(true);
    emitServicePacket(
      ['web', 'api', 'tester', 'runtime', 'tester', 'api', 'web'],
      'sandbox',
      'Sandbox Build + Health Probe'
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-zinc-800 bg-surface p-5">
        <div>
          <div className="inline-flex items-center gap-2 rounded border border-zinc-800 bg-canvas px-2.5 py-1 text-[11px] font-mono uppercase tracking-wider text-zinc-300 mb-2">
            <Activity className="h-3.5 w-3.5 text-blue-400" />
            Service 03 · Isolated Sandbox Tester &amp; Telemetry
          </div>
          <h3 className="text-lg font-semibold text-zinc-100 tracking-tight">
            Container <code className="font-mono text-emerald-400">a9f3c1e204b7</code> · State:{' '}
            <span className="text-emerald-400 font-mono">{current.state}</span>
          </h3>
        </div>

        <button
          type="button"
          onClick={handleReplay}
          className="inline-flex items-center gap-2 rounded-md border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3.5 py-2 text-xs font-mono text-zinc-100 transition-colors cursor-pointer"
        >
          {playing ? (
            <>
              <RotateCcw className="h-3.5 w-3.5 animate-spin text-emerald-400" />
              Simulating Boot ({current.t}s)...
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5 text-emerald-400" />
              Replay Sandbox Lifecycle
            </>
          )}
        </button>
      </div>

      {/* 4 Vitals Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-md border border-zinc-800 bg-surface p-4">
          <div className="text-[11px] font-mono uppercase text-zinc-400">
            Sandbox State
          </div>
          <div className="mt-2 flex items-center gap-2 font-mono text-lg font-bold text-emerald-400">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 animate-pulse" />
            {current.state}
          </div>
          <div className="mt-1 text-xs font-mono text-zinc-500">
            Image: agentcloud-sandbox:latest
          </div>
        </div>

        <div className="rounded-md border border-zinc-800 bg-surface p-4">
          <div className="text-[11px] font-mono uppercase text-zinc-400">
            Elapsed vs TTL Cap
          </div>
          <div className="mt-2 font-mono text-lg font-bold text-zinc-100">
            {current.t}.4s <span className="text-xs font-normal text-zinc-500">/ 1800s max</span>
          </div>
          <div className="mt-1 text-xs font-mono text-zinc-500">
            Auto-reaper armed (30m hard limit)
          </div>
        </div>

        <div className="rounded-md border border-zinc-800 bg-surface p-4">
          <div className="text-[11px] font-mono uppercase text-zinc-400">
            HTTP /health Probe
          </div>
          <div className="mt-2 font-mono text-lg font-bold text-emerald-400">
            200 OK · 11.4ms
          </div>
          <div className="mt-1 text-xs font-mono text-zinc-500">
            GET http://127.0.0.1:8000/health
          </div>
        </div>

        <div className="rounded-md border border-zinc-800 bg-surface p-4">
          <div className="text-[11px] font-mono uppercase text-zinc-400">
            Network I/O (Clone Window)
          </div>
          <div className="mt-2 font-mono text-lg font-bold text-zinc-100">
            {(current.net_rx_kb / 1024).toFixed(2)} MB{' '}
            <span className="text-xs font-normal text-zinc-400">RX</span>
          </div>
          <div className="mt-1 text-xs font-mono text-zinc-500">
            TX: {current.net_tx_kb} KB · Now air-gapped
          </div>
        </div>
      </div>

      {/* 3 Live Monotone Area Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <LiveMetricChart
          title="CPU Utilization"
          unit="%"
          color="#10b981"
          samples={visibleSamples}
          accessor={(s) => s.cpu}
          yMax={100}
          subtitle="1.0 vCPU quota enforced"
        />
        <LiveMetricChart
          title="Memory RSS"
          unit=" MB"
          color="#818cf8"
          samples={visibleSamples}
          accessor={(s) => s.mem_mb}
          yMax={512}
          subtitle="512 MB cgroup hard cap"
        />
        <LiveMetricChart
          title="Active Processes"
          unit=" pids"
          color="#60a5fa"
          samples={visibleSamples}
          accessor={(s) => s.pids}
          yMax={24}
          subtitle="64 PID fork-bomb ceiling"
        />
      </div>

      {/* Lifecycle Ribbon */}
      <div className="rounded-md border border-zinc-800 bg-surface p-5">
        <div className="flex items-center justify-between mb-3">
          <div>
            <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
              State Machine Progression
            </span>
            <h4 className="text-sm font-semibold text-zinc-100 mt-0.5">
              8-Stage Sandbox Verification Lifecycle
            </h4>
          </div>
          <span className="text-xs font-mono text-emerald-400">
            All functional &amp; health probes passing
          </span>
        </div>
        <LifecycleRibbon samples={visibleSamples} currentState={current.state} />
      </div>

      {/* Shield + Process Bubbles */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <IsolationShieldCard />
        <ProcessBubblesCard processes={liveProcesses} />
      </div>

      {/* Live Container Log Tape */}
      <div className="rounded-md border border-zinc-800 bg-surface overflow-hidden">
        <div className="flex items-center justify-between border-b border-zinc-800 bg-canvas px-4 py-2.5">
          <div className="flex items-center gap-2 text-xs font-mono text-zinc-300">
            <Terminal className="h-3.5 w-3.5 text-emerald-400" />
            <span>sandbox://{sandboxId}/stdout · GET /sandboxes/&#123;id&#125;/logs</span>
          </div>
          <span className="text-[11px] font-mono text-zinc-500">
            {liveLogs.length} lines captured
          </span>
        </div>
        <div className="p-4 font-mono text-xs space-y-1.5 bg-canvas/80 max-h-56 overflow-y-auto">
          {liveLogs.slice(
            0,
            Math.max(3, Math.round(((stepIdx + 1) / DEMO_SANDBOX_TIMELINE.length) * liveLogs.length))
          ).map((line, i) => (
            <div key={i} className="text-zinc-300 leading-relaxed">
              <span className="text-zinc-600 select-none mr-3">
                {String(i + 1).padStart(2, '0')}
              </span>
              <span
                className={
                  line.includes('200 OK') || line.includes('201 Created') || line.includes('HEALTHY')
                    ? 'text-emerald-400'
                    : 'text-zinc-300'
                }
              >
                {line}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

