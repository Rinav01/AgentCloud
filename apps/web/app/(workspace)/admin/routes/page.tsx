"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ShieldAlert,
  RefreshCw,
  Trash2,
  PauseCircle,
  PlayCircle,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import { backendApi } from "@/lib/api/client";
import PageShell from "@/components/layout/PageShell";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/ToastProvider";
import { toFriendlyError } from "@/lib/errors/friendlyError";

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
  const { toast } = useToast();
  const [routes, setRoutes] = useState<RouteItem[]>([]);
  const [diag, setDiag] = useState<DiagnosticsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [routePendingDelete, setRoutePendingDelete] = useState<string | null>(null);
  const [deletingRoute, setDeletingRoute] = useState(false);

  const loadData = useCallback(async (refreshDiag = false) => {
    setLoading(true);
    setError(null);
    try {
      const [rRes, dRes] = await Promise.all([
        backendApi.get<{ routes: RouteItem[] }>("/api/admin/routes"),
        backendApi.get<DiagnosticsSnapshot>(
          `/api/admin/diagnostics/routing${refreshDiag ? "?refresh=true" : ""}`
        ),
      ]);
      setRoutes(rRes.routes || []);
      setDiag(dRes);
    } catch (e: unknown) {
      const friendly = toFriendlyError(e);
      setError(`${friendly.title}: ${friendly.message}`);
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
      await backendApi.post(`/api/admin/routes/${encodeURIComponent(slug)}/suspend`, {
        suspended,
      });
      toast({
        tone: "success",
        title: suspended ? `Suspended ${slug}` : `Resumed ${slug}`,
      });
      await loadData(false);
    } catch (e) {
      const friendly = toFriendlyError(e);
      setError(`${friendly.title}: ${friendly.message}`);
      toast({ tone: "error", title: friendly.title, description: friendly.message });
    }
  };

  const confirmDeleteRoute = async () => {
    if (!routePendingDelete) return;
    const slug = routePendingDelete;
    setDeletingRoute(true);
    setError(null);
    try {
      await backendApi.delete(`/api/admin/routes/${encodeURIComponent(slug)}`);
      setRoutePendingDelete(null);
      toast({
        tone: "success",
        title: `Deleted route ${slug}`,
        description: "Wildcard ingress mapping and container route removed.",
      });
      await loadData(false);
    } catch (e) {
      const friendly = toFriendlyError(e);
      setError(`${friendly.title}: ${friendly.message}`);
      toast({ tone: "error", title: friendly.title, description: friendly.message });
    } finally {
      setDeletingRoute(false);
    }
  };

  return (
    <PageShell
      maxWidth="wide"
      header={{
        backHref: "/admin",
        backLabel: "Back to Admin Console",
        eyebrow: "Ingress & Routing Diagnostics",
        title: "Subdomain Routes & Diagnostics",
        subtitle: "Live route table on 127.0.0.1:8081 and wildcard ingress self-checks",
        actions: (
          <Button
            variant="secondary"
            size="sm"
            loading={loading}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={() => void loadData(true)}
          >
            Run Self-Check
          </Button>
        ),
      }}
    >
      <div className="space-y-6">
        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-200"
          >
            {error}
          </div>
        )}

        {diag && (
          <div className="grid gap-4 md:grid-cols-3">
            <Card padding="sm">
              <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-zinc-400">
                <span>Wildcard Ingress</span>
                {diag.wildcard.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-amber-400" />
                )}
              </div>
              <div className="mt-2 text-sm font-semibold text-zinc-100">
                {diag.wildcard.layer}
              </div>
              <div className="mt-1 text-xs text-zinc-400">{diag.wildcard.detail}</div>
            </Card>

            <Card padding="sm">
              <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-zinc-400">
                <span>Control Plane ({diag.control_plane_host})</span>
                {diag.control_plane.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <ShieldAlert className="h-4 w-4 text-rose-400" />
                )}
              </div>
              <div className="mt-2 text-sm font-semibold text-zinc-100">
                {diag.control_plane.ok ? "Isolated on :8080" : "Routing Warning"}
              </div>
              <div className="mt-1 font-mono text-xs text-zinc-400 tabular-nums">
                {diag.control_plane.detail || `HTTP ${diag.control_plane.status_code ?? 200}`}
              </div>
            </Card>

            <Card padding="sm">
              <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-zinc-400">
                <span>Edge HTML Integrity</span>
                {!diag.edge_html.modified ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-amber-400" />
                )}
              </div>
              <div className="mt-2 text-sm font-semibold text-zinc-100">
                {diag.edge_html.modified ? "Edge Modification Detected" : "Byte-for-Byte Clean"}
              </div>
              <div className="mt-1 text-xs text-zinc-400">
                {diag.edge_html.warnings?.join("; ") || diag.edge_html.detail}
              </div>
            </Card>
          </div>
        )}

        <Card padding="none" className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-sidebar font-mono text-[11px] uppercase tracking-wider text-zinc-400">
              <tr>
                <th className="px-4 py-3">Slug</th>
                <th className="px-4 py-3">Container</th>
                <th className="px-4 py-3">Network</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Last Request</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {routes.map((r) => (
                <tr key={r.slug} className="transition-colors hover:bg-elevated">
                  <td className="px-4 py-3 font-mono text-xs text-blue-300">
                    {r.slug}.{diag?.apps_domain ?? "…"}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-zinc-200 tabular-nums">
                    {r.upstream_host}:{r.port}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-zinc-400">
                    {r.network || "—"}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-[11px] ${
                        r.suspended
                          ? "border-rose-500/35 bg-rose-500/10 text-rose-300"
                          : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      }`}
                    >
                      {r.suspended ? "Suspended" : r.last_health_status}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-zinc-400 tabular-nums">
                    {r.last_request_at || "Never"}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center justify-end gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        leftIcon={
                          r.suspended ? (
                            <PlayCircle className="h-3.5 w-3.5" />
                          ) : (
                            <PauseCircle className="h-3.5 w-3.5" />
                          )
                        }
                        onClick={() => void toggleSuspend(r.slug, !r.suspended)}
                      >
                        {r.suspended ? "Resume" : "Suspend"}
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                        onClick={() => setRoutePendingDelete(r.slug)}
                      >
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
              {routes.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-zinc-500">
                    {loading
                      ? "Loading routes…"
                      : error
                        ? "The routes could not be loaded, so this list may be incomplete."
                        : "No active app routes registered."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Card>
      </div>

      <ConfirmDialog
        isOpen={Boolean(routePendingDelete)}
        title={`Delete route "${routePendingDelete || ""}"?`}
        description="This immediately removes the subdomain ingress rule and tears down the mapped runtime route."
        confirmLabel={deletingRoute ? "Deleting Route..." : "Delete Route"}
        cancelLabel="Cancel"
        tone="danger"
        busy={deletingRoute}
        onConfirm={() => void confirmDeleteRoute()}
        onClose={() => setRoutePendingDelete(null)}
      />
    </PageShell>
  );
}
