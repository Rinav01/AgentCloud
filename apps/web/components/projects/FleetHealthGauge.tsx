"use client";

import { useMemo } from "react";
import { motion } from "motion/react";
import type { Project } from "@/lib/api/types";
import { SpringCounter } from "@/components/motion/SpringCounter";
import { useMotionEngine } from "@/lib/motion-engine";
import { cn } from "@/lib/utils";

export type FleetBucket = "live" | "active" | "attention" | "stopped";

interface BucketMeta {
  key: FleetBucket;
  label: string;
  /** Value passed to the page's status filter when the legend row is clicked. */
  filter: string;
  stroke: string;
  dot: string;
}

const BUCKETS: BucketMeta[] = [
  { key: "live", label: "Live", filter: "Deployed", stroke: "var(--color-success)", dot: "bg-success" },
  { key: "active", label: "Active", filter: "Processing", stroke: "var(--color-info)", dot: "bg-info" },
  { key: "attention", label: "Needs attention", filter: "NeedsAttention", stroke: "var(--color-warning)", dot: "bg-warning" },
  { key: "stopped", label: "Stopped", filter: "Stopped", stroke: "#71717a", dot: "bg-zinc-500" },
];

function needsAttention(p: Project): boolean {
  return (
    p.status === "Failed" ||
    p.state === "AWAITING_SECRETS" ||
    p.state === "AWAITING_APPROVAL" ||
    p.state === "BLOCKED"
  );
}

/**
 * Split projects into exclusive buckets so the segments add up to the total. "Live" is every
 * deployed project (same as the header's Live count); attention wins over active/stopped.
 */
export function bucketProjects(projects: Project[]): Record<FleetBucket, number> {
  const counts: Record<FleetBucket, number> = { live: 0, active: 0, attention: 0, stopped: 0 };
  for (const p of projects) {
    if (p.status === "Deployed") counts.live += 1;
    else if (needsAttention(p)) counts.attention += 1;
    else if (p.status === "Processing" || p.status === "Pending") counts.active += 1;
    else if (p.status === "Stopped") counts.stopped += 1;
  }
  return counts;
}

// Semicircle: centre (60, 60), radius 50, drawn left to right over the top.
const ARC = "M 10 60 A 50 50 0 0 1 110 60";
const GAP = 1.2; // gap between segments, in pathLength units (of 100)

// Meter ticks: 21 marks from left (180deg) to right (0deg), every 5th one longer.
const TICKS = Array.from({ length: 21 }, (_, i) => {
  const angle = Math.PI - (i / 20) * Math.PI;
  const major = i % 5 === 0;
  const [r1, r2] = major ? [57, 62] : [58.5, 61];
  const x = (r: number) => (60 + r * Math.cos(angle)).toFixed(2);
  const y = (r: number) => (60 - r * Math.sin(angle)).toFixed(2);
  return { key: i, major, x1: x(r1), y1: y(r1), x2: x(r2), y2: y(r2) };
});

