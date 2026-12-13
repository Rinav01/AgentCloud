"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Eye,
  GitBranch,
  Search,
  ShieldAlert,
  Unlink,
  Users,
  AlertTriangle,
} from "lucide-react";
import Navbar from "@/components/layout/Navbar";
import BrandedLoader from "@/components/ui/BrandedLoader";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/ToastProvider";
import Skeleton from "@/components/ui/Skeleton";
import StatusBadge from "@/components/ui/StatusBadge";
import ServerObservabilityDashboard from "@/components/observability/ServerObservabilityDashboard";
import SecurityAuditPanel from "@/components/admin/SecurityAuditPanel";
import { authApi } from "@/lib/api/authApi";
import { apiRequest } from "@/lib/api/client";
import {
  adminApi,
  type AdminOverviewResponse,
  type ImpersonateUserProjectsResponse,
} from "@/lib/api/adminApi";
import { setActiveImpersonation, clearActiveImpersonation } from "@/lib/impersonate";
import { toFriendlyError } from "@/lib/errors/friendlyError";
import { TabPanel, useFlipShared } from "@/lib/motion-engine";

type UserRecord = {
  id: string;
  name: string;
  email: string;
  role: "Admin" | "Developer";
  projects: number;
  is_active: boolean;
  status: "Active" | "Inactive";
  github_linked?: boolean;
  github_login?: string | null;
  deployments_running?: number;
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
  const { toast } = useToast();
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [activeTab, setActiveTab] = useState<"Overview" | "Observability" | "Sandboxes" | "Users" | "LLM" | "SecurityAudit">("Overview");
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<"All" | "Admin" | "Developer">("All");
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [sandboxes, setSandboxes] = useState<SandboxRecord[]>([]);
  const [llmUsage, setLlmUsage] = useState<LlmUsageRow[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [userPendingStatusToggle, setUserPendingStatusToggle] = useState<UserRecord | null>(null);
  const [supportViewData, setSupportViewData] = useState<ImpersonateUserProjectsResponse | null>(null);
  const [loadingSupportView, setLoadingSupportView] = useState(false);
  const adminTabFlip = useFlipShared(activeTab);
  const [unlinkingUserId, setUnlinkingUserId] = useState<string | null>(null);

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
      const [overviewRes, usersRes, sandboxesRes, llmRes] = await Promise.all([
        adminApi.getOverview().catch(() => null),
        apiRequest<{ users: UserRecord[] }>("/api/admin/users").catch(() => ({ users: [] })),
        apiRequest<{ sandboxes: SandboxRecord[] }>("/api/admin/sandboxes").catch(() => ({ sandboxes: [] })),
        apiRequest<{ usage: LlmUsageRow[] }>("/api/admin/llm-usage").catch(() => ({ usage: [] })),
      ]);
      if (!active) return;
      setOverview(overviewRes);
      setUsers(usersRes.users || []);
      setSandboxes(sandboxesRes.sandboxes || []);
      setLlmUsage(llmRes.usage || []);
      setLoadingData(false);
    })();
    return () => {
      active = false;
    };
  }, [isAdmin]);

  const filteredUsers = users.filter((u) => {
    const matchesSearch = `${u.name} ${u.email}`.toLowerCase().includes(search.toLowerCase());
    const matchesRole = roleFilter === "All" || u.role === roleFilter;
    return matchesSearch && matchesRole;
  });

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
      toast({
        tone: "success",
        title: `${user.name} is now ${updated.status}`,
      });
    } catch (err) {
      const friendly = toFriendlyError(err);
      setActionError(friendly.message);
      toast({ tone: "error", title: friendly.title, description: friendly.message });
    }
  }

  async function handleUnlinkUserGithub(user: UserRecord) {
    setUnlinkingUserId(user.id);
    setActionError(null);
    try {
      await adminApi.unlinkUserGithub(user.id);
      setUsers((prev) =>
        prev.map((u) =>
          u.id === user.id ? { ...u, github_linked: false, github_login: null } : u
        )
      );
      toast({
        tone: "success",
        title: `Unlinked GitHub for ${user.name}`,
        description: "The user can connect or transfer GitHub again immediately.",
      });
    } catch (err) {
      const friendly = toFriendlyError(err);
      setActionError(friendly.message);
      toast({ tone: "error", title: friendly.title, description: friendly.message });
    } finally {
      setUnlinkingUserId(null);
    }
  }

  async function handleStartSupportView(user: UserRecord) {
    setLoadingSupportView(true);
    setActionError(null);
    try {
      const session = await adminApi.startImpersonation(user.id, "Admin support triage");
      setActiveImpersonation({
        targetUserId: session.target_user.id,
        targetUsername: session.target_user.username,
        targetEmail: session.target_user.email,
        expiresAt: session.expires_at,
      });
      const projRes = await adminApi.getUserProjects(user.id);
      setSupportViewData(projRes);
      toast({
        tone: "info",
        title: `Read-only support view started for ${user.name}`,
        description: "Logged to Security Audit trail and user notified. Mutations are disabled.",
      });
    } catch (err) {
      const friendly = toFriendlyError(err);
      setActionError(friendly.message);
      toast({ tone: "error", title: friendly.title, description: friendly.message });
    } finally {
      setLoadingSupportView(false);
    }
  }

  async function handleExitSupportView() {
    if (!supportViewData) return;
    try {
      await adminApi.stopImpersonation(supportViewData.user.id);
    } catch {
      // ignore
    } finally {
      clearActiveImpersonation();
      setSupportViewData(null);
    }
  }

  if (isAdmin === null) {
    return (
      <BrandedLoader
        message="Verifying administrator access"
        hint="Checking your role claims"
      />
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
    <main id="main-content" className="min-h-screen bg-[#09090b] text-zinc-100">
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
          <div className="flex flex-wrap items-center gap-1 rounded-md border border-zinc-800 bg-[#121215] p-0.5">
            {(["Overview", "Observability", "Sandboxes", "Users", "LLM", "SecurityAudit"] as const).map((tab) => (
              <button
                key={tab}
                ref={adminTabFlip.registerItem(tab)}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`relative rounded px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  activeTab === tab
                    ? "text-zinc-100"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {activeTab === tab && (
                  <span
                    ref={adminTabFlip.indicatorRef}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded bg-zinc-800 shadow-sm"
                  />
                )}
                <span className="relative z-10">
                  {tab === "Overview"
                    ? "Overview"
                    : tab === "Observability"
                    ? "Live Infrastructure & Observability"
                    : tab === "Sandboxes"
                    ? `Active Containers (${sandboxes.length})`
                    : tab === "Users"
                    ? `Registered Users (${users.length})`
                    : tab === "LLM"
                    ? "LLM Token Telemetry"
                    : "Security Audit Log"}
                </span>
              </button>
            ))}
          </div>

          {activeTab === "Users" && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by role"
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value as "All" | "Admin" | "Developer")}
                className="h-7 rounded-md border border-zinc-800 bg-[#121215] px-2 text-xs text-zinc-200 focus:outline-none"
              >
                <option value="All">All roles</option>
                <option value="Admin">Admin</option>
                <option value="Developer">Developer</option>
              </select>
              <div className="relative w-56">
                <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-500" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter users..."
                  className="h-7 w-full rounded-md border border-zinc-800 bg-[#121215] pl-8 pr-2.5 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>

        {actionError && (
          <div className="mt-3 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {actionError}
          </div>
        )}

        {/* Tab Body */}
        <TabPanel panelKey={activeTab} className="mt-4">
          {activeTab === "Overview" && (
            <div className="space-y-5">
              {/* Top KPI Cards */}
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                {[
                  {
                    label: "Registered Users",
                    value: overview?.counts.users ?? users.length,
                    sub: `${overview?.counts.active_users ?? users.filter((u) => u.is_active).length} active`,
                    icon: Users,
                    tone: "text-indigo-400",
                  },
                  {
                    label: "Running Apps",
                    value: overview?.counts.running_apps ?? 0,
                    sub: `${overview?.counts.projects ?? 0} total projects`,
                    icon: Activity,
                    tone: "text-emerald-400",
                  },
                  {
                    label: "Active Containers",
                    value: overview?.counts.active_containers ?? sandboxes.length,
                    sub: "Live docker-tester view",
                    icon: GitBranch,
                    tone: "text-blue-400",
                  },
                  {
                    label: "Failed (Last 24h)",
                    value: overview?.counts.failed_last_24h ?? 0,
                    sub: (overview?.counts.failed_last_24h ?? 0) > 0 ? "Needs triage below" : "Clean window",
                    icon: AlertTriangle,
                    tone: (overview?.counts.failed_last_24h ?? 0) > 0 ? "text-rose-400" : "text-emerald-400",
                  },
                ].map((card) => {
                  const Icon = card.icon;
                  return (
                    <div
                      key={card.label}
                      className="rounded-xl border border-[#24262f] bg-[#111216] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
                    >
                      <div className="flex items-center justify-between text-xs text-zinc-400">
                        <span>{card.label}</span>
                        <Icon className={`h-4 w-4 ${card.tone}`} />
                      </div>
                      <div className="mt-2 font-heading text-2xl font-bold text-zinc-100 tabular-nums">
                        {loadingData && !overview ? "…" : card.value}
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-zinc-500 tabular-nums">
                        {card.sub}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Service Health Row */}
              <div className="rounded-xl border border-[#24262f] bg-[#111216] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300 font-mono">
                    Core Platform Services
                  </h2>
                  <Link href="/admin/routes" className="font-mono text-xs text-blue-400 hover:underline">
                    Manage Subdomain Routes &rarr;
                  </Link>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {(overview?.services || []).map((svc) => (
                    <div
                      key={svc.name}
                      className="rounded-lg border border-zinc-800/80 bg-[#0d0e12] p-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-zinc-100">{svc.name}</span>
                        <span
                          className={`rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase ${
                            svc.status === "healthy"
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                              : svc.status === "degraded"
                              ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                              : "border-rose-500/30 bg-rose-500/10 text-rose-300"
                          }`}
                        >
                          {svc.status}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[11px] text-zinc-400 truncate" title={svc.detail}>
                        {svc.detail}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Needs Attention Triage */}
              <div className="rounded-xl border border-[#24262f] bg-[#111216] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300 font-mono">
                  Needs Attention ({overview?.needs_attention.length ?? 0})
                </h2>
                {!overview || overview.needs_attention.length === 0 ? (
                  <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3.5 py-3 text-xs text-emerald-300">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    <span>All systems nominal. No failed deployments or orphaned routes require action right now.</span>
                  </div>
                ) : (
                  <div className="mt-3 divide-y divide-zinc-800/70 rounded-lg border border-zinc-800 bg-[#0d0e12]">
                    {overview.needs_attention.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span
                              className={`h-2 w-2 rounded-full shrink-0 ${
                                item.severity === "error" ? "bg-rose-400" : "bg-amber-400"
                              }`}
                            />
                            <span className="font-semibold text-zinc-100 truncate">{item.title}</span>
                          </div>
                          <p className="mt-0.5 pl-4 text-[11px] text-zinc-400 truncate">{item.detail}</p>
                        </div>
                        <Link
                          href={item.href}
                          className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 font-mono text-[11px] text-zinc-200 hover:bg-zinc-800 hover:text-white"
                        >
                          <span>{item.action_label}</span>
                          <ArrowUpRight className="h-3 w-3" />
                        </Link>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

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
              <div className="overflow-x-auto rounded-xl border border-[#24262f] bg-[#111216]">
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
                  <tbody className="divide-y divide-zinc-800/80 font-mono tabular-nums">
                    {sandboxes.length === 0 ? (
                    loadingData ? (
                    Array.from({ length: 4 }).map((_, i) => (
                      <tr key={`sk-${i}`}>
                        <td colSpan={6} className="px-4 py-3">
                          <Skeleton className="h-4 w-full" />
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-zinc-500">No active containers reported.</td>
                    </tr>
                  )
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
            <div className="space-y-4">
              {supportViewData && (
                <div className="rounded-xl border border-amber-500/35 bg-amber-950/20 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-mono text-[11px] uppercase tracking-wider text-amber-300">
                        Read-Only Support View
                      </p>
                      <h3 className="text-sm font-semibold text-zinc-100">
                        Projects owned by {supportViewData.user.username} ({supportViewData.user.email})
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={handleExitSupportView}
                      className="rounded-md border border-amber-400/40 bg-amber-500/20 px-3 py-1 font-mono text-xs text-amber-100 hover:bg-amber-500/30 cursor-pointer"
                    >
                      Exit Support View
                    </button>
                  </div>
                  {supportViewData.projects.length === 0 ? (
                    <p className="text-xs text-zinc-400">This user has no projects yet.</p>
                  ) : (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {supportViewData.projects.map((p) => (
                        <div
                          key={p.id}
                          className="rounded-lg border border-zinc-800 bg-[#0d0e12] p-3 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-zinc-100 truncate">{p.name}</span>
                            <StatusBadge state={p.deployment_state || p.status} size="sm" />
                          </div>
                          {p.repo_full_name && (
                            <p className="font-mono text-[11px] text-zinc-400 truncate">{p.repo_full_name}</p>
                          )}
                          {p.url && (
                            <a
                              href={p.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-mono text-[11px] text-blue-300 hover:underline"
                            >
                              <span>Open URL</span>
                              <ArrowUpRight className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="overflow-x-auto rounded-xl border border-[#24262f] bg-[#111216]">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-zinc-800 bg-[#0c0c0e] text-[11px] uppercase text-zinc-400 font-mono">
                      <th className="px-4 py-2.5">User</th>
                      <th className="px-4 py-2.5">Role</th>
                      <th className="px-4 py-2.5">GitHub</th>
                      <th className="px-4 py-2.5">Projects</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/80">
                    {filteredUsers.length === 0 ? (
                      loadingData ? (
                      Array.from({ length: 4 }).map((_, i) => (
                        <tr key={`sk-${i}`}>
                          <td colSpan={6} className="px-4 py-3">
                            <Skeleton className="h-4 w-full" />
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={6} className="px-4 py-6 text-center text-zinc-500">No matching users found.</td>
                      </tr>
                    )
                    ) : (
                      filteredUsers.map((user) => (
                        <tr key={user.id} className="hover:bg-[#18181b] transition-colors">
                          <td className="px-4 py-2.5">
                            <div className="font-semibold text-zinc-100">{user.name}</div>
                            <div className="font-mono text-[11px] text-zinc-500">{user.email}</div>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-zinc-300">{user.role}</td>
                          <td className="px-4 py-2.5 font-mono text-[11px]">
                            {user.github_linked ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-indigo-300">
                                <GitBranch className="h-3 w-3" />
                                <span>{user.github_login || "Linked"}</span>
                              </span>
                            ) : (
                              <span className="text-zinc-500">Not linked</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-zinc-300 tabular-nums">
                            {user.projects}
                            {user.deployments_running ? (
                              <span className="ml-1.5 text-[10px] text-emerald-400">
                                ({user.deployments_running} live)
                              </span>
                            ) : null}
                          </td>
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
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                type="button"
                                disabled={loadingSupportView}
                                onClick={() => handleStartSupportView(user)}
                                title="Open read-only support view (audited)"
                                className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200 hover:border-amber-500/40 hover:text-amber-200 disabled:opacity-50 cursor-pointer"
                              >
                                <Eye className="h-3 w-3" />
                                <span>View as user</span>
                              </button>
                              {user.github_linked && (
                                <button
                                  type="button"
                                  disabled={unlinkingUserId === user.id}
                                  onClick={() => handleUnlinkUserGithub(user)}
                                  className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-300 hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-50 cursor-pointer"
                                >
                                  <Unlink className="h-3 w-3" />
                                  <span>{unlinkingUserId === user.id ? "..." : "Unlink GitHub"}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  user.is_active
                                    ? setUserPendingStatusToggle(user)
                                    : toggleUserStatus(user)
                                }
                                className="rounded border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-zinc-700 hover:text-white cursor-pointer"
                              >
                                {user.is_active ? "Deactivate" : "Activate"}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === "LLM" && (
            <div className="overflow-x-auto rounded-xl border border-[#24262f] bg-[#111216]">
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
                <tbody className="divide-y divide-zinc-800/80 font-mono tabular-nums">
                  {llmUsage.length === 0 ? (
                    loadingData ? (
                    Array.from({ length: 4 }).map((_, i) => (
                      <tr key={`sk-${i}`}>
                        <td colSpan={5} className="px-4 py-3">
                          <Skeleton className="h-4 w-full" />
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-zinc-500">No LLM remediation calls recorded yet.</td>
                    </tr>
                  )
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
        </TabPanel>
      </div>

      <ConfirmDialog
        isOpen={Boolean(userPendingStatusToggle)}
        title={`Deactivate ${userPendingStatusToggle?.name || "user"}?`}
        description="This immediately blocks the user from signing in or triggering new deployments until reactivated."
        confirmLabel="Deactivate User"
        cancelLabel="Cancel"
        tone="danger"
        onConfirm={async () => {
          const target = userPendingStatusToggle;
          setUserPendingStatusToggle(null);
          if (target) await toggleUserStatus(target);
        }}
        onClose={() => setUserPendingStatusToggle(null)}
      />
    </main>
  );
}
