'use client';

import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  subscribeServicePackets,
  emitServicePacket,
  type PacketPhase,
  type ServiceTabId,
} from '@/lib/services/serviceSimStore';
import { useServiceSimStore } from '@/lib/stores/serviceSimStore';
import { BLUR_SWAP_TRANSITION, useMotionEngine } from '@/lib/motion-engine';

interface NodeDef {
  id: string;
  label: string;
  sub: string;
  kind: 'client' | 'api' | 'external' | 'sandbox' | 'analyzer' | 'agent' | 'llm' | 'runtime';
  tabTarget?: ServiceTabId;
}

const NODES: NodeDef[] = [
  { id: 'web', label: 'Browser UI', sub: 'Next.js Console', kind: 'client', tabTarget: 'overview' },
  { id: 'api', label: 'FastAPI Server', sub: 'REST · Orchestrator', kind: 'api', tabTarget: 'overview' },
  { id: 'github', label: 'GitHub', sub: 'App Auth · Git', kind: 'external', tabTarget: 'github' },
  { id: 'sandbox', label: 'Isolated Sandbox', sub: 'Docker · --network none', kind: 'sandbox', tabTarget: 'sandbox' },
  { id: 'analyzer', label: 'Repo Analyzer', sub: 'AST · Heuristics', kind: 'analyzer', tabTarget: 'scanner' },
  { id: 'agent', label: 'Remediation Agent', sub: '9 Sandbox Tools', kind: 'agent', tabTarget: 'remediation' },
  { id: 'llm', label: 'Gemini 2.5', sub: 'Function Calling', kind: 'llm', tabTarget: 'remediation' },
  { id: 'tester', label: 'Sandbox Tester', sub: 'Build · Health · Metrics', kind: 'sandbox', tabTarget: 'sandbox' },
  { id: 'runtime', label: 'Live Container', sub: 'Host Port -> :8080', kind: 'runtime', tabTarget: 'deployment' },
];

interface EdgeDef {
  id: string;
  from: string;
  to: string;
  label: string;
  phase: PacketPhase;
  bend?: number | [number, number];
}

const EDGES: EdgeDef[] = [
  { id: 'web-api', from: 'web', to: 'api', label: 'HTTP / SSE', phase: 'api' },
  { id: 'api-github', from: 'api', to: 'github', label: 'JWT -> Token', phase: 'github', bend: -0.25 },
  { id: 'api-sandbox', from: 'api', to: 'sandbox', label: 'docker create', phase: 'analyzer' },
  { id: 'sandbox-github', from: 'sandbox', to: 'github', label: 'git clone', phase: 'analyzer' },
  { id: 'sandbox-analyzer', from: 'sandbox', to: 'analyzer', label: 'exec analyzer', phase: 'analyzer' },
  { id: 'api-agent', from: 'api', to: 'agent', label: 'remediate()', phase: 'agent', bend: 0.25 },
  { id: 'agent-llm', from: 'agent', to: 'llm', label: 'tool loop', phase: 'agent' },
  { id: 'agent-sandbox', from: 'agent', to: 'sandbox', label: 'read / write / cmd', phase: 'agent' },
  { id: 'api-tester', from: 'api', to: 'tester', label: 'test_repo()', phase: 'sandbox', bend: [0.37, 0.176] },
  { id: 'tester-runtime', from: 'tester', to: 'runtime', label: 'promote :8080', phase: 'deploy' },
];

const PHASE_COLORS: Record<PacketPhase, string> = {
  github: '#a1a1aa',
  analyzer: '#10b981',
  agent: '#818cf8',
  sandbox: '#60a5fa',
  deploy: '#34d399',
  api: '#d4d4d8',
};

const NODE_COLORS: Record<NodeDef['kind'], string> = {
  client: '#e4e4e7',
  api: '#10b981',
  external: '#a1a1aa',
  sandbox: '#60a5fa',
  analyzer: '#34d399',
  agent: '#818cf8',
  llm: '#a5b4fc',
  runtime: '#34d399',
};

