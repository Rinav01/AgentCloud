import { useEffect, useState } from "react";
import { LuArrowDown, LuArrowUp, LuHeartPulse, LuTimer } from "react-icons/lu";
import type { LifecycleEvent, LogEvent, ProcessInfo, SandboxMetrics, SandboxSnapshot, SecurityState } from "../api/types";
import { bytes, secs, titleCase } from "../lib/format";
import { useStore } from "../state/store";
import { ErrorNote, Panel } from "../ui/Panel";
import { LiveChart, type Point } from "../viz/LiveChart";
import { LifecycleRibbon, LogTape, ProcessBubbles, SecurityShield, STATE_ICON } from "../viz/SandboxParts";

interface Feed {
  metrics: SandboxMetrics[];
  logs: LogEvent[];
  timeline: LifecycleEvent[];
  processes: ProcessInfo[];
  security: SecurityState | null;
  snapshot: SandboxSnapshot | null;
  error: string | null;
}

const EMPTY: Feed = { metrics: [], logs: [], timeline: [], processes: [], security: null, snapshot: null, error: null };

/** Initial fetch + SSE stream + a slow refresh for the parts SSE doesn't carry. */
function useSandboxFeed(id: string): Feed {
  const { api } = useStore();
  const [feed, setFeed] = useState<Feed>(EMPTY);

  useEffect(() => {
    setFeed(EMPTY);
    if (!id) return;
    let alive = true;
    const patch = (p: Partial<Feed> | ((f: Feed) => Partial<Feed>)) => alive && setFeed((f) => ({ ...f, ...(typeof p === "function" ? p(f) : p) }));
    const fail = (e: unknown) => patch({ error: e instanceof Error ? e.message : String(e) });

    const refresh = () =>
      Promise.all([api.sandboxTimeline(id), api.sandboxProcesses(id), api.sandboxSnapshot(id)])
        .then(([timeline, processes, snapshot]) => patch({ timeline, processes, snapshot, security: snapshot.security, error: null }))
        .catch(fail);

    api.sandboxMetricsHistory(id, 90).then((metrics) => patch({ metrics })).catch(fail);
    api.sandboxLogs(id, 200).then((logs) => patch({ logs })).catch(() => {});
    api.sandboxSecurity(id).then((security) => patch({ security })).catch(() => {});
    refresh();

    const stop = api.streamSandbox(id, (e) => {
      if (e.event === "metrics") patch((f) => ({ metrics: [...f.metrics.slice(-180), e.data] }));
      else if (e.event === "log") patch((f) => ({ logs: [...f.logs.slice(-300), e.data] }));
      else if (e.event === "state_change")
        patch((f) => ({ timeline: f.timeline.some((t) => t.timestamp === e.data.timestamp && t.state === e.data.state) ? f.timeline : [...f.timeline, e.data] }));
      else if (e.event === "security") patch({ security: e.data });
      else if (e.event === "snapshot") patch({ snapshot: e.data });
    });
    const h = setInterval(refresh, 2500);
    return () => {
      alive = false;
      stop();
      clearInterval(h);
    };
  }, [api, id]);

  return feed;
}

