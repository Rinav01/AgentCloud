import { useEffect, useState } from "react";
import type { IconType } from "react-icons";
import { LuCircleCheck, LuCircleX, LuCog, LuExternalLink, LuGlobe, LuLock, LuRocket, LuScanSearch, LuTestTubeDiagonal } from "react-icons/lu";
import { SiGithub } from "react-icons/si";
import type { Deployment, DeploymentState } from "../api/types";
import { secs, titleCase } from "../lib/format";

/** Stations of the deployment state machine in apps/backend/deployment.py. */
const STATIONS: { state: DeploymentState; icon: IconType; label: string }[] = [
  { state: "REPOSITORIES_UPLOADED", icon: SiGithub, label: "Repo received" },
  { state: "SCANNING", icon: LuScanSearch, label: "Scanning" },
  { state: "CONFIGURATION_READY", icon: LuCog, label: "Config ready" },
  { state: "TESTING", icon: LuTestTubeDiagonal, label: "Testing" },
  { state: "PASSED", icon: LuCircleCheck, label: "Passed" },
  { state: "DEPLOYING", icon: LuRocket, label: "Deploying" },
  { state: "RUNNING", icon: LuGlobe, label: "Live" },
];

function useNow(active: boolean) {
  const [n, setN] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const h = setInterval(() => setN(Date.now()), 250);
    return () => clearInterval(h);
  }, [active]);
  return n;
}

/** A subway line: one station per state, the train sits on the current one. */
export function StateRail({ deployment }: { deployment: Deployment }) {
  const terminal = deployment.state === "RUNNING" || deployment.state === "ERROR" || deployment.state === "FAILED";
  const now = useNow(!terminal);
  const reached = new Map(deployment.events.map((e) => [e.state, new Date(e.at).getTime()]));
  const failedAt = deployment.events.find((e) => e.state === "FAILED" || e.state === "ERROR");
  // Where the line broke: the last normal station reached before FAILED/ERROR.
  const lastOk = [...STATIONS].reverse().find((s) => reached.has(s.state));
  const currentIdx = STATIONS.findIndex((s) => s.state === deployment.state);

  return (
    <ol className={`srail ${failedAt ? "is-broken" : ""}`} aria-label="Deployment progress">
      {STATIONS.map((s, i) => {
        const at = reached.get(s.state);
        const next = STATIONS[i + 1] && reached.get(STATIONS[i + 1].state);
        const isCurrent = i === currentIdx && !terminal;
        const isBreak = failedAt && lastOk?.state === s.state;
        const status = isBreak ? "broken" : isCurrent ? "current" : at ? "done" : "ahead";
        const dur = at ? ((next ?? (isCurrent ? now : at)) - at) / 1000 : null;
        return (
          <li key={s.state} className={`srail__stop is-${status}`}>
            <span className="srail__track" />
            <span className="srail__icon">{isBreak ? <LuCircleX /> : <s.icon />}</span>
            <span className="srail__label">{s.label}</span>
            <span className="srail__dur muted">{dur !== null && (next || isCurrent) ? secs(dur) : ""}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Gantt view of the same events: when each state started and how long it lasted. */
export function StateWaterfall({ deployment }: { deployment: Deployment }) {
  const terminal = deployment.state === "RUNNING" || deployment.state === "ERROR";
  const now = useNow(!terminal);
  const t0 = new Date(deployment.created_at).getTime();
  const evs = deployment.events.map((e) => ({ ...e, t: new Date(e.at).getTime() }));
  const end = terminal ? evs[evs.length - 1]?.t ?? now : now;
  const span = Math.max(1, end - t0);
  return (
    <div className="fall" role="img" aria-label="Time spent in each deployment state">
      {evs.map((e, i) => {
        const stop = evs[i + 1]?.t ?? end;
        const left = ((e.t - t0) / span) * 100;
        const width = Math.max(0.6, ((stop - e.t) / span) * 100);
        return (
          <div key={i} className="fall__row">
            <span className="fall__name">{titleCase(e.state)}</span>
            <span className="fall__lane">
              <span className={`fall__bar ${e.state === "ERROR" || e.state === "FAILED" ? "is-error" : ""}`} style={{ left: `${left}%`, width: `${width}%` }} />
            </span>
            <span className="fall__dur muted">{evs[i + 1] || !terminal ? secs((stop - e.t) / 1000) : ""}</span>
          </div>
        );
      })}
      <div className="fall__axis muted">
        <span>0s</span>
        <span>{secs(span / 1000)}</span>
      </div>
    </div>
  );
}

/** The live app, framed as a browser window. Bursts confetti once when it goes live. */
export function LiveAppCard({ url, name }: { url: string; name: string }) {
  return (
    <div className="appcard">
      <Confetti />
      <div className="appcard__chrome">
        <span className="appcard__dots">
          <i />
          <i />
          <i />
        </span>
        <span className="appcard__url">
          <LuLock aria-hidden /> {url.replace(/^https?:\/\//, "")}
        </span>
      </div>
      <div className="appcard__body" aria-hidden>
        <div className="appcard__nav">
          <span />
          <span />
          <span />
        </div>
        <div className="appcard__hero">{name}</div>
        <div className="appcard__rows">
          {[72, 54, 88, 40].map((w, i) => (
            <span key={i} style={{ width: `${w}%` }} />
          ))}
        </div>
      </div>
      <a className="btn btn--primary appcard__open" href={url} target="_blank" rel="noreferrer">
        <LuExternalLink aria-hidden /> Open live app
      </a>
    </div>
  );
}

function Confetti() {
  const pieces = Array.from({ length: 28 });
  return (
    <div className="confetti" aria-hidden>
      {pieces.map((_, i) => (
        <span
          key={i}
          style={{
            ["--x" as string]: `${(Math.sin(i * 7.3) * 0.5 + 0.5) * 100}%`,
            ["--d" as string]: `${(i % 7) * 60}ms`,
            ["--r" as string]: `${(i * 47) % 360}deg`,
            ["--slot" as string]: `var(--slot-${(i % 4) + 1})`,
          }}
        />
      ))}
    </div>
  );
}