const LAYOUTS = {
  full: {
    w: 1020,
    h: 400,
    r: 30,
    pos: {
      web: [70, 200],
      api: [240, 200],
      github: [440, 62],
      sandbox: [440, 200],
      analyzer: [600, 200],
      agent: [440, 338],
      llm: [610, 338],
      tester: [790, 200],
      runtime: [950, 200],
    } as Record<string, [number, number]>,
    isoBox: { x: 372, y: 128, w: 306, h: 156 },
  },
  strip: {
    w: 1020,
    h: 182,
    r: 14,
    pos: {
      web: [60, 80],
      api: [210, 80],
      github: [410, 20],
      sandbox: [410, 80],
      analyzer: [540, 80],
      agent: [410, 148],
      llm: [540, 148],
      tester: [720, 80],
      runtime: [900, 80],
    } as Record<string, [number, number]>,
    isoBox: { x: 376, y: 52, w: 198, h: 64 },
  },
};

function computeEdgePath(
  a: [number, number],
  b: [number, number],
  bend?: number | [number, number]
): string {
  const [x1, y1] = a;
  const [x2, y2] = b;
  if (!bend) {
    return `M ${x1} ${y1} L ${x2} ${y2}`;
  }
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const bVal = Array.isArray(bend) ? bend[0] : bend;
  const cx = mx - dy * bVal;
  const cy = my + dx * bVal;
  return `M ${x1} ${y1} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${x2} ${y2}`;
}

function renderNodeIcon(id: string) {
  const props = {
    width: 22,
    height: 22,
    x: -11,
    y: -11,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  switch (id) {
    case 'web':
      return (
        <svg {...props}>
          <rect x="3" y="4" width="18" height="14" rx="2" />
          <path d="M3 8h18" />
          <path d="M8 21h8" />
        </svg>
      );
    case 'api':
      return (
        <svg {...props}>
          <rect x="3" y="4" width="18" height="6" rx="1.5" />
          <rect x="3" y="14" width="18" height="6" rx="1.5" />
          <circle cx="7" cy="7" r="1" fill="currentColor" />
          <circle cx="7" cy="17" r="1" fill="currentColor" />
        </svg>
      );
    case 'github':
      return (
        <svg {...props}>
          <circle cx="6" cy="6" r="2.5" />
          <circle cx="18" cy="6" r="2.5" />
          <circle cx="6" cy="18" r="2.5" />
          <path d="M6 8.5v7M18 8.5c0 4-3 5-9 5" />
        </svg>
      );
    case 'sandbox':
      return (
        <svg {...props}>
          <path d="M12 2l8 4.5v9L12 20l-8-4.5v-9L12 2z" />
          <path d="M12 11l8-4.5M12 11v9M12 11L4 6.5" />
        </svg>
      );
    case 'analyzer':
      return (
        <svg {...props}>
          <circle cx="11" cy="11" r="6.5" />
          <path d="M20 20l-4.2-4.2" />
          <path d="M8.5 11h5M11 8.5v5" />
        </svg>
      );
    case 'agent':
      return (
        <svg {...props}>
          <rect x="4" y="6" width="16" height="13" rx="3" />
          <path d="M12 2v4M8 12h.01M16 12h.01M9 16h6" />
        </svg>
      );
    case 'llm':
      return (
        <svg {...props}>
          <path d="M12 3l2.2 5.3L20 10.5l-5.8 2.2L12 18l-2.2-5.3L4 10.5l5.8-2.2L12 3z" />
        </svg>
      );
    case 'tester':
      return (
        <svg {...props}>
          <path d="M3 12h4l2.5-6 4 12 2.5-6H21" />
        </svg>
      );
    case 'runtime':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
        </svg>
      );
    default:
      return null;
  }
}

export interface SystemTopologyMapProps {
  variant?: 'full' | 'strip';
  activePhase?: PacketPhase | null;
  onSelectService?: (tab: ServiceTabId) => void;
}