export function Sandbox() {
  const { sandboxId, setSandboxId, mode } = useStore();
  const [draft, setDraft] = useState(sandboxId);
  useEffect(() => setDraft(sandboxId), [sandboxId]);
  const feed = useSandboxFeed(sandboxId);

  const toPoints = (f: (m: SandboxMetrics) => number | null): Point[] =>
    feed.metrics.map((m) => ({ t: new Date(m.timestamp).getTime(), v: f(m) ?? 0 })).sort((a, b) => a.t - b.t);
  const latest = feed.metrics[feed.metrics.length - 1];
  const snap = feed.snapshot;
  const state = feed.timeline[feed.timeline.length - 1]?.state ?? snap?.state ?? "–";
  const StateIcon = STATE_ICON[state];
  const rt = latest?.runtime ?? snap?.runtime;
  const timeoutFrac = rt?.elapsed_seconds && rt?.timeout_seconds ? Math.min(1, rt.elapsed_seconds / rt.timeout_seconds) : 0;

  return (
    <div className="page-grid">
      <Panel
        title="Sandbox monitor"
        hint={mode === "live" ? "Any sandbox created by the backend's SandboxManager." : "Live telemetry from the test sandbox."}
        wide
        aside={
          <form
            className="toolbar"
            onSubmit={(e) => {
              e.preventDefault();
              setSandboxId(draft.trim());
            }}
          >
            <label className="field">
              <span>Sandbox</span>
              <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="sbx-…" spellCheck={false} />
            </label>
            <button className="btn">Watch</button>
          </form>
        }
      >
        {!sandboxId ? (
          <div className="empty muted">Enter a sandbox id, or start a deployment to get one.</div>
        ) : (
          <div className="vitals">
            <div className="vital vital--state">
              {StateIcon && <StateIcon aria-hidden />}
              <span className="vital__v">{titleCase(state)}</span>
              <span className="vital__l">state</span>
            </div>
            <div className="vital">
              <svg viewBox="0 0 36 36" className="ring" aria-hidden>
                <circle r="15" cx="18" cy="18" className="ring__track" />
                <circle r="15" cx="18" cy="18" className="ring__value" strokeDasharray={`${timeoutFrac * 94.2} 94.2`} />
              </svg>
              <span className="vital__v">
                <LuTimer aria-hidden /> {secs(rt?.elapsed_seconds)}
              </span>
              <span className="vital__l">of {secs(rt?.timeout_seconds)} limit</span>
            </div>
            <div className="vital">
              <LuHeartPulse aria-hidden className={`health is-${snap?.health.overall ?? "unknown"}`} />
              <span className="vital__v">{snap?.health.overall ?? "unknown"}</span>
              <span className="vital__l">health</span>
            </div>
            <div className="vital">
              <span className="vital__v">
                <LuArrowDown aria-hidden /> {bytes(latest?.network.rx_bytes ?? snap?.network.rx_bytes)}
              </span>
              <span className="vital__v">
                <LuArrowUp aria-hidden /> {bytes(latest?.network.tx_bytes ?? snap?.network.tx_bytes)}
              </span>
              <span className="vital__l">network in / out</span>
            </div>
          </div>
        )}
        {feed.error && <ErrorNote>Couldn't read this sandbox: {feed.error}</ErrorNote>}
      </Panel>

      {sandboxId && (
        <>
          <Panel title="CPU" className="panel--chart">
            <LiveChart data={toPoints((m) => m.cpu.percent)} max={100} title="CPU use" unit="%" tone="var(--c-analyzer)" limitLabel={latest?.cpu.limit ? `Capped at ${latest.cpu.limit} core` : undefined} />
          </Panel>
          <Panel title="Memory" className="panel--chart">
            <LiveChart
              data={toPoints((m) => (m.memory.used_bytes ?? 0) / 1048576)}
              max={latest?.memory.limit_bytes ? latest.memory.limit_bytes / 1048576 : 1024}
              title="Memory use"
              unit=" MB"
              format={(v) => bytes(v * 1048576)}
              tone="var(--c-agent)"
              limitLabel={latest?.memory.limit_bytes ? `Limit ${bytes(latest.memory.limit_bytes)}` : undefined}
            />
          </Panel>
          <Panel title="Processes" className="panel--chart">
            <LiveChart data={toPoints((m) => m.processes.count)} max={latest?.processes.limit ?? 100} title="Process count" unit="" tone="var(--c-sandbox)" limitLabel={latest?.processes.limit ? `Limit ${latest.processes.limit}` : undefined} />
          </Panel>

          <Panel title="Lifecycle" hint="Every state the sandbox went through, sized by time spent." wide>
            <LifecycleRibbon events={feed.timeline} />
          </Panel>

          <Panel title="Isolation">
            <SecurityShield state={feed.security} />
          </Panel>
          <Panel title="Inside the container" hint="Bubble size is memory, darker means busier." className="panel--span2">
            <ProcessBubbles processes={feed.processes} />
          </Panel>
          <Panel title="Logs" wide>
            <LogTape logs={feed.logs} />
          </Panel>
        </>
      )}
    </div>
  );
}
