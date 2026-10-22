import { LuCircleCheck, LuTriangleAlert, LuCircleX } from "react-icons/lu";

/**
 * Readiness dial (0–100). A ghost arc can show a previous value, so the
 * before/after effect of the AI agent is visible at a glance.
 */
export function Gauge({ value, ghost, size = 220, label = "Readiness" }: { value: number; ghost?: number; size?: number; label?: string }) {
  const r = 80;
  const sweep = 240;
  const circ = 2 * Math.PI * r;
  const arcLen = (circ * sweep) / 360;
  const band = value >= 80 ? "ok" : value >= 50 ? "warn" : "error";
  const Icon = band === "ok" ? LuCircleCheck : band === "warn" ? LuTriangleAlert : LuCircleX;
  const word = band === "ok" ? "Ready to ship" : band === "warn" ? "Needs attention" : "Blocked";
  const dash = (v: number) => `${(arcLen * v) / 100} ${circ}`;

  return (
    <figure className={`gauge is-${band}`} style={{ width: size }} aria-label={`${label}: ${value} of 100, ${word}`}>
      <svg viewBox="0 0 200 180">
        <g transform="translate(100,100) rotate(150)">
          <circle r={r} className="gauge__track" strokeDasharray={`${arcLen} ${circ}`} />
          {ghost !== undefined && <circle r={r} className="gauge__ghost" strokeDasharray={dash(ghost)} />}
          <circle r={r} className="gauge__value" strokeDasharray={dash(value)} />
          {[0, 25, 50, 75, 100].map((t) => {
            const a = ((t / 100) * sweep * Math.PI) / 180;
            return <line key={t} className="gauge__tick" x1={Math.cos(a) * (r + 12)} y1={Math.sin(a) * (r + 12)} x2={Math.cos(a) * (r + 17)} y2={Math.sin(a) * (r + 17)} />;
          })}
        </g>
        <text x="100" y="104" className="gauge__num">
          {value}
        </text>
        <text x="100" y="128" className="gauge__unit">
          {label}
        </text>
      </svg>
      <figcaption className="gauge__caption">
        <Icon aria-hidden /> {word}
        {ghost !== undefined && ghost !== value && <span className="gauge__delta">{value > ghost ? `+${value - ghost}` : value - ghost}</span>}
      </figcaption>
    </figure>
  );
}
