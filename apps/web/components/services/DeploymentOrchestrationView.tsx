'use client';

import React, { useState, useEffect } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Lock,
  Play,
  Rocket,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { emitServicePacket } from '@/lib/services/serviceSimStore';

/* ============================================================================
   1. 7-Stop Deployment Stage Rail & Timing Waterfall (Ported from Td & Nd)
   ============================================================================ */

export interface DeployStageMeta {
  key: string;
  label: string;
  sub: string;
  durSec: number;
}

export const DEPLOY_STAGES: DeployStageMeta[] = [
  { key: 'REPO_INPUT_RECEIVED', label: 'Repo received', sub: 'URL & branch validated', durSec: 0.4 },
  { key: 'SCANNING_REPO', label: 'Scanning', sub: 'AST scan · Sandbox install skipped (installed during build)', durSec: 1.8 },
  { key: 'CONFIG_GENERATED', label: 'Config ready', sub: 'Dockerfile & .dockerignore ready', durSec: 4.2 },
  { key: 'TESTING_IN_SANDBOX', label: 'Building & Testing', sub: 'Install + build + container /health probe', durSec: 6.4 },
  { key: 'VERIFICATION_PASSED', label: 'Passed', sub: '200 OK · readiness verified', durSec: 0.9 },
  { key: 'DEPLOYING_APPLICATION', label: 'Deploying', sub: 'Promoting container to :8080', durSec: 1.6 },
  { key: 'LIVE', label: 'Live', sub: 'Public HTTPS ingress active', durSec: 0.5 },
];

