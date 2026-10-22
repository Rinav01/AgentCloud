import { useEffect, useRef, useState } from "react";
import { onTrace, type NodeId, type TraceEvent } from "../api/trace";
import { NODE_META } from "../ui/icons";

/**
 * Live schematic of AgentCloud. Every API call (real or demo) emits a trace;
 * each trace becomes packets that travel the edges it touches, so the room can
 * watch the backend work: GitHub tokens, sandbox clones, analyzer runs, agent
 * turns and deployments.
 */

type XY = { x: number; y: number };
type Layout = { w: number; h: number; r: number; nodes: Record<NodeId, XY>; box: { x: number; y: number; w: number; h: number } };

const FULL: Layout = {
  w: 1020,
  h: 400,
  r: 30,
  nodes: {
    web: { x: 70, y: 200 },
    api: { x: 240, y: 200 },
    github: { x: 440, y: 62 },
    sandbox: { x: 440, y: 200 },
    analyzer: { x: 600, y: 200 },
    agent: { x: 440, y: 338 },
    llm: { x: 610, y: 338 },
    tester: { x: 790, y: 200 },
    runtime: { x: 950, y: 200 },
  },
  box: { x: 372, y: 128, w: 306, h: 156 },
};

const STRIP: Layout = {
  w: 1020,
  h: 182,
  r: 14,
  nodes: {
    web: { x: 60, y: 80 },
    api: { x: 210, y: 80 },
    github: { x: 410, y: 20 },
    sandbox: { x: 410, y: 80 },
    analyzer: { x: 540, y: 80 },
    agent: { x: 410, y: 148 },
    llm: { x: 540, y: 148 },
    tester: { x: 720, y: 80 },
    runtime: { x: 900, y: 80 },
  },
  box: { x: 376, y: 52, w: 198, h: 64 },
};

type Edge = { a: NodeId; b: NodeId; bend?: number | [number, number] };
const EDGES: Edge[] = [
  { a: "web", b: "api" },
  { a: "api", b: "github", bend: -0.25 },
  { a: "api", b: "sandbox" },
  { a: "sandbox", b: "github" },
  { a: "sandbox", b: "analyzer" },
  { a: "api", b: "agent", bend: 0.25 },
  { a: "agent", b: "llm" },
  { a: "agent", b: "sandbox" },
  { a: "api", b: "tester", bend: [0.37, 0.176] },
  { a: "tester", b: "runtime" },
];
const edgeKey = (a: NodeId, b: NodeId) => [a, b].sort().join("|");

function pathFor(e: Edge, L: Layout): string {
  const p = L.nodes[e.a];
  const q = L.nodes[e.b];
  const bend = Array.isArray(e.bend) ? e.bend[L === FULL ? 0 : 1] : e.bend;
  if (!bend) return `M${p.x},${p.y} L${q.x},${q.y}`;
  const mx = (p.x + q.x) / 2;
  const my = (p.y + q.y) / 2;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  // Perpendicular offset for a gentle curve.
  const cx = mx - dy * bend;
  const cy = my + dx * bend;
  return `M${p.x},${p.y} Q${cx},${cy} ${q.x},${q.y}`;
}

interface Packet {
  key: string;
  reverse: boolean;
  start: number;
  dur: number;
  kind: TraceEvent["phase"];
  to: NodeId;
}

const TONE_VAR: Record<string, string> = {
  ink: "var(--ink)",
  sandbox: "var(--c-sandbox)",
  analyzer: "var(--c-analyzer)",
  agent: "var(--c-agent)",
  deploy: "var(--c-deploy)",
};

