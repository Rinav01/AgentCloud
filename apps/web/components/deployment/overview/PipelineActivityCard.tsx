import Link from "next/link";
import { Clock } from "lucide-react";
import { formatDuration } from "@/lib/deployment/formatDuration";

const ANSI_RE = /\x1b\[[0-9;]*[A-Za-z]/g;

/** The most recent non-empty log line, without colour codes. */
export function latestLogLine(lines: readonly string[]): string | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const text = String(lines[i] ?? "").replace(ANSI_RE, "").trim();
    if (text) return text;
  }
  return null;
}

const STOPPED_STATES = ["FAILED", "ERROR", "CANCELLED"];

/**
 * Pipeline activity: a one-line summary. The full logs live on Pipeline & Logs.
 * Shown while a run is active, or after it stopped if it left logs.
 */
export default function PipelineActivityCard({
  projectId,
  state,
  terminalStates,
  streamLogs,
  elapsedSeconds,
  localhostWarnings,
}: {
  projectId: string;
  state: string;
  terminalStates: readonly string[];
  streamLogs: readonly string[];
  elapsedSeconds: number;
  localhostWarnings: ReadonlyArray<{ id: string; message: string }>;
}) {
  const runStopped = STOPPED_STATES.includes(state);
  if (terminalStates.includes(state) && !(runStopped && streamLogs.length > 0)) return null;
  const lastLine = latestLogLine(streamLogs);
  const elapsedLabel = formatDuration(elapsedSeconds);
  return (
    <div
      data-testid="live-pipeline-progress"
      className="rounded-xl border border-zinc-800 bg-surface p-4 sm:p-5 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className={`h-2 w-2 rounded-full ${
              runStopped ? "bg-rose-400" : "bg-blue-400 animate-pulse"
            }`}
          />
          <span className="text-xs sm:text-sm font-semibold text-zinc-100">
            {runStopped ? "This run stopped" : "Deployment in progress"}
          </span>
          {!runStopped && elapsedLabel && (
            <span className="inline-flex items-center gap-1 font-mono text-xs text-zinc-400">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{elapsedLabel}</span>
            </span>
          )}
        </div>
        <Link
          href={`/projects/${projectId}/deploy`}
          className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white"
        >
          {runStopped ? "View the logs from this run" : "View full logs"} →
        </Link>
      </div>
      {lastLine && (
        <p
          data-testid="latest-log-line"
          className="truncate font-mono text-xs text-zinc-400"
          title={lastLine}
        >
          <span className="text-zinc-400">Latest: </span>
          {lastLine}
        </p>
      )}
      {localhostWarnings.length > 0 && (
        <div
          data-testid="localhost-url-warning"
          className="rounded-lg border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-xs text-amber-200 space-y-1"
        >
          <div className="font-semibold text-amber-300">
            Container Network Rewrite Active for Localhost URL
          </div>
          {localhostWarnings.map((w) => (
            <p key={w.id} className="text-xs leading-relaxed text-amber-100/90">
              {w.message}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