export function DeploymentStageRail({
  activeIdx,
  onSelectStage,
  port = 8080,
  readinessScore = 94,
}: {
  activeIdx: number;
  onSelectStage?: (idx: number) => void;
  port?: number;
  readinessScore?: number;
}) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
      {DEPLOY_STAGES.map((st, idx) => {
        const isDone = idx < activeIdx || activeIdx === DEPLOY_STAGES.length - 1;
        const isCurrent = idx === activeIdx && activeIdx < DEPLOY_STAGES.length - 1;
        const dynamicSub =
          st.key === 'VERIFICATION_PASSED'
            ? `200 OK · readiness ${readinessScore}/100`
            : st.key === 'DEPLOYING_APPLICATION'
              ? `Promoting container to :${port}`
              : st.sub;

        return (
          <div
            key={st.key}
            onClick={() => onSelectStage?.(idx)}
            className={`rounded-md border p-3 transition-[color,background-color,border-color,opacity,transform,box-shadow] cursor-pointer flex flex-col justify-between ${isCurrent
              ? 'border-emerald-500 bg-emerald-500/15'
              : isDone
                ? 'border-emerald-500/40 bg-emerald-500/[0.05]'
                : 'border-zinc-800 bg-canvas opacity-60'
              }`}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-mono text-zinc-400">
                0{idx + 1}
              </span>
              {isCurrent ? (
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 animate-ping" />
              ) : isDone ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <span className="h-2 w-2 rounded-full bg-zinc-700" />
              )}
            </div>
            <div>
              <div className="text-xs font-semibold text-zinc-100">
                {st.label}
              </div>
              <div className="text-[10px] font-mono text-zinc-400 mt-0.5 line-clamp-1">
                {dynamicSub}
              </div>
            </div>
            <div className="mt-2 pt-1.5 border-t border-zinc-800/80 text-[10px] font-mono text-emerald-400">
              {idx <= activeIdx ? `${st.durSec.toFixed(1)}s` : 'pending'}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function DeploymentWaterfall({ activeIdx }: { activeIdx: number }) {
  const totalSec = DEPLOY_STAGES.reduce((s, x) => s + x.durSec, 0);
  const bars = DEPLOY_STAGES.reduce<
    Array<{ key: string; label: string; durSec: number; startPct: number; widthPct: number }>
  >((acc, st) => {
    const prevEnd =
      acc.length > 0
        ? acc[acc.length - 1].startPct + acc[acc.length - 1].widthPct
        : 0;
    const widthPct = Math.max(4, (st.durSec / totalSec) * 100);
    acc.push({
      key: st.key,
      label: st.label,
      durSec: st.durSec,
      startPct: prevEnd,
      widthPct,
    });
    return acc;
  }, []);

  return (
    <div className="space-y-2">
      {bars.map((st, idx) => {
        const reached = idx <= activeIdx;

        return (
          <div key={st.key} className="grid grid-cols-12 items-center gap-3 text-xs font-mono">
            <div className="col-span-4 sm:col-span-3 truncate text-zinc-300">
              {st.label}
            </div>
            <div className="col-span-6 sm:col-span-7 h-2.5 rounded-full bg-canvas border border-zinc-800 relative overflow-hidden">
              {reached && (
                <div
                  className="absolute top-0 bottom-0 rounded-full bg-emerald-500/80 transition-[color,background-color,border-color,opacity,transform,box-shadow] duration-500"
                  style={{
                    left: `${st.startPct}%`,
                    width: `${st.widthPct}%`,
                  }}
                />
              )}
            </div>
            <div className="col-span-2 text-right text-zinc-400">
              {reached ? `${st.durSec.toFixed(1)}s` : '—'}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ============================================================================
   2. Confetti Burst + Verified Live App Card (Ported from Pd & Ed in demo HTML)
   ============================================================================ */

export function ConfettiBurst({ active }: { active: boolean }) {
  if (!active) return null;
  const colors = ['#10b981', '#34d399', '#818cf8', '#60a5fa', '#fafafa'];
  const pieces = Array.from({ length: 28 }, (_, i) => ({
    id: i,
    left: (i * 37) % 100,
    delay: (i % 7) * 0.08,
    dur: 1.8 + (i % 5) * 0.25,
    color: colors[i % colors.length],
  }));

  return (
    <div
      className="pointer-events-none absolute inset-0 overflow-hidden z-20"
      aria-hidden="true"
    >
      {pieces.map((p) => (
        <span
          key={p.id}
          className="absolute top-0 h-2.5 w-1.5 rounded-xs animate-service-confetti"
          style={{
            left: `${p.left}%`,
            backgroundColor: p.color,
            animationDelay: `${p.delay}s`,
            animationDuration: `${p.dur}s`,
          }}
        />
      ))}
    </div>
  );
}

export interface LiveStackCardItem {
  category: string;
  badge: string;
  title: string;
  subtitle?: string;
  fillClass?: string;
}

const DEFAULT_STACK_CARDS: LiveStackCardItem[] = [
  {
    category: 'Application Component',
    badge: '● awaiting scan',
    title: 'Loading Repo Scanner AST...',
    subtitle: 'Inspecting repository manifest & entrypoints',
    fillClass: 'w-2/3',
  },
  {
    category: 'Database Binding',
    badge: '● awaiting scan',
    title: 'Loading Database Detection...',
    subtitle: 'Checking ORM & driver dependencies',
    fillClass: 'w-3/4',
  },
  {
    category: 'Environment & Infra',
    badge: '● awaiting scan',
    title: 'Loading Infrastructure...',
    subtitle: 'Checking Dockerfiles & required env vars',
    fillClass: 'w-1/2',
  },
];

export function VerifiedLiveAppCard({
  url = 'https://tasktrack.apps.agentcloud.dev',
  displayUrl,
  repoName = 'acme/tasktrack',
  branch = 'main',
  score = 94,
  port = 3000,
  probeStatus = '200 OK',
  probeLatencyMs = 11.4,
  stackCards = DEFAULT_STACK_CARDS,
  celebrate = false,
}: {
  url?: string;
  displayUrl?: string;
  repoName?: string;
  branch?: string;
  score?: number;
  /** null means "not reported": shown as such, never filled in. */
  port?: number | null;
  probeStatus?: string | null;
  probeLatencyMs?: number | null;
  stackCards?: LiveStackCardItem[];
  celebrate?: boolean;
}) {
  const healthText = probeStatus
    ? probeLatencyMs != null
      ? `${probeStatus} (${probeLatencyMs}ms)`
      : probeStatus
    : 'not reported';
  return (
    <div className="relative rounded-md border border-emerald-500/40 bg-surface p-6 overflow-hidden">
      <ConfettiBurst active={celebrate} />

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-xs font-mono font-semibold text-emerald-300">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-ping" />
            LIVE · VERIFIED IN SANDBOX
          </div>
          <h3 className="text-xl font-semibold text-zinc-100 tracking-tight">
            {repoName} is live in production
          </h3>
          <p className="text-xs font-mono text-zinc-400">
            Branch <code className="text-zinc-200">{branch}</code> · Readiness{' '}
            <strong className="text-emerald-400">{score}/100</strong> · Health check{' '}
            <strong className={probeStatus ? 'text-emerald-400' : 'text-zinc-400'}>
              {healthText}
            </strong>
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 rounded-md bg-zinc-100 hover:bg-white px-4 py-2.5 text-xs font-mono font-semibold text-zinc-950 transition-colors"
          >
            Open Live Application
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* Browser Chrome Mockup */}
      <div className="mt-5 rounded-md border border-zinc-800 bg-canvas overflow-hidden">
        <div className="flex items-center gap-3 border-b border-zinc-800 bg-zinc-900/70 px-4 py-2.5">
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-indigo-500/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-blue-500/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500/70" />
          </div>
          <div className="flex-1 flex items-center gap-2 rounded border border-zinc-800 bg-canvas px-3 py-1 text-xs font-mono text-zinc-200">
            <Lock className="h-3 w-3 text-emerald-400" />
            <span className="truncate">{displayUrl || url}</span>
          </div>
          <span className="text-[11px] font-mono text-emerald-400">
            {port ? `:${port}` : 'port not reported'}
          </span>
        </div>

        {/* Live App Stack Architecture Canvas */}
        <div className="p-5 grid grid-cols-1 md:grid-cols-3 gap-4 bg-canvas">
          {stackCards.map((card, idx) => (
            <div
              key={idx}
              className="rounded border border-zinc-800/90 bg-surface p-3.5 space-y-2"
            >
              <div className="flex items-center justify-between text-xs font-mono text-zinc-400">
                <span>{card.category}</span>
                <span className="text-emerald-400">{card.badge}</span>
              </div>
              <div className="text-sm font-semibold text-zinc-100">
                {card.title}
              </div>
              {card.subtitle ? (
                <div className="text-[11px] font-mono text-zinc-400 truncate">
                  {card.subtitle}
                </div>
              ) : (
                <div className={`h-1.5 ${card.fillClass || 'w-2/3'} rounded bg-zinc-800`} />
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   3. Complete DeploymentOrchestrationView Composite View
   ============================================================================ */

export function DeploymentOrchestrationView() {
  const [stageIdx, setStageIdx] = useState<number>(DEPLOY_STAGES.length - 1);
  const [running, setRunning] = useState<boolean>(false);
  const [celebrate, setCelebrate] = useState<boolean>(false);

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      setStageIdx((prev) => {
        if (prev + 1 >= DEPLOY_STAGES.length) {
          setRunning(false);
          setCelebrate(true);
          setTimeout(() => setCelebrate(false), 3200);
          return DEPLOY_STAGES.length - 1;
        }
        const nextStage = DEPLOY_STAGES[prev + 1];
        emitServicePacket(
          ['web', 'api', 'sandbox', 'tester', 'runtime'],
          'deploy',
          `Stage: ${nextStage.label}`
        );
        return prev + 1;
      });
    }, 700);
    return () => clearInterval(id);
  }, [running]);

  const handleReplayDeploy = () => {
    setCelebrate(false);
    setStageIdx(0);
    setRunning(true);
    emitServicePacket(
      ['web', 'api', 'sandbox', 'analyzer', 'agent', 'llm', 'tester', 'runtime'],
      'deploy',
      'One-Click Orchestration Pipeline'
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-zinc-800 bg-surface p-5">
        <div>
          <div className="inline-flex items-center gap-2 rounded border border-zinc-800 bg-canvas px-2.5 py-1 text-[11px] font-mono uppercase tracking-wider text-zinc-300 mb-2">
            <Rocket className="h-3.5 w-3.5 text-emerald-400" />
            Service 05 · Orchestration &amp; Final Deployment
          </div>
          <h3 className="text-lg font-semibold text-zinc-100 tracking-tight">
            7-State Verification Gate &amp; Container Promotion
          </h3>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setCelebrate(true);
              setTimeout(() => setCelebrate(false), 3000);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-canvas hover:bg-zinc-900 px-3 py-2 text-xs font-mono text-zinc-300 transition-colors cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
            Celebrate Live
          </button>

          <button
            type="button"
            onClick={handleReplayDeploy}
            className="inline-flex items-center gap-2 rounded-md bg-zinc-100 hover:bg-white px-4 py-2 text-xs font-mono font-semibold text-zinc-950 transition-colors cursor-pointer"
          >
            {running ? (
              <>
                <RotateCcw className="h-3.5 w-3.5 animate-spin" />
                Orchestrating ({DEPLOY_STAGES[stageIdx].label})...
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                Simulate End-to-End Deploy
              </>
            )}
          </button>
        </div>
      </div>

      {/* 7-Stop Stage Rail */}
      <div className="rounded-md border border-zinc-800 bg-surface p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
              Orchestrator State Machine
            </span>
            <h4 className="text-sm font-semibold text-zinc-100 mt-0.5">
              7-Stop Deployment Rail (Click Any Stage to Inspect)
            </h4>
          </div>
          <span className="text-xs font-mono text-emerald-400 font-semibold">
            Total pipeline time: 15.8s
          </span>
        </div>

        <DeploymentStageRail
          activeIdx={stageIdx}
          onSelectStage={(idx) => {
            setRunning(false);
            setStageIdx(idx);
          }}
        />
      </div>

      {/* Timing Waterfall */}
      <div className="rounded-md border border-zinc-800 bg-surface p-5 space-y-4">
        <div>
          <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
            Stage Latency Telemetry
          </span>
          <h4 className="text-sm font-semibold text-zinc-100 mt-0.5">
            Execution Timing Waterfall
          </h4>
        </div>
        <DeploymentWaterfall activeIdx={stageIdx} />
      </div>

      {/* Verified Live App Card */}
      <VerifiedLiveAppCard celebrate={celebrate} />
    </div>
  );
}