export function SystemMap({
  variant = "full",
  focus = [],
  caption = true,
}: {
  variant?: "full" | "strip";
  /** Nodes to keep highlighted, e.g. the node doing the current deployment step. */
  focus?: NodeId[];
  caption?: boolean;
}) {
  const L = variant === "full" ? FULL : STRIP;
  const paths = useRef<Record<string, SVGPathElement | null>>({});
  const packets = useRef<Packet[]>([]);
  const hits = useRef<Partial<Record<NodeId, number>>>({});
  const [, setFrame] = useState(0);
  const [last, setLast] = useState<TraceEvent | null>(null);
  const raf = useRef<number | null>(null);
  const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  useEffect(() => {
    const loop = () => {
      const t = performance.now();
      const before = packets.current.length;
      packets.current = packets.current.filter((p) => {
        if (t >= p.start + p.dur) {
          hits.current[p.to] = t;
          return false;
        }
        return true;
      });
      const recent = Object.values(hits.current).some((h) => h !== undefined && t - h < 1600);
      setFrame((f) => (f + 1) % 1e6);
      if (packets.current.length || recent || before) raf.current = requestAnimationFrame(loop);
      else raf.current = null;
    };
    const kick = () => {
      if (raf.current == null) raf.current = requestAnimationFrame(loop);
    };

    const off = onTrace((e) => {
      if (e.phase === "start") setLast(e);
      const route = e.phase === "start" ? e.route : [...e.route].reverse();
      const hop = e.phase === "start" ? 420 : 300;
      const t0 = performance.now();
      for (let i = 0; i < route.length - 1; i++) {
        const a = route[i];
        const b = route[i + 1];
        const k = edgeKey(a, b);
        const edge = EDGES.find((x) => edgeKey(x.a, x.b) === k);
        if (!edge) continue;
        packets.current.push({ key: k, reverse: edge.a !== a, start: t0 + i * hop, dur: hop, kind: e.phase, to: b });
      }
      if (route[0]) hits.current[route[0]] = t0;
      kick();
    });
    return () => {
      off();
      if (raf.current != null) cancelAnimationFrame(raf.current);
    };
  }, []);

  const t = performance.now();
  const glow = (n: NodeId) => {
    const h = hits.current[n];
    const g = h === undefined ? 0 : Math.max(0, 1 - (t - h) / 1600);
    return focus.includes(n) ? Math.max(g, 0.65) : g;
  };

  return (
    <figure className={`sysmap sysmap--${variant}`} aria-label="Live map of AgentCloud services">
      <svg viewBox={`0 0 ${L.w} ${L.h}`} role="img" aria-hidden="false">
        <title>AgentCloud system map</title>
        <defs>
          <pattern id={`dots-${variant}`} width="8" height="8" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="0.8" className="sysmap__dot" />
          </pattern>
        </defs>

        {/* Sandbox enclosure: an isolated container holding the cloned repo and the analyzer. */}
        <rect
          className="sysmap__box"
          x={L.box.x}
          y={L.box.y}
          width={L.box.w}
          height={L.box.h}
          rx={variant === "full" ? 18 : 10}
          fill={`url(#dots-${variant})`}
        />
        {variant === "full" && (
          <text className="sysmap__boxlabel" x={L.box.x + 14} y={L.box.y + L.box.h - 10}>
            Isolated container, no host access
          </text>
        )}

        {EDGES.map((e) => {
          const k = edgeKey(e.a, e.b);
          const busy = packets.current.some((p) => p.key === k);
          return (
            <path
              key={k}
              ref={(el) => {
                paths.current[k] = el;
              }}
              d={pathFor(e, L)}
              className={`sysmap__edge ${busy ? "is-busy" : ""}`}
            />
          );
        })}

        {!reduced &&
          packets.current.map((p, i) => {
            const el = paths.current[p.key];
            if (!el || t < p.start) return null;
            const len = el.getTotalLength();
            const f = Math.min(1, (t - p.start) / p.dur);
            const eased = f < 0.5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2;
            const pt = el.getPointAtLength((p.reverse ? 1 - eased : eased) * len);
            const tail = el.getPointAtLength(Math.max(0, Math.min(len, (p.reverse ? 1 - eased + 0.06 : eased - 0.06) * len)));
            return (
              <g key={i} className={`sysmap__packet is-${p.kind}`}>
                <line x1={tail.x} y1={tail.y} x2={pt.x} y2={pt.y} />
                <circle cx={pt.x} cy={pt.y} r={variant === "full" ? 6 : 4} />
              </g>
            );
          })}

        {(Object.keys(L.nodes) as NodeId[]).map((n) => {
          const { x, y } = L.nodes[n];
          const meta = NODE_META[n];
          const g = glow(n);
          const Icon = meta.icon;
          const tone = TONE_VAR[meta.tone];
          const isize = L.r * 1.05;
          return (
            <g key={n} className="sysmap__node" transform={`translate(${x},${y})`} style={{ ["--tone" as string]: tone }}>
              <circle r={L.r + 10 * g} className="sysmap__halo" style={{ opacity: g * 0.35 }} />
              <circle r={L.r} className="sysmap__disc" style={{ strokeWidth: 1.5 + g * 2 }} />
              <foreignObject x={-isize / 2} y={-isize / 2} width={isize} height={isize}>
                <div className="sysmap__icon" style={{ color: g > 0.05 ? tone : undefined }}>
                  <Icon size={isize} />
                </div>
              </foreignObject>
              <text y={L.r + (variant === "full" ? 22 : 13)} className="sysmap__label">
                {meta.label}
              </text>
            </g>
          );
        })}
      </svg>
      {caption && (
        <figcaption className="sysmap__caption" aria-live="polite">
          <span className={`sysmap__pulse ${last ? "is-on" : ""}`} />
          {last ? last.label : "Waiting for activity"}
        </figcaption>
      )}
    </figure>
  );
}
