import { useCallback, useRef, useState, type ReactNode } from "react";

/** Lightweight hover tooltip for SVG/HTML charts. Position is relative to the wrapper. */
export function useTooltip<T>() {
  const wrap = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ x: number; y: number; data: T } | null>(null);
  const show = useCallback((ev: { clientX: number; clientY: number }, data: T) => {
    const r = wrap.current?.getBoundingClientRect();
    if (!r) return;
    setTip({ x: ev.clientX - r.left, y: ev.clientY - r.top, data });
  }, []);
  const hide = useCallback(() => setTip(null), []);
  return { wrap, tip, show, hide };
}

export function TooltipBox({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  return (
    <div className="tooltip" style={{ left: x, top: y }} role="tooltip">
      {children}
    </div>
  );
}
