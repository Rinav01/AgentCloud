import { useEffect, useMemo, useState } from "react";
import { LuPause, LuPlay, LuRotateCcw } from "react-icons/lu";
import type { ToolCallLog } from "../api/types";
import { GeminiIcon, TOOL_META } from "../ui/icons";

/**
 * The remediation agent's loop, drawn as an orbit: Gemini at the core, the nine
 * sandbox tools around it. Each tool call fires a beam from the core to the
 * tool. While the job runs we only know how many calls happened (the status
 * endpoint returns a count), so the core pulses; once the result arrives the
 * full audit log can be replayed and scrubbed.
 */

const TOOLS = Object.keys(TOOL_META);
const KIND_SLOT: Record<string, number> = { read: 1, exec: 2, verify: 3, write: 4 };
const KIND_LABEL: Record<string, string> = { read: "Read", write: "Write", exec: "Run", verify: "Verify" };

export function AgentOrbit({ calls, liveCount, running }: { calls: ToolCallLog[]; liveCount: number; running: boolean }) {
  const [cursor, setCursor] = useState(-1);
  const [playing, setPlaying] = useState(false);

  // Start a replay as soon as the audit log arrives.
  useEffect(() => {
    if (calls.length) {
      setCursor(0);
      setPlaying(true);
    } else {
      setCursor(-1);
      setPlaying(false);
    }
  }, [calls]);

  useEffect(() => {
    if (!playing || !calls.length) return;
    if (cursor >= calls.length - 1) {
      setPlaying(false);
      return;
    }
    const h = setTimeout(() => setCursor((c) => c + 1), 750);
    return () => clearTimeout(h);
  }, [playing, cursor, calls.length]);

  const cx = 260;
  const cy = 200;
  const R = 158;
  const place = useMemo(
    () =>
      Object.fromEntries(
        TOOLS.map((t, i) => {
          const a = -Math.PI / 2 + (i / TOOLS.length) * Math.PI * 2;
          return [t, { x: cx + Math.cos(a) * R, y: cy + Math.sin(a) * R }];
        }),
      ) as Record<string, { x: number; y: number }>,
    [],
  );

  const current = cursor >= 0 ? calls[cursor] : null;
  const usage: Record<string, number> = {};
  calls.slice(0, cursor + 1).forEach((c) => (usage[c.tool_name] = (usage[c.tool_name] ?? 0) + 1));

  return (
    <div className="orbit">
      <svg viewBox="0 0 520 400" className="orbit__svg" role="img" aria-label="AI agent tool calls">
        <circle cx={cx} cy={cy} r={R} className="orbit__ring" />
        {TOOLS.map((t) => {
          const p = place[t];
          const active = current?.tool_name === t;
          return <line key={`l-${t}`} x1={cx} y1={cy} x2={p.x} y2={p.y} className={`orbit__spoke ${active ? "is-active" : ""}`} />;
        })}
        {current && (
          <line
            key={`beam-${cursor}`}
            x1={cx}
            y1={cy}
            x2={place[current.tool_name]?.x ?? cx}
            y2={place[current.tool_name]?.y ?? cy}
            className="orbit__beam"
            style={{ stroke: `var(--slot-${KIND_SLOT[TOOL_META[current.tool_name]?.kind ?? "read"]})` }}
          />
        )}
        <g transform={`translate(${cx},${cy})`} className={`orbit__core ${running ? "is-thinking" : ""}`}>
          <circle r="62" className="orbit__corehalo" />
          <circle r="48" className="orbit__coredisc" />
          <foreignObject x="-20" y="-28" width="40" height="40">
            <div className="orbit__coreicon">
              <GeminiIcon size={40} />
            </div>
          </foreignObject>
          <text y="28" className="orbit__corecount">
            {calls.length ? `${cursor + 1}/${calls.length}` : liveCount}
          </text>
        </g>
        {TOOLS.map((t) => {
          const p = place[t];
          const meta = TOOL_META[t];
          const active = current?.tool_name === t;
          const n = usage[t] ?? 0;
          return (
            <g key={t} transform={`translate(${p.x},${p.y})`} className={`orbit__tool ${active ? "is-active" : ""} ${n ? "is-used" : ""}`} style={{ ["--slot" as string]: `var(--slot-${KIND_SLOT[meta.kind]})` }}>
              <circle r="26" className="orbit__tooldisc" />
              <foreignObject x="-11" y="-11" width="22" height="22">
                <div className="orbit__toolicon">
                  <meta.icon size={22} />
                </div>
              </foreignObject>
              {n > 0 && (
                <g transform="translate(19,-19)">
                  <circle r="10" className="orbit__badge" />
                  <text y="4" className="orbit__badgetext">
                    {n}
                  </text>
                </g>
              )}
              <text y="42" className="orbit__toollabel">
                {meta.label}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="orbit__side">
        <div className="orbit__controls">
          <button className="btn btn--ghost" disabled={!calls.length} onClick={() => setPlaying((p) => !p)} aria-label={playing ? "Pause replay" : "Play replay"}>
            {playing ? <LuPause /> : <LuPlay />} {playing ? "Pause" : "Replay"}
          </button>
          <button
            className="btn btn--ghost"
            disabled={!calls.length}
            onClick={() => {
              setCursor(0);
              setPlaying(true);
            }}
            aria-label="Restart replay"
          >
            <LuRotateCcw />
          </button>
          <ul className="legend legend--inline">
            {Object.entries(KIND_LABEL).map(([k, l]) => (
              <li key={k}>
                <span className="legend__swatch" style={{ background: `var(--slot-${KIND_SLOT[k]})` }} /> {l}
              </li>
            ))}
          </ul>
        </div>

        <ol className="tape" aria-label="Tool call sequence">
          {calls.map((c, i) => {
            const meta = TOOL_META[c.tool_name];
            const Icon = meta?.icon;
            return (
              <li key={c.sequence}>
                <button
                  className={`tape__cell ${i === cursor ? "is-current" : i < cursor ? "is-past" : ""} ${c.success ? "" : "is-failed"}`}
                  style={{ ["--slot" as string]: `var(--slot-${KIND_SLOT[meta?.kind ?? "read"]})` }}
                  onClick={() => {
                    setPlaying(false);
                    setCursor(i);
                  }}
                  aria-label={`Step ${c.sequence}: ${meta?.label ?? c.tool_name}`}
                >
                  {Icon && <Icon />}
                </button>
              </li>
            );
          })}
          {!calls.length &&
            Array.from({ length: Math.max(liveCount, 6) }).map((_, i) => (
              <li key={i}>
                <span className={`tape__cell ${i < liveCount ? "is-past" : "is-pending"}`} />
              </li>
            ))}
        </ol>

        {current ? (
          <div className="callcard">
            <div className="callcard__head">
              <span className="callcard__step">Step {current.sequence}</span>
              <strong>{TOOL_META[current.tool_name]?.label ?? current.tool_name}</strong>
            </div>
            {Object.keys(current.arguments).length > 0 && (
              <pre className="callcard__args">
                {Object.entries(current.arguments)
                  .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
                  .join("\n")}
              </pre>
            )}
            <div className="callcard__result">{current.result_summary || (current.success ? "Done" : "Failed")}</div>
          </div>
        ) : (
          <div className="callcard callcard--empty muted">{running ? "The agent is working in the sandbox." : "Start the agent to watch it work."}</div>
        )}
      </div>
    </div>
  );
}
