"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Activity, CheckCircle2, AlertTriangle, RefreshCw } from "lucide-react";
import Navbar from "@/components/layout/Navbar";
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
    <main className="min-h-screen bg-[#09090b] text-zinc-100">
      <Navbar />

      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 pb-5">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-semibold text-zinc-100">
              <Activity className="h-5 w-5 text-blue-400" />
              <span>AgentCloud System Status</span>
            </h1>
            <p className="mt-1 text-xs text-zinc-400">
              Live health checks for the control plane API, database, message broker, and Docker sandbox daemon.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadStatus()}
            disabled={loading}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-800 bg-[#121215] px-3 text-xs text-zinc-300 hover:bg-zinc-900"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>

        <div
          className={`rounded-lg border p-4 flex items-center justify-between ${
            allOk
              ? "border-emerald-500/30 bg-emerald-500/[0.06] text-emerald-300"
              : "border-indigo-500/30 bg-indigo-500/[0.06] text-indigo-300"
          }`}
        >
          <div className="flex items-center gap-2.5 text-sm font-medium">
            {allOk ? <CheckCircle2 className="h-5 w-5" /> : <AlertTriangle className="h-5 w-5" />}
            <span>
              {loading
                ? "Checking subsystem health..."
                : allOk
                ? "All Systems Operational"
                : "Partial Degradation Detected"}
            </span>
          </div>
          {checkedAt && <span className="font-mono text-[11px] opacity-80">Checked {checkedAt}</span>}
        </div>

        <div className="divide-y divide-zinc-800 rounded-lg border border-zinc-800 bg-[#121215]">
          {[
            { name: "Control Plane API (/healthz)", state: health },
            { name: "PostgreSQL Database", state: ready?.checks?.database || "unknown" },
            { name: "Redis Broker & Queue", state: ready?.checks?.redis || "unknown" },
            { name: "Docker Sandbox Runtime", state: ready?.checks?.docker_tester || "unknown" },
          ].map((svc) => {
            const ok = svc.state === "ok" || svc.state === "operational";
            return (
              <div key={svc.name} className="flex items-center justify-between px-4 py-3 text-xs">
                <span className="font-medium text-zinc-200">{svc.name}</span>
                <span
                  className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] ${
                    ok
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                      : "border-zinc-700 bg-zinc-900 text-zinc-400"
                  }`}
                >
                  {svc.state}
                </span>
              </div>
            );
          })}
        </div>

        <div className="text-xs text-zinc-500 flex items-center gap-4">
          <Link href="/docs" className="text-blue-400 hover:underline">Developer Docs</Link>
          <Link href="/legal" className="hover:text-zinc-300">Privacy & Terms</Link>
        </div>
      </div>
    </main>
  );
}
