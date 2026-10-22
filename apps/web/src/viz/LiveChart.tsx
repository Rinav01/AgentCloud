import { scaleLinear } from "d3-scale";
import { area, curveMonotoneX, line } from "d3-shape";
import { useLayoutEffect, useRef, useState, type MouseEvent, type MutableRefObject } from "react";
import { TooltipBox, useTooltip } from "../ui/Tooltip";

export interface Point {
  t: number; // epoch ms
  v: number;
}

/**
 * Streaming area chart for one measure. One series, one axis: CPU and memory
 * get separate charts rather than sharing a dual axis.
 */
export function LiveChart({
  data,
  max,
  title,
  unit,
  tone,
  format = (v) => `${v.toFixed(0)}${unit}`,
  windowSec = 60,
  limitLabel,
}: {
  data: Point[];
  max: number;
  title: string;
  unit: string;
  tone: string;
  format?: (v: number) => string;
  windowSec?: number;
  limitLabel?: string;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(480);
  const h = 150;
  const m = { t: 10, r: 8, b: 20, l: 56 };
  const { wrap, tip, show, hide } = useTooltip<Point>();

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(240, el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const end = data.length ? data[data.length - 1].t : Date.now();
  const start = end - windowSec * 1000;
  const visible = data.filter((d) => d.t >= start);
  const x = scaleLinear().domain([start, end]).range([m.l, w - m.r]);
  const y = scaleLinear().domain([0, max]).range([h - m.b, m.t]);
  const areaPath = area<Point>().x((d) => x(d.t)).y0(y(0)).y1((d) => y(Math.min(d.v, max))).curve(curveMonotoneX)(visible) ?? "";
  const linePath = line<Point>().x((d) => x(d.t)).y((d) => y(Math.min(d.v, max))).curve(curveMonotoneX)(visible) ?? "";
  const latest = visible[visible.length - 1];

  const onMove = (e: MouseEvent<SVGRectElement>) => {
    if (!visible.length) return;
    const r = (e.currentTarget as SVGRectElement).getBoundingClientRect();
    const tx = x.invert(m.l + ((e.clientX - r.left) / r.width) * (w - m.l - m.r));
    let best = visible[0];
    for (const p of visible) if (Math.abs(p.t - tx) < Math.abs(best.t - tx)) best = p;
    show(e, best);
  };

  return (
    <figure className="live" style={{ ["--tone" as string]: tone }}>
      <figcaption className="live__head">
        <span className="live__title">{title}</span>
        <span className="live__now">{latest ? format(latest.v) : "–"}</span>
      </figcaption>
      <div ref={(el: HTMLDivElement | null) => {
        box.current = el;
        (wrap as MutableRefObject<HTMLDivElement | null>).current = el;
      }} className="live__plot">
        <svg width={w} height={h} role="img" aria-label={`${title}, latest ${latest ? format(latest.v) : "no data"}`}>
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line className="live__grid" x1={m.l} x2={w - m.r} y1={y(max * f)} y2={y(max * f)} />
              <text className="live__axis" x={m.l - 6} y={y(max * f) + 4} textAnchor="end">
                {format(max * f)}
              </text>
            </g>
          ))}
          <text className="live__axis" x={m.l} y={h - 4}>
            {windowSec}s ago
          </text>
          <text className="live__axis" x={w - m.r} y={h - 4} textAnchor="end">
            now
          </text>
          <path d={areaPath} className="live__area" />
          <path d={linePath} className="live__line" />
          {latest && <circle cx={x(latest.t)} cy={y(Math.min(latest.v, max))} r="4" className="live__head-dot" />}
          {tip && (
            <g>
              <line className="live__cross" x1={x(tip.data.t)} x2={x(tip.data.t)} y1={m.t} y2={h - m.b} />
              <circle cx={x(tip.data.t)} cy={y(Math.min(tip.data.v, max))} r="5" className="live__head-dot" />
            </g>
          )}
          <rect x={m.l} y={m.t} width={Math.max(0, w - m.l - m.r)} height={h - m.t - m.b} fill="transparent" onMouseMove={onMove} onMouseLeave={hide} />
        </svg>
        {tip && (
          <TooltipBox x={tip.x} y={tip.y}>
            <strong>{format(tip.data.v)}</strong>
            <div className="muted">{Math.max(0, Math.round((end - tip.data.t) / 1000))}s ago</div>
          </TooltipBox>
        )}
      </div>
      {limitLabel && <div className="live__limit muted">{limitLabel}</div>}
    </figure>
  );
}
