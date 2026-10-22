import { hierarchy, pack } from "d3-hierarchy";
import type { IconType } from "react-icons";
import {
  LuActivity,
  LuCircle,
  LuCircleCheck,
  LuCircleDot,
  LuCircleX,
  LuClock,
  LuCpu,
  LuFolderTree,
  LuHammer,
  LuHeartPulse,
  LuLock,
  LuLockOpen,
  LuNetwork,
  LuPackage,
  LuPlay,
  LuRadar,
  LuScanSearch,
  LuShield,
  LuTestTubeDiagonal,
  LuTimer,
  LuTrash2,
  LuTriangleAlert,
  LuUnplug,
  LuUserX,
} from "react-icons/lu";
import type { ControlStatus, LifecycleEvent, LogEvent, ProcessInfo, SecurityState } from "../api/types";
import { bytes, secs, titleCase } from "../lib/format";
import { TooltipBox, useTooltip } from "../ui/Tooltip";

// ------------------------------------------------------------------ Lifecycle

export const STATE_ICON: Record<string, IconType> = {
  CREATED: LuCircleDot,
  PREPARING: LuPackage,
  ANALYZING: LuScanSearch,
  PLANNING: LuFolderTree,
  BUILDING: LuHammer,
  STARTING: LuPlay,
  HEALTH_CHECK: LuHeartPulse,
  RUNNING: LuActivity,
  FUNCTIONAL_TEST: LuTestTubeDiagonal,
  LOAD_TEST: LuTestTubeDiagonal,
  SCALING_TEST: LuTestTubeDiagonal,
  COLLECTING: LuRadar,
  COMPLETED: LuCircleCheck,
  TIMEOUT: LuClock,
  FAILED: LuCircleX,
  CLEANING: LuTrash2,
  DESTROYED: LuCircle,
};

/**
 * The sandbox's journey through its state machine, drawn from real lifecycle
 * events: a station per state it actually visited, and a ribbon below whose
 * segment widths are the time spent in each state.
 */
