"use client";

import { useCallback, useEffect, useState } from "react";
import { Brain, Play, RotateCcw, Sparkles, TrendingDown, CheckCircle2, XCircle } from "lucide-react";
import { apiRequest } from "@/lib/api/client";

interface MemoryItem {
  id: string;
  project_id: string;
  text: string;
  tags: string[];
  worked: boolean | null;
  type: string;
}

interface RecalledItem {
  memory_id: string;
  text: string;
  worked: boolean | null;
  same_project: boolean;
  tags: string[];
}

interface LearningCurvePoint {
  deploy_index: number;
  project_id: string;
  framework: string;
  error_class: string;
  outcome: string;
  remediation_worked: boolean;
  retries: number;
  duration_sec: number;
}

interface MemoryStatus {
  enabled: boolean;
  configured: boolean;
  available?: boolean;
  state?: string;
  reason?: string | null;
  base_url: string;
  workspace_bank_id: string;
  demo_bank_id: string;
}

export default function MemoryPanel({ projectId }: { projectId?: string }) {
  const [status, setStatus] = useState<MemoryStatus | null>(null);
  const [demoMode, setDemoMode] = useState<boolean>(false);
  const [grouped, setGrouped] = useState<Record<string, MemoryItem[]>>({});
  const [recalledMap, setRecalledMap] = useState<Record<string, RecalledItem[]>>({});
  const [curve, setCurve] = useState<LearningCurvePoint[]>([]);
  const [bankId, setBankId] = useState<string>("");
  const [source, setSource] = useState<string>("hindsight");
  const [sourceError, setSourceError] = useState<string | null>(null);
  // Set when the memory service couldn't be reached, so the empty list isn't read as "no memories".
  const [loadFailed, setLoadFailed] = useState(false);
  const [runningDemo, setRunningDemo] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [demoMessage, setDemoMessage] = useState<string | null>(null);

  const loadMemory = useCallback(async (useDemo: boolean) => {
    try {
      const [st, itemsRes, metricsRes] = await Promise.all([
        apiRequest<MemoryStatus>("/memory/status"),
        apiRequest<{
          bank_id: string;
          source: string;
          error?: string | null;
          grouped: Record<string, MemoryItem[]>;
          recalled_by_project: Record<string, RecalledItem[]>;
        }>(`/memory/items?demo=${useDemo}`),
        apiRequest<{ learning_curve: LearningCurvePoint[] }>(`/memory/metrics?demo=${useDemo}`),
      ]);
      setStatus(st);
      setBankId(itemsRes.bank_id);
      setSource(itemsRes.source);
      setSourceError(itemsRes.error ?? null);
      setGrouped(itemsRes.grouped || {});
      setRecalledMap(itemsRes.recalled_by_project || {});
      setCurve(metricsRes.learning_curve || []);
      setLoadFailed(false);
    } catch {
      // Optional panel: keep the page working, but don't pretend the bank is empty.
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!active) return;
      await loadMemory(demoMode);
    };
    void run();
    return () => {
      active = false;
    };
  }, [demoMode, loadMemory]);

  const handleToggleMemory = async () => {
    if (!status) return;
    setToggling(true);
    try {
      const next = !status.enabled;
      await apiRequest("/memory/toggle", {
        method: "POST",
        body: JSON.stringify({ enabled: next }),
      });
      setStatus({ ...status, enabled: next });
      setDemoMessage(
        next
          ? "Hindsight Memory ON — agent will recall past fixes and retain new outcomes."
          : "Hindsight Memory OFF — agent will run generically without recall or retain (baseline)."
      );
    } finally {
      setToggling(false);
    }
  };

  const handleRunDemo = async () => {
    setRunningDemo(true);
    setDemoMode(true);
    setDemoMessage("Running 5-deployment Hindsight learning sequence...");
    try {
      const res = await apiRequest<{
        memory_enabled: boolean;
        deploys: Array<{ deploy_index: number; used_memory: boolean; retries: number; duration_sec: number }>;
      }>("/memory/demo/run", {
        method: "POST",
        body: JSON.stringify({ reset_first: true }),
      });
      const first = res.deploys[0];
      const last = res.deploys[res.deploys.length - 1];
      setDemoMessage(
        `Demo complete (${res.memory_enabled ? "Memory ON" : "Memory OFF"}): Deploy #1 took ${first?.retries ?? 0} retries (${first?.duration_sec ?? 0}s) → Deploy #${last?.deploy_index ?? 5} took ${last?.retries ?? 0} retries (${last?.duration_sec ?? 0}s).`
      );
      await loadMemory(true);
    } catch (err) {
      setDemoMessage(`Demo failed: ${err instanceof Error ? err.message : "unknown error"}`);
    } finally {
      setRunningDemo(false);
    }
  };

  const handleResetDemo = async () => {
    setRunningDemo(true);
    try {
      await apiRequest("/memory/demo/reset", { method: "POST" });
      setDemoMessage("Demo memory bank reset cleanly.");
      await loadMemory(true);
    } finally {
      setRunningDemo(false);
    }
  };

  const activeRecalled =
    (projectId && recalledMap[projectId]) ||
    Object.values(recalledMap).flat().slice(0, 4);

  const projectKeys = Object.keys(grouped);
  const maxDuration = Math.max(1, ...curve.map((c) => c.duration_sec));

  return (
    <div className="rounded-xl border border-zinc-800 bg-surface overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/80 bg-zinc-950/60 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-indigo-300">
            <Brain className="h-4 w-4" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h4 className="text-xs font-semibold text-zinc-100">Hindsight Persistent Memory</h4>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  status?.enabled
                    ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                    : "bg-zinc-800 text-zinc-400 border border-zinc-700"
                }`}
              >
                {status?.enabled ? "Memory ON" : "Memory OFF"}
              </span>
              <span className="text-[11px] font-mono text-zinc-500">
                bank={bankId || "agentcloud-workspace"} ({source})
              </span>
              {status && status.state && status.state !== "available" && (status.reason || sourceError) && (
                <span className="text-[10px] text-amber-300" title={status.base_url}>
                  {status.reason || sourceError}
                </span>
              )}
            </div>
            <p className="text-[11px] text-zinc-400">
              Remembers deployment failures &amp; verified fixes across projects (secrets redacted)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setDemoMode((v) => !v)}
            className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
              demoMode
                ? "border-indigo-500/40 bg-indigo-500/15 text-indigo-200"
                : "border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800"
            }`}
          >
            {demoMode ? "Viewing: Demo Bank" : "Viewing: Workspace Bank"}
          </button>

          <button
            type="button"
            disabled={toggling || !status}
            onClick={() => void handleToggleMemory()}
            className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
              status?.enabled
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                : "border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
            }`}
          >
            {status?.enabled ? "Switch Memory OFF" : "Switch Memory ON"}
          </button>

          <button
            type="button"
            disabled={runningDemo}
            onClick={() => void handleRunDemo()}
            className="inline-flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-600/20 px-2.5 py-1 text-[11px] font-medium text-indigo-200 hover:bg-indigo-600/30 disabled:opacity-50"
          >
            <Play className="h-3 w-3" />
            {runningDemo ? "Running Demo..." : "Run 5-Deploy Demo"}
          </button>

          <button
            type="button"
            disabled={runningDemo}
            onClick={() => void handleResetDemo()}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
          >
            <RotateCcw className="h-3 w-3" />
            Reset Demo
          </button>
        </div>
      </div>

      {demoMessage && (
        <div className="border-b border-zinc-800/70 bg-indigo-950/20 px-4 py-2 text-[11px] text-indigo-200">
          {demoMessage}
        </div>
      )}

      <div className="p-4 space-y-4">
        {/* Recalled During Current / Recent Deploy */}
        {activeRecalled.length > 0 && (
          <div className="rounded-lg border border-indigo-500/30 bg-indigo-950/20 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-200">
              <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
              Recalled from Hindsight During Remediation ({activeRecalled.length})
            </div>
            <div className="space-y-1.5">
              {activeRecalled.map((m, idx) => (
                <div
                  key={`${m.memory_id}-${idx}`}
                  className="rounded border border-indigo-500/20 bg-zinc-950/70 px-2.5 py-1.5 text-[11px] text-zinc-200"
                >
                  <span
                    className={`mr-1.5 inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                      m.worked === true
                        ? "bg-emerald-500/20 text-emerald-300"
                        : m.worked === false
                          ? "bg-rose-500/20 text-rose-300"
                          : "bg-zinc-700 text-zinc-300"
                    }`}
                  >
                    {m.worked === true ? "WORKED" : m.worked === false ? "FAILED BEFORE" : "INFO"}
                  </span>
                  <span className="mr-1.5 text-[11px] font-mono text-indigo-300">
                    [{m.same_project ? "same-project" : "cross-project"}]
                  </span>
                  {m.text}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Learning Curve View */}
        {curve.length > 0 && (
          <div className="rounded-lg border border-zinc-800 bg-zinc-950/50 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-zinc-200">
                <TrendingDown className="h-3.5 w-3.5 text-emerald-400" />
                Learning Curve (Attempts &amp; Time-to-Fix Across Deploys)
              </span>
              <span className="text-[11px] font-mono text-zinc-500">{curve.length} deploy(s)</span>
            </div>
            <div className="space-y-1.5">
              {curve.map((pt) => {
                const widthPct = Math.max(8, Math.round((pt.duration_sec / maxDuration) * 100));
                return (
                  <div key={pt.deploy_index} className="grid grid-cols-12 items-center gap-2 text-[11px]">
                    <div className="col-span-4 truncate font-mono text-zinc-300">
                      #{pt.deploy_index} {pt.project_id}
                    </div>
                    <div className="col-span-5">
                      <div className="h-2.5 w-full rounded bg-zinc-900 overflow-hidden">
                        <div
                          className={`h-full rounded ${
                            pt.retries === 0 ? "bg-emerald-500" : "bg-amber-500"
                          }`}
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                    </div>
                    <div className="col-span-3 text-right font-mono text-[11px] text-zinc-400">
                      {pt.retries} retries · {pt.duration_sec}s
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Memories Grouped by Project */}
        <div className="space-y-2">
          <div className="text-[11px] font-semibold text-zinc-300">
            Stored Memories by Project ({projectKeys.length})
          </div>
          {loadFailed ? (
            <div role="status" data-testid="memory-load-failed" className="rounded-lg border border-dashed border-amber-500/30 px-3 py-4 text-center text-xs text-amber-200">
              Couldn&apos;t reach the memory service, so stored memories can&apos;t be shown right now. Deployments still work.
            </div>
          ) : projectKeys.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-800 px-3 py-4 text-center text-[11px] text-zinc-500">
              No memories stored in this bank yet. Run a deploy or click &ldquo;Run 5-Deploy Demo&rdquo; to watch Hindsight learn.
            </div>
          ) : (
            <div className="grid gap-2.5 md:grid-cols-2">
              {projectKeys.map((proj) => (
                <div
                  key={proj}
                  className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono font-semibold text-zinc-100">{proj}</span>
                    <span className="text-[11px] text-zinc-500">{grouped[proj].length} item(s)</span>
                  </div>
                  <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                    {grouped[proj].map((mem, idx) => (
                      <div
                        key={`${mem.id}-${idx}`}
                        className="flex items-start gap-1.5 rounded bg-zinc-900/70 px-2 py-1 text-[11px] text-zinc-300"
                      >
                        {mem.worked === true ? (
                          <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
                        ) : mem.worked === false ? (
                          <XCircle className="mt-0.5 h-3 w-3 shrink-0 text-rose-400" />
                        ) : (
                          <Brain className="mt-0.5 h-3 w-3 shrink-0 text-indigo-400" />
                        )}
                        <span className="leading-snug">{mem.text}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
