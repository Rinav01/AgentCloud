"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowLeft,
  Search,
  ShieldAlert,
} from "lucide-react";
import Navbar from "@/components/layout/Navbar";
import StatusBadge from "@/components/ui/StatusBadge";
import ServerObservabilityDashboard from "@/components/observability/ServerObservabilityDashboard";
import SecurityAuditPanel from "@/components/admin/SecurityAuditPanel";
import { authApi } from "@/lib/api/authApi";
import { apiRequest } from "@/lib/api/client";

type UserRecord = {
  id: string;
  name: string;
  email: string;
  role: "Admin" | "Developer";
  projects: number;
  is_active: boolean;
  status: "Active" | "Inactive";
};

type SandboxRecord = {
  id: string;
  project: string;
  cpu: string;
  memory: string;
  uptime: string;
  state: string;
};

type LlmUsageRow = {
  model: string;
  calls: number;
  promptTokens: string;
  completionTokens: string;
  cost: string;
};

export default function AdminDashboardPage() {
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [activeTab, setActiveTab] = useState<"Observability" | "Sandboxes" | "Users" | "LLM" | "SecurityAudit">("Observability");
  const [search, setSearch] = useState("");
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [sandboxes, setSandboxes] = useState<SandboxRecord[]>([]);
  const [llmUsage, setLlmUsage] = useState<LlmUsageRow[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    authApi
      .getMe()
      .then((user) => {
        setIsAdmin(user?.role?.toLowerCase() === "admin");
      })
      .catch(() => {
        setIsAdmin(false);
      });
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    (async () => {
      setLoadingData(true);
      setActionError(null);
      const [usersRes, sandboxesRes, llmRes] = await Promise.all([
        apiRequest<{ users: UserRecord[] }>("/api/admin/users").catch(() => ({ users: [] })),
        apiRequest<{ sandboxes: SandboxRecord[] }>("/api/admin/sandboxes").catch(() => ({ sandboxes: [] })),
        apiRequest<{ usage: LlmUsageRow[] }>("/api/admin/llm-usage").catch(() => ({ usage: [] })),
      ]);
      if (!active) return;
      setUsers(usersRes.users || []);
      setSandboxes(sandboxesRes.sandboxes || []);
      setLlmUsage(llmRes.usage || []);
      setLoadingData(false);
    })();
    return () => {
      active = false;
    };
  }, [isAdmin]);

  const filteredUsers = users.filter((u) =>
    `${u.name} ${u.email}`.toLowerCase().includes(search.toLowerCase())
  );

  async function toggleUserStatus(user: UserRecord) {
    setActionError(null);
    const nextActive = !user.is_active;
    try {
      const updated = await apiRequest<{ id: string; is_active: boolean; status: "Active" | "Inactive" }>(
        `/api/admin/users/${encodeURIComponent(user.id)}/status`,
        {
          method: "PATCH",
          body: JSON.stringify({ is_active: nextActive }),
        }
      );
      setUsers((prev) =>
        prev.map((u) =>
          u.id === user.id
            ? { ...u, is_active: updated.is_active, status: updated.status }
            : u
        )
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to update user status");
    }
  }

  if (isAdmin === null) {
    return (
      <main className="min-h-screen bg-[#09090b] text-zinc-100">
        <Navbar />
        <div className="mx-auto max-w-[1440px] px-4 py-16 sm:px-6">
          <div className="mx-auto max-w-md rounded-xl border border-zinc-800 bg-[#121215] p-8 text-center text-xs text-zinc-400">
            Verifying administrator privileges...
          </div>
        </div>
      </main>
    );
  }

  if (isAdmin === false) {
    return (
      <main className="min-h-screen bg-[#09090b] text-zinc-100">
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
              Platform administration, host telemetry, and user directory management require an administrator account (`is_superuser`).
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
                href="/login"
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-4 text-xs font-medium text-zinc-300 hover:text-white"
              >
                <span>Switch Account</span>
              </Link>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#09090b] text-zinc-100">
      <Navbar />

      <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 pb-5">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-zinc-100 flex items-center gap-2">
              <Activity className="h-5 w-5 text-blue-400" />
              Platform Administration & Telemetry
            </h1>
            <p className="mt-1 text-xs text-zinc-400">
              Real-time infrastructure health, multi-component Docker metrics, ephemeral sandboxes, and RBAC user directory.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/metrics"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-blue-500/40 bg-blue-500/10 px-3 text-xs font-medium text-blue-300 hover:bg-blue-500/20"
            >
              <Activity className="h-3.5 w-3.5" />
              <span>Full Telemetry</span>
            </Link>
            <Link
              href="/projects"
              className="inline-flex h-8 items-center rounded-md border border-zinc-800 bg-[#121215] px-3 text-xs text-zinc-300 hover:border-zinc-700 hover:text-white"
            >
              ← Back to Projects
            </Link>
          </div>
        </div>

        {/* Sub-Tabs */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-3">
          <div className="flex items-center gap-1 rounded-md border border-zinc-800 bg-[#121215] p-0.5">
            {(["Observability", "Sandboxes", "Users", "LLM", "SecurityAudit"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`rounded px-3 py-1 text-xs font-medium transition-colors ${
                  activeTab === tab
                    ? "bg-zinc-800 text-zinc-100 shadow-sm"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {tab === "Observability"
                  ? "Live Infrastructure & Observability"
                  : tab === "Sandboxes"
                  ? `Active Containers (${sandboxes.length})`
                  : tab === "Users"
                  ? `Registered Users (${users.length})`
                  : tab === "LLM"
                  ? "LLM Token Telemetry"
                  : "Security Audit Log"}
              </button>
            ))}
          </div>

          {activeTab === "Users" && (
            <div className="relative w-64">
              <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter users..."
                className="h-7 w-full rounded-md border border-zinc-800 bg-[#121215] pl-8 pr-2.5 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none"
              />
            </div>
          )}
        </div>

        {actionError && (
          <div className="mt-3 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
            {actionError}
          </div>
        )}

        {/* Tab Body */}
        <div className="mt-4">
          {activeTab === "Observability" && (
            <div className="pt-1">
              <ServerObservabilityDashboard />
            </div>
          )}

          {activeTab === "Sandboxes" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-300">
                  Active Sandbox & Container Instances
                </span>
                <Link
                  href="/metrics"
                  className="text-xs text-blue-400 hover:underline font-mono"
                >
                  View live resource curves →
                </Link>
              </div>
              <div className="overflow-x-auto rounded-lg border border-zinc-800 bg-[#121215]">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-zinc-800 bg-[#0c0c0e] text-[11px] uppercase text-zinc-400 font-mono">
                      <th className="px-4 py-2.5">Container / Deployment ID</th>
                      <th className="px-4 py-2.5">Target Project</th>
                      <th className="px-4 py-2.5">CPU Usage</th>
                      <th className="px-4 py-2.5">Memory Usage</th>
                      <th className="px-4 py-2.5">PIDs</th>
                      <th className="px-4 py-2.5">State</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/80 font-mono">
                    {sandboxes.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-6 text-center text-zinc-500">
                          {loadingData ? "Loading active containers..." : "No active containers reported."}
                        </td>
                      </tr>
                    ) : (
                      sandboxes.map((sbx) => (
                        <tr key={sbx.id} className="hover:bg-[#18181b] transition-colors">
                          <td className="px-4 py-3 text-blue-400 font-semibold">{sbx.id}</td>
                          <td className="px-4 py-3 text-zinc-300">{sbx.project}</td>
                          <td className="px-4 py-3 text-zinc-400">{sbx.cpu}</td>
                          <td className="px-4 py-3 text-zinc-400">{sbx.memory}</td>
                          <td className="px-4 py-3 text-zinc-400">{sbx.uptime}</td>
                          <td className="px-4 py-3">
                            <StatusBadge state={sbx.state} size="sm" />
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === "Users" && (
            <div className="overflow-x-auto rounded-lg border border-zinc-800 bg-[#121215]">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-zinc-800 bg-[#0c0c0e] text-[11px] uppercase text-zinc-400 font-mono">
                    <th className="px-4 py-2.5">User</th>
                    <th className="px-4 py-2.5">Role</th>
                    <th className="px-4 py-2.5">Projects</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/80">
                  {filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-zinc-500">
                        {loadingData ? "Loading users..." : "No matching users found."}
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map((user) => (
                      <tr key={user.id} className="hover:bg-[#18181b] transition-colors">
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-zinc-100">{user.name}</div>
                          <div className="font-mono text-[11px] text-zinc-500">{user.email}</div>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-zinc-300">{user.role}</td>
                        <td className="px-4 py-2.5 font-mono text-zinc-300">{user.projects}</td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                              user.is_active
                                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                                : "border-zinc-700 bg-zinc-800 text-zinc-400"
                            }`}
                          >
                            {user.status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => toggleUserStatus(user)}
                            className="rounded border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-300 hover:border-zinc-700 hover:text-white"
                          >
                            {user.is_active ? "Deactivate" : "Activate"}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === "LLM" && (
            <div className="overflow-x-auto rounded-lg border border-zinc-800 bg-[#121215]">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-zinc-800 bg-[#0c0c0e] text-[11px] uppercase text-zinc-400 font-mono">
                    <th className="px-4 py-2.5">Model Provider</th>
                    <th className="px-4 py-2.5">Remediation Calls</th>
                    <th className="px-4 py-2.5">Prompt Tokens</th>
                    <th className="px-4 py-2.5">Completion Tokens</th>
                    <th className="px-4 py-2.5">Est. Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/80 font-mono">
                  {llmUsage.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-zinc-500">
                        {loadingData ? "Loading LLM telemetry..." : "No LLM remediation calls recorded yet."}
                      </td>
                    </tr>
                  ) : (
                    llmUsage.map((row) => (
                      <tr key={row.model} className="hover:bg-[#18181b] transition-colors">
                        <td className="px-4 py-3 text-zinc-100 font-semibold">{row.model}</td>
                        <td className="px-4 py-3 text-zinc-300">{row.calls}</td>
                        <td className="px-4 py-3 text-zinc-400">{row.promptTokens}</td>
                        <td className="px-4 py-3 text-zinc-400">{row.completionTokens}</td>
                        <td className="px-4 py-3 text-emerald-400 font-semibold">{row.cost}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === "SecurityAudit" && <SecurityAuditPanel />}
        </div>
      </div>
    </main>
  );
}