export function LifecycleRibbon({ events, now = Date.now() }: { events: LifecycleEvent[]; now?: number }) {
  const { wrap, tip, show, hide } = useTooltip<{ state: string; dur: number }>();
  if (!events.length) return <div className="empty muted">No lifecycle events yet.</div>;
  const times = events.map((e) => new Date(e.timestamp).getTime());
  const last = events[events.length - 1];
  const terminal = last.state === "DESTROYED";
  const segs = events.map((e, i) => ({
    state: e.state,
    dur: Math.max(0.05, ((times[i + 1] ?? (terminal ? times[i] + 1 : now)) - times[i]) / 1000),
    current: i === events.length - 1 && !terminal,
    error: e.error,
  }));
  const total = segs.reduce((a, s) => a + s.dur, 0);
  const ahead = terminal ? [] : ["CLEANING", "DESTROYED"].filter((s) => !events.some((e) => e.state === s));

  return (
    <div className="ribbon" ref={wrap}>
      <ol className="ribbon__stations">
        {segs.map((s, i) => {
          const Icon = STATE_ICON[s.state] ?? LuCircleDot;
          return (
            <li key={i} className={`station ${s.current ? "is-current" : "is-done"} ${s.error ? "is-error" : ""}`}>
              <span className="station__icon">
                <Icon />
              </span>
              <span className="station__label">{titleCase(s.state)}</span>
            </li>
          );
        })}
        {ahead.map((s) => {
          const Icon = STATE_ICON[s];
          return (
            <li key={s} className="station is-ahead">
              <span className="station__icon">
                <Icon />
              </span>
              <span className="station__label">{titleCase(s)}</span>
            </li>
          );
        })}
      </ol>
      <div className="ribbon__bar" role="img" aria-label="Time spent in each sandbox state">
        {segs.map((s, i) => (
          <span
            key={i}
            className={`ribbon__seg ${s.current ? "is-current" : ""}`}
            style={{ flexGrow: s.dur / total, ["--i" as string]: i }}
            onMouseMove={(e) => show(e, s)}
            onMouseLeave={hide}
          />
        ))}
      </div>
      <div className="ribbon__scale muted">
        <span>0s</span>
        <span>{secs(total)}</span>
      </div>
      {tip && (
        <TooltipBox x={tip.x} y={tip.y}>
          <strong>{titleCase(tip.data.state)}</strong>
          <div className="muted">{secs(tip.data.dur)}</div>
        </TooltipBox>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Security

const CONTROLS: { key: keyof SecurityState; label: string; good: ControlStatus[]; icon: IconType }[] = [
  { key: "network_isolated", label: "Network isolated", good: ["enabled", "restricted"], icon: LuNetwork },
  { key: "privileged", label: "Unprivileged", good: ["disabled"], icon: LuUserX },
  { key: "docker_socket_available", label: "No Docker socket", good: ["unavailable", "disabled"], icon: LuUnplug },
  { key: "resource_limits_active", label: "CPU, memory, PID caps", good: ["enabled"], icon: LuCpu },
  { key: "filesystem_restricted", label: "Workspace only", good: ["enabled", "restricted"], icon: LuFolderTree },
  { key: "timeout_active", label: "Kill on timeout", good: ["enabled"], icon: LuTimer },
];

/** Six isolation guarantees around a shield; each lock closes when enforced. */
export function SecurityShield({ state }: { state: SecurityState | null }) {
  const enforced = state ? CONTROLS.filter((c) => c.good.includes(state[c.key])).length : 0;
  return (
    <div className="shield">
      <div className={`shield__core ${enforced === 6 ? "is-full" : ""}`}>
        <LuShield className="shield__glyph" aria-hidden />
        <span className="shield__count">
          {enforced}/{CONTROLS.length}
        </span>
      </div>
      <ul className="shield__controls">
        {CONTROLS.map((c) => {
          const status = state?.[c.key] ?? "unknown";
          const ok = c.good.includes(status);
          const unknown = status === "unknown";
          return (
            <li key={c.key} className={ok ? "is-ok" : unknown ? "is-unknown" : "is-bad"} title={`${c.label}: ${status}`}>
              <c.icon className="shield__icon" aria-hidden />
              <span>{c.label}</span>
              {ok ? <LuLock aria-label="enforced" /> : unknown ? <LuTriangleAlert aria-label="unknown" /> : <LuLockOpen aria-label="not enforced" />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------------ Processes

/** Processes inside the sandbox: bubble size is memory, fill strength is CPU. */
export function ProcessBubbles({ processes, size = 260 }: { processes: ProcessInfo[]; size?: number }) {
  const { wrap, tip, show, hide } = useTooltip<ProcessInfo>();
  if (!processes.length) return <div className="empty muted">No processes reported.</div>;
  const root = pack<ProcessInfo>()
    .size([size, size])
    .padding(6)(hierarchy<any>({ children: processes }).sum((d: any) => Math.max(1, (d.memory_bytes ?? 0) / 1048576)));
  return (
    <div className="bubbles" ref={wrap}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label="Processes in the sandbox">
        {root.leaves().map((n) => {
          const p = n.data as ProcessInfo;
          const cpu = Math.min(100, p.cpu_percent ?? 0);
          const name = shortName(p.command);
          return (
            <g key={p.pid} transform={`translate(${n.x},${n.y})`} onMouseMove={(e) => show(e, p)} onMouseLeave={hide}>
              <circle r={n.r} className="bubble" style={{ fillOpacity: 0.16 + (cpu / 100) * 0.7 }} />
              {n.r > 22 && (
                <text className="bubble__label" y="4">
                  {name}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {tip && (
        <TooltipBox x={tip.x} y={tip.y}>
          <strong>PID {tip.data.pid}</strong>
          <div>
            <code>{tip.data.command.slice(0, 64)}</code>
          </div>
          <div className="muted">
            CPU {tip.data.cpu_percent ?? "–"}%, {bytes(tip.data.memory_bytes)} memory
          </div>
        </TooltipBox>
      )}
    </div>
  );
}

function shortName(cmd: string): string {
  const first = cmd.split(" ").find((t) => !t.startsWith("-") && t !== "sh" && t !== "python" && t !== "-m" && t !== "-c") ?? cmd;
  return first.split("/").pop()!.slice(0, 12);
}

// ------------------------------------------------------------------ Logs

export function LogTape({ logs, max = 14 }: { logs: LogEvent[]; max?: number }) {
  const shown = logs.slice(-max);
  if (!shown.length) return <div className="empty muted">Logs appear here as the sandbox works.</div>;
  return (
    <ol className="logtape" aria-live="polite">
      {shown.map((l, i) => (
        <li key={i} className={`log is-${l.level.toLowerCase()}`}>
          <span className="log__time">{new Date(l.timestamp).toLocaleTimeString([], { hour12: false })}</span>
          <span className="log__svc">{l.service}</span>
          <span className="log__msg">{l.message}</span>
        </li>
      ))}
    </ol>
  );
}
