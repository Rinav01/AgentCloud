"use client";

import { useCallback, useEffect, useState } from "react";
import { ShieldAlert, RefreshCw, Trash2, PauseCircle, PlayCircle, CheckCircle2, AlertTriangle } from "lucide-react";
import { backendApi } from "@/lib/api/client";

interface RouteItem {
  slug: string;
  upstream_host: string;
  port: number;
  network: string;
  suspended: boolean;
  last_health_status: string;
  last_request_at: string | null;
  active_connections: number;
}

interface DiagnosticsSnapshot {
  checked_at: string;
  apps_domain: string;
  control_plane_host: string;
  wildcard: { ok: boolean; layer: string; detail: string; url?: string };
  control_plane: { ok: boolean; status_code?: number; captured_by_wildcard?: boolean; detail?: string };
  edge_html: { checked: boolean; modified: boolean; slug?: string; warnings?: string[]; detail?: string };
  cloudflare_checklist: { setting: string; required: string; reason: string }[];
}

export default function AdminRoutesPage() {
  const [routes, setRoutes] = useState<RouteItem[]>([]);
  const [diag, setDiag] = useState<DiagnosticsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async (refreshDiag = false) => {
    setLoading(true);
    setError(null);
    try {
      const [rRes, dRes] = await Promise.all([
        backendApi.get<{ routes: RouteItem[] }>("/api/admin/routes"),
        backendApi.get<DiagnosticsSnapshot>(`/api/admin/diagnostics/routing${refreshDiag ? "?refresh=true" : ""}`),
      ]);
      setRoutes(rRes.routes || []);
      setDiag(dRes);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to load admin routes");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadData(false);
    }, 0);
    return () => clearTimeout(t);
  }, [loadData]);

  const toggleSuspend = async (slug: string, suspended: boolean) => {
    setError(null);
    try {
      await backendApi.post(`/api/admin/routes/${slug}/suspend`, { suspended });
      await loadData(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : `Failed to update route ${slug}`);
    }
  };

  const deleteRoute = async (slug: string) => {
    setError(null);
    try {
      await backendApi.delete(`/api/admin/routes/${slug}`);
      await loadData(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : `Failed to delete route ${slug}`);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6 text-slate-100">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Subdomain Routes & Diagnostics</h1>
          <p className="text-sm text-slate-400">Live route table on 127.0.0.1:8081 and wildcard ingress self-checks</p>
        </div>
        <button
          onClick={() => void loadData(true)}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm hover:bg-slate-800"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          Run Self-Check
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/40 bg-red-950/40 p-3 text-sm text-red-200">
          {error}
        </div>
      )}

      {diag && (
        <div className="grid gap-4 md:grid-cols-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center justify-between text-xs uppercase tracking-wider text-slate-400">
              <span>Wildcard Ingress</span>
              {diag.wildcard.ok ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <AlertTriangle className="h-4 w-4 text-amber-400" />}
            </div>
            <div className="mt-2 text-sm font-medium">{diag.wildcard.layer}</div>
            <div className="mt-1 text-xs text-slate-400">{diag.wildcard.detail}</div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center justify-between text-xs uppercase tracking-wider text-slate-400">
              <span>Control Plane ({diag.control_plane_host})</span>
              {diag.control_plane.ok ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <ShieldAlert className="h-4 w-4 text-red-400" />}
            </div>
            <div className="mt-2 text-sm font-medium">
              {diag.control_plane.ok ? "Isolated on :8080" : "Routing Warning"}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              {diag.control_plane.detail || `HTTP ${diag.control_plane.status_code ?? 200}`}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center justify-between text-xs uppercase tracking-wider text-slate-400">
              <span>Edge HTML Integrity</span>
              {!diag.edge_html.modified ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <AlertTriangle className="h-4 w-4 text-amber-400" />}
            </div>
            <div className="mt-2 text-sm font-medium">
              {diag.edge_html.modified ? "Edge Modification Detected" : "Byte-for-Byte Clean"}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              {diag.edge_html.warnings?.join("; ") || diag.edge_html.detail}
            </div>
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-800 bg-slate-950/60 text-xs uppercase text-slate-400">
            <tr>
              <th className="px-4 py-3">Slug</th>
              <th className="px-4 py-3">Container</th>
              <th className="px-4 py-3">Network</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Last Request</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/80">
            {routes.map((r) => (
              <tr key={r.slug}>
                <td className="px-4 py-3 font-mono text-xs text-blue-300">{r.slug}.{diag?.apps_domain || "kiitroboticsociety.in"}</td>
                <td className="px-4 py-3 font-mono text-xs">{r.upstream_host}:{r.port}</td>
                <td className="px-4 py-3 font-mono text-xs text-slate-400">{r.network || "—"}</td>
                <td className="px-4 py-3">
                  <span className={`rounded-full px-2 py-0.5 text-xs ${r.suspended ? "bg-red-500/20 text-red-300" : "bg-emerald-500/20 text-emerald-300"}`}>
                    {r.suspended ? "Suspended" : r.last_health_status}
                  </span>
                </td>
                <td className="px-4 py-3 text-xs text-slate-400">{r.last_request_at || "Never"}</td>
                <td className="px-4 py-3 text-right space-x-2">
                  <button
                    onClick={() => void toggleSuspend(r.slug, !r.suspended)}
                    className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-xs hover:bg-slate-800"
                  >
                    {r.suspended ? <PlayCircle className="h-3.5 w-3.5" /> : <PauseCircle className="h-3.5 w-3.5" />}
                    {r.suspended ? "Resume" : "Suspend"}
                  </button>
                  <button
                    onClick={() => void deleteRoute(r.slug)}
                    className="inline-flex items-center gap-1 rounded border border-red-800/60 px-2 py-1 text-xs text-red-300 hover:bg-red-950/60"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </button>
                </td>
              </tr>
            ))}
            {routes.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-sm text-slate-500">
                  No active app routes registered.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
