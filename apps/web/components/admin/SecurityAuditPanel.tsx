"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronRight,
  Download,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { CollapseReveal } from "@/lib/motion-engine";
import {
  adminApi,
  type SecurityAuditEvent,
  type SecurityAuditVerifyResponse,
} from "@/lib/api/adminApi";

function describeAuditEvent(ev: SecurityAuditEvent): string {
  const actor = ev.user_id || "System";
  const decision = (ev.policy_decision || "ALLOW").toUpperCase();
  const action = ev.action || "event";
  if (action === "deployment.approve") {
    return `${actor} approved a deployment gate`;
  }
  if (action === "deployment.deploy") {
    return `${actor} triggered a live deployment (${decision})`;
  }
  if (action === "admin.impersonate.start") {
    const target = String(ev.details?.target_username || ev.details?.target_email || "user");
    return `Admin ${actor} started read-only support view of ${target}`;
  }
  if (action === "admin.impersonate.stop") {
    return `Admin ${actor} exited read-only support view`;
  }
  if (action === "admin.impersonate.view_projects") {
    return `Admin ${actor} viewed user's project list (read-only)`;
  }
  if (action.startsWith("tool.")) {
    return decision === "BLOCK"
      ? `Policy blocked sandbox tool ${action.slice(5)}`
      : `Sandbox tool ${action.slice(5)} (${decision})`;
  }
  if (action.startsWith("auth.")) {
    return `Authentication action ${action.slice(5)} by ${actor}`;
  }
  return `${action} (${decision}) by ${actor}`;
}

function csvCell(val: unknown): string {
  const str = String(val ?? "");
  return `"${str.replace(/"/g, '""')}"`;
}

function decisionBadgeClass(decision: string): string {
  const norm = decision.toUpperCase();
  if (norm === "BLOCK") {
    return "border-rose-500/30 bg-rose-500/10 text-rose-300";
  }
  if (norm === "REQUIRE_APPROVAL") {
    return "border-amber-500/30 bg-amber-500/10 text-amber-300";
  }
  return "border-emerald-500/30 bg-emerald-500/10 text-emerald-300";
}