export function FleetHealthGauge({
  projects,
  activeFilter,
  onFilter,
  className,
}: {
  projects: Project[];
  activeFilter?: string;
  onFilter?: (filter: string) => void;
  className?: string;
}) {
  const { reducedMotion } = useMotionEngine();
  const counts = useMemo(() => bucketProjects(projects), [projects]);
  const total = projects.length;
  const livePct = total > 0 ? Math.round((counts.live / total) * 100) : 0;

  const segments = useMemo(() => {
    const present = BUCKETS.filter((b) => counts[b.key] > 0);
    const gap = present.length > 1 ? GAP : 0;
    const usable = 100 - present.length * gap;
    const lengths = present.map((b) => (total > 0 ? (counts[b.key] / total) * usable : 0));
    return present.map((b, i) => ({
      ...b,
      length: lengths[i],
      start: lengths.slice(0, i).reduce((sum, len) => sum + len + gap, 0),
    }));
  }, [counts, total]);

  const summary = BUCKETS.map((b) => `${counts[b.key]} ${b.label.toLowerCase()}`).join(", ");

  const standbySlice = 25 - GAP;

  return (
    <section
      aria-label="Fleet health"
      data-testid="fleet-health"
      className={cn("overflow-hidden rounded-xl border border-line bg-surface", className)}
    >
      <div className="flex items-center justify-between border-b border-line-subtle bg-raised px-4 py-2.5">
        <h2 className="text-[13px] font-medium text-zinc-200">Fleet health</h2>
        <span className="font-mono text-[11px] tabular-nums text-zinc-500">
          {total} {total === 1 ? "project" : "projects"}
        </span>
      </div>

      <div className="flex items-center gap-5 px-4 py-4">
        <div className="relative w-[148px] shrink-0">
          <svg
            viewBox="-6 -6 132 72"
            className="w-full overflow-visible"
            role="img"
            aria-label={total > 0 ? `${livePct}% live: ${summary}` : "No projects yet"}
          >
            {TICKS.map((t) => (
              <line
                key={t.key}
                x1={t.x1}
                y1={t.y1}
                x2={t.x2}
                y2={t.y2}
                stroke={t.major ? "var(--color-line-hover)" : "var(--color-line)"}
                strokeWidth={t.major ? 1 : 0.75}
                strokeLinecap="round"
              />
            ))}
            <path d={ARC} fill="none" stroke="var(--color-line-subtle)" strokeWidth="9" pathLength={100} />
            {total === 0
              ? BUCKETS.map((b, i) => (
                  <path
                    key={b.key}
                    aria-hidden="true"
                    d={ARC}
                    fill="none"
                    stroke={b.stroke}
                    strokeOpacity={0.14}
                    strokeWidth="9"
                    pathLength={100}
                    strokeDasharray={`${standbySlice} 100`}
                    strokeDashoffset={-i * 25}
                  />
                ))
              : segments.map((s, i) => (
                  <motion.path
                    key={s.key}
                    data-testid={`fleet-segment-${s.key}`}
                    d={ARC}
                    fill="none"
                    stroke={s.stroke}
                    strokeWidth="9"
                    pathLength={100}
                    initial={reducedMotion ? false : { strokeDasharray: `0 100`, strokeDashoffset: -s.start }}
                    animate={{ strokeDasharray: `${s.length} 100`, strokeDashoffset: -s.start }}
                    transition={
                      reducedMotion
                        ? { duration: 0 }
                        : { duration: 0.5, delay: i * 0.06, ease: [0.23, 1, 0.32, 1] }
                    }
                  />
                ))}
          </svg>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center leading-none">
            <SpringCounter
              value={livePct}
              suffix="%"
              className={cn(
                "font-heading text-2xl font-semibold tabular-nums",
                total > 0 ? "text-zinc-50" : "text-zinc-300"
              )}
            />
            <span className="mt-1 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
              live
            </span>
          </div>
        </div>

        <ul className="min-w-0 flex-1 space-y-0.5">
          {BUCKETS.map((b) => {
            const count = counts[b.key];
            const pct = total > 0 ? Math.round((count / total) * 100) : 0;
            const pressed = activeFilter === b.filter;
            const content = (
              <>
                <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", b.dot)} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-left">{b.label}</span>
                <span className="font-mono text-xs tabular-nums text-zinc-200">{count}</span>
                <span className="w-9 text-right font-mono text-[11px] tabular-nums text-zinc-500">{pct}%</span>
              </>
            );
            // Nothing to filter (no handler or no projects yet): plain rows, not buttons.
            if (!onFilter || total === 0) {
              return (
                <li key={b.key} className="flex items-center gap-2 px-2 py-1 text-[13px] text-zinc-500">
                  {content}
                </li>
              );
            }
            return (
              <li key={b.key}>
                <button
                  type="button"
                  onClick={() => onFilter(pressed ? "All" : b.filter)}
                  aria-pressed={pressed}
                  aria-label={`${b.label}: ${count} (${pct}%). ${pressed ? "Clear filter" : "Filter list"}`}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-[13px] transition-colors duration-150",
                    pressed ? "bg-elevated text-zinc-100" : "text-zinc-400 hover:bg-raised hover:text-zinc-200",
                    count === 0 && !pressed && "opacity-50"
                  )}
                >
                  {content}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

export default FleetHealthGauge;

/**
 * Bare gauge for standalone empty-state illustrations. Dimmed status slices show what will fill
 * in once something is deployed; the full `FleetHealthGauge` panel is used on `/projects`.
 */
export function FleetHealthPreview({ className }: { className?: string }) {
  const { reducedMotion } = useMotionEngine();
  const slice = 25 - GAP;

  return (
    <div data-testid="fleet-health-preview" className={cn("flex flex-col items-center", className)}>
      <div className="relative w-[232px]">
        <svg
          viewBox="-6 -6 132 72"
          className="w-full overflow-visible"
          role="img"
          aria-label="Fleet health: no projects yet"
        >
          {TICKS.map((t) => (
            <line
              key={t.key}
              x1={t.x1}
              y1={t.y1}
              x2={t.x2}
              y2={t.y2}
              stroke={t.major ? "var(--color-line-hover)" : "var(--color-line)"}
              strokeWidth={t.major ? 1 : 0.75}
              strokeLinecap="round"
            />
          ))}
          <path d={ARC} fill="none" stroke="var(--color-line-subtle)" strokeWidth="9" pathLength={100} />
          {BUCKETS.map((b, i) => (
            <motion.path
              key={b.key}
              d={ARC}
              fill="none"
              stroke={b.stroke}
              strokeOpacity={0.22}
              strokeWidth="9"
              pathLength={100}
              initial={reducedMotion ? false : { strokeDasharray: "0 100", strokeDashoffset: -i * 25 }}
              animate={{ strokeDasharray: `${slice} 100`, strokeDashoffset: -i * 25 }}
              transition={
                reducedMotion ? { duration: 0 } : { duration: 0.45, delay: 0.1 + i * 0.08, ease: [0.23, 1, 0.32, 1] }
              }
            />
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center leading-none">
          <span className="font-heading text-3xl font-semibold tabular-nums text-zinc-300">0%</span>
          <span className="mt-1.5 text-[11px] text-zinc-500">live</span>
        </div>
      </div>

      <ul className="mt-5 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-xs text-zinc-500">
        {BUCKETS.map((b) => (
          <li key={b.key} className="flex items-center gap-1.5">
            <span className={cn("h-1.5 w-1.5 rounded-full opacity-70", b.dot)} aria-hidden="true" />
            {b.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
