"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, AlertTriangle, RefreshCw } from "lucide-react";
import PageShell from "@/components/layout/PageShell";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import { API_BASE_URL } from "@/lib/api/client";

interface ReadyPayload {
  status: string;
  checks?: Record<string, string>;
}

export default function PlatformStatusPage() {
  const [health, setHealth] = useState<string>("checking");
  const [ready, setReady] = useState<ReadyPayload | null>(null);
  const [checkedAt, setCheckedAt] = useState<string>("");
  const [loading, setLoading] = useState(true);

  const loadStatus = async (withSpinner = true) => {
    if (withSpinner) setLoading(true);
    try {
      const [hRes, rRes] = await Promise.all([
        fetch(`${API_BASE_URL}/healthz`),
        fetch(`${API_BASE_URL}/readyz`),
      ]);
      const hJson = await hRes.json().catch(() => ({}));
      const rJson = await rRes.json().catch(() => ({ status: "degraded" }));
      setHealth(hRes.ok && hJson.status === "ok" ? "operational" : "degraded");
      setReady(rJson);
    } catch {
      setHealth("unreachable");
      setReady(null);
    } finally {
      setCheckedAt(new Date().toLocaleTimeString());
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [hRes, rRes] = await Promise.all([
          fetch(`${API_BASE_URL}/healthz`),
          fetch(`${API_BASE_URL}/readyz`),
        ]);
        const hJson = await hRes.json().catch(() => ({}));
        const rJson = await rRes.json().catch(() => ({ status: "degraded" }));
        if (!active) return;
        setHealth(hRes.ok && hJson.status === "ok" ? "operational" : "degraded");
        setReady(rJson);
      } catch {
        if (!active) return;
        setHealth("unreachable");
        setReady(null);
      } finally {
        if (active) {
          setCheckedAt(new Date().toLocaleTimeString());
          setLoading(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const allOk = health === "operational" && ready?.status === "ready";

  return (
    <PageShell
      maxWidth="narrow"
      header={{
        eyebrow: "Platform Health",
        title: "AgentCloud System Status",
        subtitle:
          "Live health checks for the control plane API, database, message broker, and Docker sandbox daemon.",
        actions: (
          <Button
            variant="secondary"
            size="sm"
            loading={loading}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={() => void loadStatus()}
          >
            Refresh
          </Button>
        ),
      }}
    >
      <div className="space-y-6">
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 ${
            allOk
              ? "border-emerald-500/30 bg-emerald-500/[0.06] text-emerald-300"
              : "border-amber-500/35 bg-amber-500/10 text-amber-300"
          }`}
        >
          <div className="flex items-center gap-2.5 text-sm font-medium">
            {allOk ? (
              <CheckCircle2 className="h-5 w-5 shrink-0" />
            ) : (
              <AlertTriangle className="h-5 w-5 shrink-0" />
            )}
            <span>
              {loading
                ? "Checking subsystem health..."
                : allOk
                  ? "All Systems Operational"
                  : "Partial Degradation Detected"}
            </span>
          </div>
          {checkedAt && (
            <span className="font-mono text-[11px] opacity-80 tabular-nums">
              Checked {checkedAt}
            </span>
          )}
        </div>

        <Card padding="none" className="divide-y divide-line-subtle">
          {[
            { name: "Control Plane API (/healthz)", state: health },
            { name: "PostgreSQL Database", state: ready?.checks?.database || "unknown" },
            { name: "Redis Broker & Queue", state: ready?.checks?.redis || "unknown" },
            {
              name: "Docker Sandbox Runtime",
              state: ready?.checks?.docker_tester || "unknown",
            },
          ].map((svc) => {
            const ok = svc.state === "ok" || svc.state === "operational";
            return (
              <div
                key={svc.name}
                className="flex items-center justify-between px-4 py-3 text-xs"
              >
                <span className="font-medium text-zinc-200">{svc.name}</span>
                <span
                  className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] ${
                    ok
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      : "border-zinc-700 bg-zinc-900 text-zinc-400"
                  }`}
                >
                  {svc.state}
                </span>
              </div>
            );
          })}
        </Card>

        <div className="flex items-center gap-4 text-xs text-zinc-500">
          <Link href="/docs" className="text-indigo-300 hover:underline">
            Developer Docs
          </Link>
          <Link href="/legal" className="hover:text-zinc-300">
            Privacy &amp; Terms
          </Link>
        </div>
      </div>
    </PageShell>
  );
}