export function SystemTopologyMap({
  variant = 'full',
  activePhase = null,
  onSelectService,
}: SystemTopologyMapProps) {
  const { reducedMotion } = useMotionEngine();
  const layout = LAYOUTS[variant];
  const isStrip = variant === 'strip';
  const lastPacket = useServiceSimStore((s) => s.lastPacket);

  const edgeRefs = useRef<Record<string, SVGPathElement | null>>({});
  const packetLayerRef = useRef<SVGGElement | null>(null);

  const [hotNodes, setHotNodes] = useState<Record<string, number>>({});
  const [hotEdges, setHotEdges] = useState<Record<string, number>>({});
  const [lastCaption, setLastCaption] = useState<{
    text: string;
    phase: PacketPhase;
  } | null>(null);

  const effectiveCaption =
    lastCaption ??
    (lastPacket?.label
      ? { text: lastPacket.label, phase: lastPacket.phase }
      : null);

  useEffect(() => {
    interface ActiveHop {
      edgeId: string;
      reverse: boolean;
      color: string;
      start: number;
      dur: number;
      fromNode: string;
      toNode: string;
    }

    interface ArrivalRipple {
      nodeId: string;
      color: string;
      start: number;
      dur: number;
    }

    const hops: ActiveHop[] = [];
    const ripples: ArrivalRipple[] = [];
    let rafId = 0;

    const findEdge = (a: string, b: string) => {
      for (const e of EDGES) {
        if (e.from === a && e.to === b) return { edge: e, reverse: false };
        if (e.from === b && e.to === a) return { edge: e, reverse: true };
      }
      return null;
    };

    const tick = (now: number) => {
      const layer = packetLayerRef.current;
      if (layer) {
        while (layer.firstChild) layer.removeChild(layer.firstChild);
        const nodeIntensity: Record<string, number> = {};
        const edgeIntensity: Record<string, number> = {};
        const ns = 'http://www.w3.org/2000/svg';

        for (let i = hops.length - 1; i >= 0; i--) {
          const h = hops[i];
          const t = (now - h.start) / h.dur;
          if (t < 0) continue;
          if (t > 1) {
            nodeIntensity[h.toNode] = Math.max(nodeIntensity[h.toNode] || 0, 0.75);
            ripples.push({
              nodeId: h.toNode,
              color: h.color,
              start: now,
              dur: 420,
            });
            hops.splice(i, 1);
            continue;
          }

          edgeIntensity[h.edgeId] = 1;
          nodeIntensity[h.fromNode] = Math.max(nodeIntensity[h.fromNode] || 0, 1 - t);
          nodeIntensity[h.toNode] = Math.max(nodeIntensity[h.toNode] || 0, t);

          const pathEl = edgeRefs.current[h.edgeId];
          if (!pathEl || typeof pathEl.getTotalLength !== 'function') continue;

          try {
            const len = pathEl.getTotalLength();
            const u = h.reverse ? 1 - t : t;
            const pt = pathEl.getPointAtLength(u * len);

            // Multi-segment tapered glowing trail
            const trailOffsets = [0.03, 0.065, 0.1];
            trailOffsets.forEach((offset, idx) => {
              const uTrail = Math.max(0, Math.min(1, h.reverse ? u + offset : u - offset));
              const ptTrail = pathEl.getPointAtLength(uTrail * len);
              const trailDot = document.createElementNS(ns, 'circle');
              trailDot.setAttribute('cx', String(ptTrail.x));
              trailDot.setAttribute('cy', String(ptTrail.y));
              trailDot.setAttribute('r', String((isStrip ? 2.8 : 3.8) - idx * 0.8));
              trailDot.setAttribute('fill', h.color);
              trailDot.setAttribute('opacity', String(0.55 - idx * 0.16));
              layer.appendChild(trailDot);
            });

            const dot = document.createElementNS(ns, 'circle');
            dot.setAttribute('cx', String(pt.x));
            dot.setAttribute('cy', String(pt.y));
            dot.setAttribute('r', isStrip ? '4' : '5.5');
            dot.setAttribute('fill', h.color);
            dot.setAttribute('filter', 'url(#sysmapGlow)');
            layer.appendChild(dot);
          } catch {
            // Ignore SVG geometry errors in JSDOM test environments
          }
        }

        // Destination arrival ripples
        for (let i = ripples.length - 1; i >= 0; i--) {
          const rp = ripples[i];
          const rt = (now - rp.start) / rp.dur;
          if (rt >= 1) {
            ripples.splice(i, 1);
            continue;
          }
          const pos = layout.pos[rp.nodeId];
          if (!pos) continue;
          const eased = 1 - Math.pow(1 - rt, 3);
          const ring = document.createElementNS(ns, 'circle');
          ring.setAttribute('cx', String(pos[0]));
          ring.setAttribute('cy', String(pos[1]));
          ring.setAttribute('r', String(layout.r + eased * (isStrip ? 10 : 18)));
          ring.setAttribute('fill', 'none');
          ring.setAttribute('stroke', rp.color);
          ring.setAttribute('stroke-width', isStrip ? '1.2' : '1.8');
          ring.setAttribute('opacity', String((1 - eased) * 0.85));
          layer.appendChild(ring);
        }

        setHotNodes(nodeIntensity);
        setHotEdges(edgeIntensity);
      }

      if (hops.length > 0 || ripples.length > 0) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = 0;
        setHotNodes({});
        setHotEdges({});
      }
    };

    const unsub = subscribeServicePackets((evt) => {
      if (evt.label) {
        setLastCaption({ text: evt.label, phase: evt.phase });
      }
      if (reducedMotion) return;

      const route = evt.route || [];
      const color = PHASE_COLORS[evt.phase] || PHASE_COLORS.api;
      const now = performance.now();
      const hopDur = isStrip ? 380 : 480;

      let step = 0;
      for (let i = 0; i < route.length - 1; i++) {
        const found = findEdge(route[i], route[i + 1]);
        if (!found) continue;
        hops.push({
          edgeId: found.edge.id,
          reverse: found.reverse,
          color,
          start: now + step * (hopDur * 0.78),
          dur: hopDur,
          fromNode: route[i],
          toNode: route[i + 1],
        });
        step++;
      }

      if (!rafId && hops.length > 0) {
        rafId = requestAnimationFrame(tick);
      }
    });

    // Ambient pulse every 6s when idle (skipped under prefers-reduced-motion)
    const idleTimer = reducedMotion
      ? null
      : setInterval(() => {
          if (hops.length > 0) return;
          const demoRoutes: { route: string[]; phase: PacketPhase; label: string }[] = [
            { route: ['web', 'api', 'github', 'api', 'web'], phase: 'github', label: 'JWT -> Installation Token' },
            { route: ['api', 'sandbox', 'analyzer', 'api'], phase: 'analyzer', label: 'AST Readiness Scan (94/100)' },
            { route: ['api', 'agent', 'llm', 'agent', 'sandbox'], phase: 'agent', label: 'Gemini Tool Loop -> Patch' },
            { route: ['api', 'tester', 'runtime'], phase: 'deploy', label: 'Health Probe 200 OK -> Promote :8080' },
          ];
          const pick = demoRoutes[Math.floor(Math.random() * demoRoutes.length)];
          emitServicePacket(pick.route, pick.phase, pick.label);
        }, 6200);

    return () => {
      unsub();
      if (idleTimer) clearInterval(idleTimer);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [isStrip, layout, reducedMotion]);

  return (
    <div
      className={`relative rounded-md border border-zinc-800 bg-[#121215] overflow-hidden ${
        isStrip ? 'p-3' : 'p-5'
      }`}
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2.5">
          <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
          <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-300 font-semibold">
            {isStrip ? 'Live Service Topology Bus' : 'AgentCloud 5-Service Architecture & Packet Bus'}
          </span>
        </div>

        <div className="flex items-center gap-3">
          {effectiveCaption ? (
            <motion.span
              key={effectiveCaption.text}
              initial={reducedMotion ? false : { opacity: 0, filter: "blur(2px)" }}
              animate={{ opacity: 1, filter: "blur(0px)" }}
              transition={BLUR_SWAP_TRANSITION}
              className="inline-flex items-center gap-2 rounded border border-zinc-800 bg-[#09090b] px-2.5 py-1 text-[11px] font-mono text-zinc-300"
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: PHASE_COLORS[effectiveCaption.phase] }}
              />
              {effectiveCaption.text}
            </motion.span>
          ) : (
            <span className="text-[11px] font-mono text-zinc-500">
              Click any node or trigger a service action to watch packets flow
            </span>
          )}

          {!isStrip && (
            <button
              type="button"
              onClick={() =>
                emitServicePacket(
                  ['web', 'api', 'sandbox', 'analyzer', 'agent', 'llm', 'tester', 'runtime'],
                  'deploy',
                  'End-to-end Pipeline Pulse'
                )
              }
              className="rounded border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-[11px] font-mono text-zinc-200 transition-colors cursor-pointer"
            >
              Simulate Packet Burst
            </button>
          )}
        </div>
      </div>

      {/* SVG Canvas (Responsive horizontally scrollable viewport on narrow screens) */}
      <div className="mb-1 flex items-center justify-between text-[10px] font-mono text-zinc-500 sm:hidden">
        <span>Swipe horizontally to inspect all 9 live service nodes →</span>
      </div>
      <div className="w-full overflow-x-auto pb-1">
        <svg
          viewBox={`0 0 ${layout.w} ${layout.h}`}
          className="h-auto min-w-[680px] w-full select-none sm:min-w-0"
          role="img"
          aria-label="AgentCloud system architecture diagram"
        >
        <defs>
          <filter id="sysmapGlow" x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="3.5" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <pattern id="sysmapGrid" width="28" height="28" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="1" fill="#27272a" opacity="0.55" />
          </pattern>
        </defs>

        <rect width={layout.w} height={layout.h} fill="url(#sysmapGrid)" rx="6" />

        {/* Ephemeral Container Boundary */}
        <g>
          <rect
            x={layout.isoBox.x}
            y={layout.isoBox.y}
            width={layout.isoBox.w}
            height={layout.isoBox.h}
            rx={10}
            fill="rgba(96, 165, 250, 0.04)"
            stroke="#3f3f46"
            strokeDasharray="5 4"
          />
          {!isStrip && (
            <text
              x={layout.isoBox.x + 12}
              y={layout.isoBox.y + 18}
              fill="#60a5fa"
              fontSize="9.5"
              fontFamily="monospace"
              letterSpacing="0.06em"
            >
              ISOLATED CONTAINER BOUNDARY · --network none · 512MB · non-root
            </text>
          )}
        </g>

        {/* Edges */}
        <g>
          {EDGES.map((e) => {
            const a = layout.pos[e.from];
            const b = layout.pos[e.to];
            const bend = Array.isArray(e.bend)
              ? isStrip
                ? e.bend[1]
                : e.bend[0]
              : e.bend;
            const d = computeEdgePath(a, b, bend);
            const isHot = (hotEdges[e.id] || 0) > 0 || activePhase === e.phase;
            const mx = (a[0] + b[0]) / 2;
            const my = (a[1] + b[1]) / 2;

            return (
              <g key={e.id}>
                <path
                  ref={(el) => {
                    edgeRefs.current[e.id] = el;
                  }}
                  d={d}
                  fill="none"
                  stroke={isHot ? PHASE_COLORS[e.phase] : '#27272a'}
                  strokeWidth={isHot ? 2.2 : 1.5}
                  strokeDasharray={isHot ? '6 5' : undefined}
                  className={isHot ? 'animate-service-flow' : undefined}
                />
                {!isStrip && !e.bend && (
                  <text
                    x={mx}
                    y={my - 8}
                    textAnchor="middle"
                    fill="#71717a"
                    fontSize="9.5"
                    fontFamily="monospace"
                  >
                    {e.label}
                  </text>
                )}
              </g>
            );
          })}
        </g>

        {/* Animated Packet Layer */}
        <g ref={packetLayerRef} />

        {/* Nodes */}
        <g>
          {NODES.map((n) => {
            const [x, y] = layout.pos[n.id];
            const color = NODE_COLORS[n.kind];
            const heat = hotNodes[n.id] || 0;
            const isHot = heat > 0.08;
            const r = layout.r;

            return (
              <g
                key={n.id}
                transform={`translate(${x},${y})`}
                onClick={() => {
                  if (n.tabTarget && onSelectService) {
                    onSelectService(n.tabTarget);
                  }
                  emitServicePacket(['web', 'api', n.id], 'api', `Inspect ${n.label}`);
                }}
                className="cursor-pointer group"
              >
                {isHot && (
                  <circle
                    r={r + 8}
                    fill="none"
                    stroke={color}
                    strokeWidth="1.5"
                    opacity={Math.min(1, heat + 0.35)}
                    className="animate-service-ping"
                  />
                )}
                <circle
                  r={r}
                  fill="#09090b"
                  stroke={isHot ? color : '#3f3f46'}
                  strokeWidth={isHot ? 2.2 : 1.5}
                />
                {!isStrip && (
                  <g style={{ color }}>{renderNodeIcon(n.id)}</g>
                )}
                {isStrip && (
                  <circle r={4.5} fill={color} />
                )}
                <text
                  y={r + (isStrip ? 14 : 18)}
                  textAnchor="middle"
                  fill="#fafafa"
                  fontSize={isStrip ? '10' : '11.5'}
                  fontWeight="600"
                >
                  {n.label}
                </text>
                {!isStrip && (
                  <text
                    y={r + 32}
                    textAnchor="middle"
                    fill="#71717a"
                    fontSize="9.5"
                    fontFamily="monospace"
                  >
                    {n.sub}
                  </text>
                )}
              </g>
            );
          })}
        </g>
        </svg>
      </div>
    </div>
  );
}