export default function SecurityAuditPanel() {
  const [events, setEvents] = useState<SecurityAuditEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [decisionFilter, setDecisionFilter] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<SecurityAuditVerifyResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const loadEvents = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.listSecurityAuditEvents({
        limit: 100,
        decision: decisionFilter || undefined,
        action: actionFilter.trim() || undefined,
      });
      setEvents(res.events || []);
      setTotal(res.total || 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load security audit events");
    } finally {
      setLoading(false);
    }
  }, [decisionFilter, actionFilter]);

  const runVerify = useCallback(async () => {
    setVerifying(true);
    setError(null);
    try {
      const res = await adminApi.verifySecurityAuditChain();
      setVerifyResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to verify audit chain");
    } finally {
      setVerifying(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadEvents();
    }, 0);
    return () => clearTimeout(t);
  }, [loadEvents]);

  useEffect(() => {
    const t = setTimeout(() => {
      void runVerify();
    }, 0);
    return () => clearTimeout(t);
  }, [runVerify]);

  const exportCsv = () => {
    const headers = ["timestamp_utc", "summary", "action", "policy_decision", "user_id", "project_id", "entry_hash"];
    const lines = [
      headers.join(","),
      ...events.map((ev) =>
        [
          csvCell(ev.timestamp_utc || ""),
          csvCell(describeAuditEvent(ev)),
          csvCell(ev.action),
          csvCell(ev.policy_decision),
          csvCell(ev.user_id || "system"),
          csvCell(ev.project_id || ""),
          csvCell(ev.entry_hash),
        ].join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `security-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="mt-5 space-y-4">
      {/* Hash-Chain Integrity Banner */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 ${
          verifyResult === null
            ? "border-zinc-800 bg-[#121215]"
            : verifyResult.intact
            ? "border-emerald-500/30 bg-emerald-500/5"
            : "border-rose-500/40 bg-rose-500/10"
        }`}
      >
        <div className="flex items-center gap-3">
          {verifyResult?.intact === false ? (
            <ShieldAlert className="h-5 w-5 shrink-0 text-rose-400" />
          ) : (
            <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-400" />
          )}
          <div>
            <p className="text-xs font-semibold text-zinc-100">
              {verifyResult === null
                ? "Cryptographic Hash-Chain Status"
                : verifyResult.intact
                ? `Audit Chain Intact (${verifyResult.checked_count} verified event${verifyResult.checked_count === 1 ? "" : "s"})`
                : `Audit Chain Integrity Failure (${verifyResult.checked_count} checked)`}
            </p>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              {verifyResult?.error
                ? verifyResult.error
                : "Every entry is SHA-256 linked to the previous row's hash to detect post-hoc tampering."}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={runVerify}
            disabled={verifying}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-indigo-500/40 bg-indigo-500/10 px-2.5 text-xs font-medium text-indigo-300 hover:bg-indigo-500/20 disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>{verifying ? "Verifying..." : "Verify Chain"}</span>
          </button>
          <button
            type="button"
            onClick={exportCsv}
            disabled={events.length === 0}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-zinc-800 bg-[#121215] px-2.5 text-xs text-zinc-300 hover:border-zinc-700 hover:text-white disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={loadEvents}
            disabled={loading}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-zinc-800 bg-[#121215] px-2.5 text-xs text-zinc-300 hover:border-zinc-700 hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by policy decision"
            value={decisionFilter}
            onChange={(e) => setDecisionFilter(e.target.value)}
            className="h-8 rounded-md border border-zinc-800 bg-[#121215] px-2.5 text-xs text-zinc-200 focus:outline-none"
          >
            <option value="">All Decisions</option>
            <option value="ALLOW">ALLOW</option>
            <option value="BLOCK">BLOCK</option>
            <option value="REQUIRE_APPROVAL">REQUIRE_APPROVAL</option>
          </select>

          <div className="relative w-64">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-500" />
            <input
              type="text"
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              placeholder="Filter by action (e.g. approve)..."
              className="h-8 w-full rounded-md border border-zinc-800 bg-[#121215] pl-8 pr-2.5 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none"
            />
          </div>
        </div>
        <span className="font-mono text-[11px] text-zinc-500">
          Showing {events.length} of {total} events
        </span>
      </div>

      {error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* Audit Events Table */}
      <div className="overflow-x-auto rounded-xl border border-zinc-800 bg-[#121215]">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-zinc-800 bg-[#0d0e12] text-[11px] uppercase tracking-wider text-zinc-400">
            <tr>
              <th className="w-8 px-3 py-2.5" />
              <th className="px-3 py-2.5">Timestamp (UTC)</th>
              <th className="px-3 py-2.5">Action</th>
              <th className="px-3 py-2.5">Decision</th>
              <th className="px-3 py-2.5">Actor</th>
              <th className="px-3 py-2.5">Entry Hash</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/70">
            {loading && events.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-zinc-400">
                  Loading security audit events...
                </td>
              </tr>
            ) : events.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-zinc-400">
                  No security audit events recorded yet.
                </td>
              </tr>
            ) : (
              events.map((ev) => {
                const isOpen = expandedId === ev.id;
                return (
                  <tr
                    key={ev.id}
                    className="cursor-pointer transition-colors hover:bg-zinc-900/50"
                    onClick={() => setExpandedId(isOpen ? null : ev.id)}
                  >
                    <td className="px-3 py-2.5 text-zinc-500">
                      <ChevronRight
                        className={`h-3.5 w-3.5 transition-transform duration-150 ${
                          isOpen ? "rotate-90 text-zinc-300" : ""
                        }`}
                      />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-zinc-400 tabular-nums">
                      {ev.timestamp_utc ? new Date(ev.timestamp_utc).toISOString().replace("T", " ").slice(0, 19) : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-zinc-200">
                      <div className="font-sans text-xs font-medium text-zinc-100">
                        {describeAuditEvent(ev)}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-zinc-400">
                        {ev.action}
                      </div>
                      <CollapseReveal isOpen={isOpen}>
                        <pre className="mt-2 max-w-xl overflow-x-auto rounded-md border border-zinc-800 bg-[#09090b] p-2.5 text-[11px] text-zinc-300">
                          {JSON.stringify(
                            {
                              correlation_id: ev.correlation_id,
                              project_id: ev.project_id,
                              prev_hash: ev.prev_hash,
                              entry_hash: ev.entry_hash,
                              details: ev.details,
                            },
                            null,
                            2
                          )}
                        </pre>
                      </CollapseReveal>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <span
                        className={`inline-flex rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${decisionBadgeClass(
                          ev.policy_decision
                        )}`}
                      >
                        {ev.policy_decision}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-zinc-400 tabular-nums">
                      {ev.user_id || "system"}
                    </td>
                    <td
                      className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-zinc-500"
                      title={ev.entry_hash}
                    >
                      {ev.entry_hash.slice(0, 12)}…
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
