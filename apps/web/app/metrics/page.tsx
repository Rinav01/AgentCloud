"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Activity, ArrowLeft, ShieldAlert, ArrowRight, ShieldCheck } from "lucide-react";
import Navbar from "@/components/layout/Navbar";
import ServerObservabilityDashboard from "@/components/observability/ServerObservabilityDashboard";
import { authApi } from "@/lib/api/authApi";

export default function MetricsPage() {
  const router = useRouter();
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);

  useEffect(() => {
    authApi.getMe().then((user) => {
      setIsAdmin(user?.role?.toLowerCase() === "admin");
    }).catch(() => {
      setIsAdmin(false);
    });
  }, []);

  if (isAdmin === null) {
    return (
      <main id="main-content" className="min-h-screen bg-[#09090b] text-zinc-100">
        <Navbar />
        <div className="mx-auto max-w-[1440px] px-4 py-16 sm:px-6">
          <div className="mx-auto max-w-md rounded-xl border border-zinc-800 bg-[#121215] p-8 text-center text-xs text-zinc-400">
            Verifying administrator credentials...
          </div>
        </div>
      </main>
    );
  }

  if (isAdmin === false) {
    return (
      <main id="main-content" className="min-h-screen bg-[#09090b] text-zinc-100">
        <Navbar />
        <div className="mx-auto max-w-[1440px] px-4 py-16 sm:px-6">
          <div className="mx-auto max-w-lg rounded-xl border border-zinc-800 bg-[#121215] p-8 text-center shadow-xl">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-400">
              <ShieldAlert className="h-6 w-6" />
            </span>
            <h2 className="mt-4 text-lg font-semibold text-zinc-100">
              Admin Access Required
            </h2>
            <p className="mt-2 text-xs text-zinc-400 leading-relaxed">
              Global AgentCloud host server metrics and cross-service infrastructure telemetry are restricted to platform administrators. Individual project metrics can be viewed directly on each deployed project card.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/projects"
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-zinc-100 px-4 text-xs font-semibold text-zinc-950 hover:bg-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Return to Projects</span>
              </Link>
              <Link
                href="/admin"
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-4 text-xs font-medium text-zinc-300 hover:text-white"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Admin Login</span>
              </Link>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main id="main-content" className="min-h-screen bg-[#09090b] text-zinc-100">
      <Navbar />

      <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 pb-5 mb-6">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-mono text-indigo-400 mb-2">
              <ShieldCheck className="h-3 w-3" />
              <span>Restricted Platform Telemetry (Admin Only)</span>
            </div>
            <h1 className="text-xl font-semibold tracking-tight text-zinc-100 flex items-center gap-2">
              <Activity className="h-5 w-5 text-blue-400" />
              AgentCloud Host Infrastructure Telemetry
            </h1>
            <p className="mt-1 text-xs text-zinc-400">
              Host hardware allocation, multi-component container monitoring, and isolated process inspection.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/admin"
              className="inline-flex h-8 items-center rounded-md border border-zinc-800 bg-[#121215] px-3 text-xs text-zinc-300 hover:border-zinc-700 hover:text-white"
            >
              Platform Admin
            </Link>
            <Link
              href="/projects"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-800 bg-[#121215] px-3 text-xs text-zinc-300 hover:border-zinc-700 hover:text-white"
            >
              <ArrowLeft className="h-3 w-3" />
              <span>Projects</span>
            </Link>
          </div>
        </div>

        {/* Dashboard Content */}
        <ServerObservabilityDashboard />
      </div>
    </main>
  );
}

