import { hierarchy, partition, type HierarchyRectangularNode } from "d3-hierarchy";
import { arc } from "d3-shape";
import type { Analysis } from "../api/types";
import { frameworkIcon } from "../ui/icons";
import { TooltipBox, useTooltip } from "../ui/Tooltip";

/**
 * Why the analyzer believes what it believes. Rings, inside out:
 * component → kind of signal → the actual signal (sized by its weight).
 * Hover any slice to see the file it came from.
 */

interface Datum {
  name: string;
  slot?: number;
  value?: number;
  source?: string;
  signal?: string;
  children?: Datum[];
}

const SLOT_BY_TYPE: Record<string, number> = { frontend: 1, backend: 2, worker: 3, cli: 4 };
const SIGNAL_LABEL: Record<string, string> = {
  dependency: "Dependencies",
  config_file: "Config files",
  directory_pattern: "Folder names",
  source_extension: "Source files",
  script: "Scripts",
  source_pattern: "Code patterns",
};

function build(a: Analysis): Datum {
  return {
    name: a.repository_name,
    children: a.components.map((c) => {
      const bySignal = new Map<string, Datum[]>();
      for (const e of c.evidence) {
        const list = bySignal.get(e.signal) ?? [];
        list.push({ name: e.value, value: Math.max(0.2, Math.abs(e.weight)), source: e.source, signal: e.signal });
        bySignal.set(e.signal, list);
      }
      return {
        name: c.framework ?? c.type,
        slot: SLOT_BY_TYPE[c.type] ?? 4,
        children: [...bySignal.entries()].map(([signal, children]) => ({ name: SIGNAL_LABEL[signal] ?? signal, signal, children })),
      };
    }),
  };
}

export function EvidenceSunburst({ analysis, size = 320 }: { analysis: Analysis; size?: number }) {
  const { wrap, tip, show, hide } = useTooltip<HierarchyRectangularNode<Datum>>();
  const radius = size / 2;
  const root = partition<Datum>().size([2 * Math.PI, radius])(
    hierarchy(build(analysis))
      .sum((d) => d.value ?? 0)
      .sort((x, y) => (y.value ?? 0) - (x.value ?? 0)),
  );
  const inner = radius * 0.34;
  const ring = (radius - inner) / 3;
  const shape = arc<HierarchyRectangularNode<Datum>>()
    .startAngle((d) => d.x0)
    .endAngle((d) => d.x1)
    .padAngle(0.012)
    .padRadius(radius / 2)
    .cornerRadius(3)
    .innerRadius((d) => inner + (d.depth - 1) * ring + 1)
    .outerRadius((d) => inner + d.depth * ring - 1);

  const slotOf = (d: HierarchyRectangularNode<Datum>) => {
    let n: HierarchyRectangularNode<Datum> | null = d;
    while (n && n.depth > 1) n = n.parent;
    return n?.data.slot ?? 1;
  };

  const comps = analysis.components;
  const total = comps.reduce((n, c) => n + c.evidence.length, 0);

  return (
    <div className="sunburst" ref={wrap}>
      <svg viewBox={`${-radius} ${-radius} ${size} ${size}`} width={size} height={size} role="img" aria-label="Evidence behind each detected component">
        {root
          .descendants()
          .filter((d) => d.depth > 0)
          .map((d, i) => (
            <path
              key={i}
              d={shape(d) ?? ""}
              className={`sunburst__slice depth-${d.depth}`}
              style={{ fill: `var(--slot-${slotOf(d)})` }}
              onMouseMove={(e) => show(e, d)}
              onMouseLeave={hide}
            />
          ))}
        <text className="sunburst__total" y="-2">
          {total}
        </text>
        <text className="sunburst__totallabel" y="16">
          signals
        </text>
      </svg>
      <ul className="legend">
        {comps.map((c, i) => {
          const Icon = frameworkIcon(c.framework);
          return (
            <li key={i}>
              <span className="legend__swatch" style={{ background: `var(--slot-${SLOT_BY_TYPE[c.type] ?? 4})` }} />
              <Icon aria-hidden /> {c.framework ?? c.type} <span className="muted">{c.type}</span>
            </li>
          );
        })}
      </ul>
      {tip && (
        <TooltipBox x={tip.x} y={tip.y}>
          {tip.data.depth === 3 ? (
            <>
              <strong>{tip.data.data.name}</strong>
              <div className="muted">
                {SIGNAL_LABEL[tip.data.data.signal ?? ""] ?? tip.data.data.signal} in <code>{tip.data.data.source}</code>
              </div>
              <div>Weight {tip.data.data.value?.toFixed(1)}</div>
            </>
          ) : (
            <>
              <strong>{tip.data.data.name}</strong>
              <div className="muted">{tip.data.leaves().length} signals</div>
            </>
          )}
        </TooltipBox>
      )}
    </div>
  );
}
