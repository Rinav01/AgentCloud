import { Database } from "lucide-react";

/** Fix database reachability, opened from "What to do next" after a database-related failure. */
export default function DatabaseFixPanel({
  externalDbUrl,
  setExternalDbUrl,
  submitting,
  onApply,
  onClose,
}: {
  externalDbUrl: string;
  setExternalDbUrl: (value: string) => void;
  submitting: boolean;
  onApply: (mode: "provisioned" | "external") => void;
  onClose: () => void;
}) {
  return (
    <div
      id="database-config"
      data-testid="fix-database-panel"
      className="rounded-xl border border-indigo-500/40 bg-surface p-5 space-y-3"
    >
      <div className="flex items-center justify-between">
        <h4 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Database className="h-4 w-4 text-indigo-400" />
          <span>Fix Database Reachability</span>
        </h4>
        <button
          type="button"
          onClick={onClose}
          className="text-xs text-zinc-400 hover:text-zinc-200"
        >
          Close
        </button>
      </div>
      <p className="text-xs text-zinc-400">
        Switch to an isolated platform Postgres container or supply a reachable external DATABASE_URL and re-test without rebuilding your image.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={submitting}
          onClick={() => onApply("provisioned")}
          className="rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          Provision Postgres &amp; Retry Test
        </button>
        <input
          aria-label="External database URL"
          type="text"
          value={externalDbUrl}
          onChange={(e) => setExternalDbUrl(e.target.value)}
          placeholder="postgresql://user:pass@host:5432/app"
          className="min-w-[260px] flex-1 rounded-md border border-zinc-800 bg-canvas px-3 py-1.5 font-mono text-xs text-zinc-100"
        />
        <button
          type="button"
          disabled={submitting || !externalDbUrl.trim()}
          onClick={() => onApply("external")}
          className="rounded-md border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
        >
          Use External URL &amp; Retry
        </button>
      </div>
    </div>
  );
}
