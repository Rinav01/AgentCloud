"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import {
  Search,
  ChevronRight,
  FolderGit2,
  ShieldCheck,
  Plus,
  BookOpen,
  User,
  Command,
  X,
  ArrowRight,
  Activity,
  RotateCcw,
  Menu,
  Bell,
  Keyboard,
  Terminal,
  Settings,
  ChevronDown,
  LogOut,
} from "lucide-react";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";
import { API_BASE_URL, ApiError } from "@/lib/api/client";
import {
  AUTH_CHANGED_EVENT,
  authApi,
  readClientAuthState,
  type ClientAuthState,
} from "@/lib/api/authApi";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { projectsApi } from "@/lib/api/projectsApi";
import {
  preferencesApi,
  type InAppNotification,
} from "@/lib/api/preferencesApi";
import type { Project } from "@/lib/api/types";
import {
  getRecentProjects,
  recordRecentProject,
  type RecentProjectEntry,
} from "@/lib/recentProjects";
import { useHotkeys } from "@/hooks/useHotkeys";
import { ModalSurface, PopoverSurface } from "@/lib/motion-engine";

const baseNavItems = [
  { label: "Projects", href: "/projects", adminOnly: false },
  { label: "Services", href: "/services", adminOnly: false },
  { label: "Admin", href: "/admin", adminOnly: true },
  { label: "Docs", href: "/docs", adminOnly: false },
  { label: "Status", href: "/status", adminOnly: false },
  { label: "Profile", href: "/profile", adminOnly: false },
];

const quickJumpCommands = [
  { label: "All Projects Catalog", href: "/projects", category: "Navigation", icon: FolderGit2, authOnly: true },
  { label: "Interactive Services Architecture Map", href: "/services", category: "Platform", icon: ShieldCheck },
  { label: "Deploy New Repository", href: "/projects/new", category: "Actions", icon: Plus, authOnly: true },
  { label: "System & Platform Admin", href: "/admin", category: "Platform", icon: Activity, authOnly: true, adminOnly: true },
  { label: "Developer Documentation", href: "/docs", category: "Docs", icon: BookOpen },
  { label: "Platform Health & Status", href: "/status", category: "Platform", icon: Activity },
  { label: "About AgentCloud", href: "/about", category: "Platform", icon: BookOpen },
  { label: "Privacy & Legal", href: "/legal", category: "Platform", icon: ShieldCheck },
  { label: "Account Profile & Settings", href: "/profile", category: "Account", icon: User, authOnly: true },
  { label: "Account Sign In", href: "/login", category: "Account", icon: User, guestOnly: true },
];

const UNAUTHENTICATED_STATE: ClientAuthState = {
  authenticated: false,
  isAdmin: false,
  username: null,
  email: null,
};

export interface NavbarProps {
  mode?: "standalone" | "topbar";
}

function NavbarContent({ mode = "standalone" }: NavbarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [commandOpen, setCommandOpen] = useState(false);
  const [openMenuPath, setOpenMenuPath] = useState<string | null>(null);
  const mobileMenuOpen = openMenuPath === pathname;
  const setMobileMenuOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === "function" ? next(mobileMenuOpen) : next;
    setOpenMenuPath(resolved ? pathname : null);
  };
  const [query, setQuery] = useState("");
  const [authState, setAuthState] = useState<ClientAuthState>(UNAUTHENTICATED_STATE);
  const [accountOpen, setAccountOpen] = useState(false);
  const [apiHealthy, setApiHealthy] = useState<boolean | null>(null);
  const [startingSession, setStartingSession] = useState(false);
  const [recentProjects, setRecentProjects] = useState<RecentProjectEntry[]>([]);
  const [paletteProjects, setPaletteProjects] = useState<Project[]>([]);
  const [paletteSelectedIdx, setPaletteSelectedIdx] = useState(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<InAppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [resolvedProjectName, setResolvedProjectName] = useState<string | null>(null);

  const isAdmin = authState.isAdmin;

  useEffect(() => {
    let cancelled = false;

    const syncAuthAndNotifications = () => {
      if (cancelled) return;
      const nextAuth = readClientAuthState();
      setAuthState(nextAuth);

      if (nextAuth.authenticated) {
        preferencesApi
          .listNotifications(25)
          .then((res) => {
            if (!cancelled) {
              setNotifications(res.notifications || []);
              setUnreadCount(res.unread_count || 0);
            }
          })
          .catch((err) => {
            if (cancelled) return;
            if (err instanceof ApiError && err.status === 401) {
              authApi.logout();
              setNotifications([]);
              setUnreadCount(0);
            }
          });
      } else {
        setNotifications([]);
        setUnreadCount(0);
      }
    };

    Promise.resolve().then(syncAuthAndNotifications);

    fetch(`${API_BASE_URL}/healthz`)
      .then((res) => {
        if (!cancelled) setApiHealthy(res.ok);
      })
      .catch(() => {
        if (!cancelled) setApiHealthy(false);
      });

    const onStorage = (e: StorageEvent) => {
      if (
        e.key === null ||
        e.key === "agentcloud_session_token" ||
        e.key === "agentcloud_user_profile"
      ) {
        syncAuthAndNotifications();
      }
    };

    window.addEventListener(AUTH_CHANGED_EVENT, syncAuthAndNotifications);
    window.addEventListener("storage", onStorage);

    return () => {
      cancelled = true;
      window.removeEventListener(AUTH_CHANGED_EVENT, syncAuthAndNotifications);
      window.removeEventListener("storage", onStorage);
    };
  }, [pathname]);

  useEffect(() => {
    let cancelled = false;
    const recent = getRecentProjects();
    const t = setTimeout(() => {
      if (!cancelled) setRecentProjects(recent);
    }, 0);
    const segs = pathname.split("/").filter(Boolean);
    const projId = segs[0] === "projects" && segs[1] && segs[1] !== "new" ? segs[1] : null;
    if (!projId) {
      const t2 = setTimeout(() => {
        if (!cancelled) setResolvedProjectName(null);
      }, 0);
      return () => {
        cancelled = true;
        clearTimeout(t);
        clearTimeout(t2);
      };
    }
    const cached = recent.find((r) => r.id === projId);
    if (cached) {
      const t2 = setTimeout(() => {
        if (!cancelled) setResolvedProjectName(cached.name);
      }, 0);
      return () => {
        cancelled = true;
        clearTimeout(t);
        clearTimeout(t2);
      };
    }
    if (authState.authenticated) {
      deploymentsApi
        .getDeployment(projId)
        .then((dep) => {
          const name =
            dep.repository?.name ||
            dep.repository?.full_name?.split("/")[1] ||
            dep.slug;
          if (!cancelled && name) {
            setResolvedProjectName(name);
            recordRecentProject(projId, name);
            setRecentProjects(getRecentProjects());
          }
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [pathname, authState.authenticated]);

  useEffect(() => {
    if (!commandOpen || !authState.authenticated) return;
    let cancelled = false;
    projectsApi
      .list()
      .then((list) => {
        if (!cancelled) setPaletteProjects(list || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [commandOpen, authState.authenticated]);

  useHotkeys({
    onProjects: () => router.push("/projects"),
    onNewProject: () => router.push("/projects/new"),
    onDocs: () => router.push("/docs"),
    onAdmin: () => {
      if (isAdmin) router.push("/admin");
    },
    onHelp: () => setShortcutsOpen((prev) => !prev),
  });

  const handleStartNewSession = async () => {
    if (!authState.authenticated) {
      setMobileMenuOpen(false);
      router.push("/login?next=/projects/new");
      return;
    }
    setStartingSession(true);
    setMobileMenuOpen(false);
    try {
      await deploymentsApi.startFreshSession();
    } catch {
      if (typeof window !== "undefined") {
        localStorage.removeItem("agentcloud_selected_repo");
        localStorage.removeItem("agentcloud_wizard_draft");
        localStorage.removeItem("agentcloud_active_logs");
      }
    } finally {
      setStartingSession(false);
      router.push("/projects/new");
    }
  };

  const navItems = baseNavItems.filter(
    (item) =>
      (!item.adminOnly || isAdmin) &&
      (authState.authenticated || !["/projects", "/admin", "/profile"].includes(item.href))
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setCommandOpen(false);
        setMobileMenuOpen(false);
        setShortcutsOpen(false);
        setNotifOpen(false);
        setAccountOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const isActive = (href: string) =>
    href === "/"
      ? pathname === "/"
      : pathname === href || pathname.startsWith(`${href}/`);

  const segments = pathname.split("/").filter(Boolean);
  const activeProjectId =
    segments[0] === "projects" && segments[1] && segments[1] !== "new"
      ? segments[1]
      : null;

  type PaletteItem = {
    key: string;
    label: string;
    href?: string;
    onSelect?: () => void;
    category: string;
    icon: typeof FolderGit2;
  };

  const projectCommands: PaletteItem[] = paletteProjects.map((p) => ({
    key: `proj-${p.id}`,
    label: p.name,
    href: `/projects/${p.deployment_id || p.id}`,
    category: p.status,
    icon: FolderGit2,
  }));

  const activeContextCommands: PaletteItem[] = activeProjectId
    ? [
        {
          key: "ctx-logs",
          label: `View Logs (${resolvedProjectName || activeProjectId.slice(0, 8)})`,
          href: `/projects/${activeProjectId}/deploy`,
          category: "Current Project",
          icon: Terminal,
        },
        {
          key: "ctx-settings",
          label: `Open Settings (${resolvedProjectName || activeProjectId.slice(0, 8)})`,
          href: `/projects/${activeProjectId}/settings`,
          category: "Current Project",
          icon: Settings,
        },
      ]
    : [];

  const recentCommands: PaletteItem[] = recentProjects
    .filter((rp) => !paletteProjects.some((p) => (p.deployment_id || p.id) === rp.id || p.id === rp.id))
    .map((rp) => ({
      key: `recent-${rp.id}`,
      label: rp.name,
      href: `/projects/${rp.id}`,
      category: "Recent",
      icon: FolderGit2,
    }));

  const staticCommands: PaletteItem[] = [
    ...quickJumpCommands
      .filter((cmd) => {
        if (cmd.adminOnly && !isAdmin) return false;
        if (cmd.authOnly && !authState.authenticated) return false;
        if (cmd.guestOnly && authState.authenticated) return false;
        return true;
      })
      .map((cmd) => ({ key: cmd.href, ...cmd })),
    {
      key: "shortcuts-help",
      label: "View Keyboard Shortcuts (?)",
      onSelect: () => setShortcutsOpen(true),
      category: "Help",
      icon: Keyboard,
    },
  ];

  const qLower = query.trim().toLowerCase();
  const filteredCommands: PaletteItem[] = [
    ...activeContextCommands,
    ...projectCommands,
    ...recentCommands,
    ...staticCommands,
  ]
    .filter(
      (cmd) =>
        !qLower ||
        cmd.label.toLowerCase().includes(qLower) ||
        cmd.category.toLowerCase().includes(qLower)
    )
    .slice(0, 14);

  return (
    <>
      <header className="sticky top-0 z-40 w-full border-b border-zinc-800 bg-[#09090b]/95 backdrop-blur-md">
        <div className="mx-auto flex h-12 max-w-[1440px] items-center justify-between gap-2 px-4 sm:px-6">
          {/* Left: Brand & Breadcrumbs */}
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <Link
              href="/"
              className={`group flex shrink-0 items-center gap-2 font-semibold tracking-tight text-zinc-100 transition-colors hover:text-white ${
                mode === "topbar" ? "lg:hidden" : ""
              }`}
            >
              <AgentCloudLogo size={24} animation="ambient" />
              <span className="text-[13px] font-semibold">AgentCloud</span>
            </Link>

            <span
              className={`hidden text-zinc-700 ${
                mode === "topbar" ? "sm:inline lg:hidden" : "sm:inline"
              }`}
            >
              /
            </span>

            {authState.authenticated && (
              <Link
                href="/projects"
                className="hidden items-center gap-1.5 rounded px-1.5 py-1 font-mono text-xs text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-zinc-200 lg:inline-flex"
              >
                <span>workspace</span>
              </Link>
            )}

            {activeProjectId && (
              <>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-700" />
                <Link
                  href={`/projects/${activeProjectId}`}
                  title={resolvedProjectName || activeProjectId}
                  className="inline-flex min-w-0 items-center gap-1.5 rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-xs font-medium text-zinc-200 hover:border-zinc-700"
                >
                  <FolderGit2 className="h-3 w-3 shrink-0 text-zinc-400" />
                  <span className="max-w-[110px] truncate sm:max-w-[180px]">
                    {resolvedProjectName || activeProjectId.slice(0, 12)}
                  </span>
                </Link>
              </>
            )}
          </div>

          {/* Center: Command Palette Trigger (⌘K) on md+ */}
          <div className="hidden min-w-0 flex-1 justify-center px-2 md:flex lg:px-4">
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              aria-label="Open command palette"
              className="flex h-7 w-full max-w-[240px] lg:max-w-xs items-center justify-between gap-2 rounded-md border border-zinc-800 bg-[#121215] px-2.5 text-xs text-zinc-400 transition-colors hover:border-zinc-700 hover:bg-zinc-900 hover:text-zinc-300 cursor-pointer"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Search className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                <span className="truncate">Jump to projects, routes...</span>
              </span>
              <kbd className="inline-flex shrink-0 items-center gap-0.5 rounded border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                ⌘K
              </kbd>
            </button>
          </div>

          {/* Right: Navigation Links, System Status, Account & Mobile Controls */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            <nav
              aria-label="Primary navigation"
              className={`hidden items-center gap-1 ${
                mode === "topbar" ? "" : "lg:flex"
              }`}
            >
              {navItems.map((item) => {
                const active = isActive(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      active
                        ? "bg-zinc-900 text-zinc-100"
                        : "text-zinc-400 hover:bg-zinc-900/60 hover:text-zinc-200"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>

            <div
              className={`hidden h-4 w-px bg-zinc-800 ${
                mode === "topbar" ? "" : "lg:block"
              }`}
            />

            <div
              className="hidden items-center gap-1.5 rounded-full border border-zinc-800 bg-[#121215] px-2.5 py-0.5 text-[11px] text-zinc-400 xl:flex"
              title="Live backend /healthz status"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  apiHealthy === true
                    ? "bg-emerald-500"
                    : apiHealthy === false
                      ? "bg-rose-500"
                      : "bg-zinc-500"
                }`}
              />
              <span>
                {apiHealthy === true
                  ? "API Healthy"
                  : apiHealthy === false
                    ? "API Offline"
                    : "Checking API..."}
              </span>
            </div>

            {/* Mobile/Tablet Search Icon Trigger */}
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              aria-label="Search workspace"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-zinc-800 bg-[#121215] text-zinc-300 transition-colors hover:border-zinc-700 hover:bg-zinc-900 hover:text-white md:hidden cursor-pointer"
            >
              <Search className="h-3.5 w-3.5" />
            </button>

            {authState.authenticated && (
              <>
                <button
                  type="button"
                  onClick={handleStartNewSession}
                  disabled={startingSession}
                  data-testid="new-session-btn"
                  title="Close active session, cancel in-flight jobs, and start fresh"
                  className="inline-flex h-8 sm:h-7 items-center gap-1.5 rounded-md border border-zinc-800 bg-[#121215] px-2 sm:px-2.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:bg-zinc-900 hover:text-white disabled:opacity-50 cursor-pointer"
                >
                  <RotateCcw
                    className={`h-3 w-3 ${startingSession ? "animate-spin" : ""}`}
                  />
                  <span className="hidden lg:inline">New Session</span>
                </button>

                <Link
                  href="/projects/new"
                  className="inline-flex h-8 sm:h-7 items-center gap-1.5 rounded-md bg-zinc-100 px-2.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">New Project</span>
                </Link>

                {/* In-App Notifications Bell */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setNotifOpen((v) => !v);
                      setAccountOpen(false);
                    }}
                    aria-label="Open notifications"
                    aria-expanded={notifOpen}
                    className="relative flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded-md border border-zinc-800 bg-[#121215] text-zinc-300 transition-colors hover:border-zinc-700 hover:bg-zinc-900 hover:text-white cursor-pointer"
                  >
                    <Bell className="h-3.5 w-3.5" />
                    {unreadCount > 0 && (
                      <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-indigo-500 px-1 font-mono text-[9px] font-bold text-white">
                        {unreadCount > 9 ? "9+" : unreadCount}
                      </span>
                    )}
                  </button>

                  <PopoverSurface
                    isOpen={notifOpen}
                    role="dialog"
                    aria-label="In-app notifications"
                    className="absolute right-0 top-9 z-50 w-80 origin-top-right overflow-hidden rounded-xl border border-zinc-700 bg-[#14151b] shadow-2xl"
                  >
                      <div className="flex items-center justify-between border-b border-zinc-800 px-3.5 py-2.5">
                        <span className="font-mono text-xs font-semibold text-zinc-200">
                          Notifications
                        </span>
                        {unreadCount > 0 && (
                          <button
                            type="button"
                            onClick={async () => {
                              await preferencesApi.markAllNotificationsRead();
                              setUnreadCount(0);
                              setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
                            }}
                            className="font-mono text-[11px] text-indigo-300 hover:text-indigo-200 cursor-pointer"
                          >
                            Mark all read
                          </button>
                        )}
                      </div>
                      <div className="max-h-72 divide-y divide-zinc-800/70 overflow-y-auto">
                        {notifications.length === 0 ? (
                          <div className="px-4 py-6 text-center text-xs text-zinc-500">
                            You&apos;re all caught up. Deployment alerts &amp; support updates appear here.
                          </div>
                        ) : (
                          notifications.map((n) => (
                            <button
                              key={n.id}
                              type="button"
                              onClick={async () => {
                                if (!n.read) {
                                  await preferencesApi.markNotificationRead(n.id).catch(() => {});
                                  setNotifications((prev) =>
                                    prev.map((x) => (x.id === n.id ? { ...x, read: true } : x))
                                  );
                                  setUnreadCount((c) => Math.max(0, c - 1));
                                }
                                setNotifOpen(false);
                                if (n.href) router.push(n.href);
                              }}
                              className={`flex w-full flex-col gap-1 px-3.5 py-2.5 text-left transition-colors hover:bg-zinc-900/70 cursor-pointer ${
                                n.read ? "opacity-70" : "bg-indigo-500/5"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-semibold text-zinc-100">{n.title}</span>
                                {!n.read && <span className="h-2 w-2 shrink-0 rounded-full bg-indigo-400" />}
                              </div>
                              {n.body && (
                                <p className="text-[11px] leading-relaxed text-zinc-400">{n.body}</p>
                              )}
                            </button>
                          ))
                        )}
                      </div>
                  </PopoverSurface>
                </div>
              </>
            )}

            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts (?)"
              className="hidden h-7 w-7 items-center justify-center rounded-md border border-zinc-800 bg-[#121215] text-xs font-mono text-zinc-400 transition-colors hover:border-zinc-700 hover:bg-zinc-900 hover:text-white lg:flex cursor-pointer"
            >
              ?
            </button>

            {authState.authenticated ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setAccountOpen((v) => !v);
                    setNotifOpen(false);
                  }}
                  aria-label="Account menu"
                  aria-expanded={accountOpen}
                  data-testid="navbar-account-menu"
                  className="flex h-8 sm:h-7 items-center gap-1.5 rounded-md border border-zinc-800 bg-[#121215] px-2 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-700 hover:bg-zinc-900 hover:text-white cursor-pointer"
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                  <User className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  <span className="hidden max-w-[110px] truncate xl:inline">
                    {authState.username || authState.email || "Account"}
                  </span>
                  <ChevronDown className="hidden h-3 w-3 shrink-0 text-zinc-500 sm:inline" />
                </button>

                <PopoverSurface
                  isOpen={accountOpen}
                  role="menu"
                  aria-label="Account options"
                  className="absolute right-0 top-9 z-50 w-60 origin-top-right overflow-hidden rounded-xl border border-zinc-700 bg-[#14151b] shadow-2xl"
                >
                  <div className="border-b border-zinc-800 px-3.5 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-zinc-100">
                        {authState.username || "Authenticated User"}
                      </span>
                      {authState.isAdmin && (
                        <span className="shrink-0 rounded border border-indigo-400/30 bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] uppercase text-indigo-300">
                          Admin
                        </span>
                      )}
                    </div>
                    {authState.email && (
                      <p className="mt-0.5 truncate font-mono text-[11px] text-zinc-400">
                        {authState.email}
                      </p>
                    )}
                  </div>
                  <div className="space-y-0.5 p-1.5">
                    <Link
                      href="/profile"
                      role="menuitem"
                      onClick={() => setAccountOpen(false)}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-zinc-200 transition-colors hover:bg-zinc-800/80 hover:text-white"
                    >
                      <User className="h-3.5 w-3.5 text-zinc-400" />
                      <span>Profile &amp; GitHub</span>
                    </Link>
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="navbar-signout-btn"
                      onClick={() => {
                        setAccountOpen(false);
                        authApi.logout({ notifyBackend: true });
                        router.push("/login");
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-rose-300 transition-colors hover:bg-rose-500/10 hover:text-rose-200 cursor-pointer"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Sign out</span>
                    </button>
                  </div>
                </PopoverSurface>
              </div>
            ) : (
              <Link
                href="/login"
                data-testid="navbar-signin-link"
                className="inline-flex h-8 sm:h-7 items-center gap-1.5 rounded-md border border-zinc-800 bg-[#121215] px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-700 hover:bg-zinc-900 hover:text-white"
              >
                <User className="h-3.5 w-3.5 text-zinc-400" />
                <span>Sign In</span>
              </Link>
            )}

            {/* Mobile/Tablet Hamburger Toggle */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label="Toggle navigation menu"
              aria-expanded={mobileMenuOpen}
              data-testid="mobile-nav-toggle"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-zinc-800 bg-[#121215] text-zinc-200 transition-colors hover:border-zinc-700 hover:bg-zinc-900 lg:hidden cursor-pointer"
            >
              {mobileMenuOpen ? (
                <X className="h-4 w-4" />
              ) : (
                <Menu className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile/Tablet Responsive Navigation Drawer */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.div
              data-testid="mobile-nav-drawer"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              className="overflow-hidden border-t border-zinc-800 bg-[#0d0d11] lg:hidden"
            >
              <div className="space-y-2 px-4 py-3">
                <nav
                  aria-label="Mobile navigation"
                  className="grid grid-cols-2 gap-1.5"
                >
                  {navItems.map((item) => {
                    const active = isActive(item.href);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setMobileMenuOpen(false)}
                        className={`flex min-h-10 items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                          active
                            ? "border-zinc-700 bg-zinc-900 text-white"
                            : "border-zinc-800/80 bg-[#121215] text-zinc-300 hover:border-zinc-700 hover:text-white"
                        }`}
                      >
                        <span>{item.label}</span>
                        <ArrowRight className="h-3 w-3 text-zinc-500" />
                      </Link>
                    );
                  })}
                </nav>

                <div className="flex items-center justify-between rounded-lg border border-zinc-800/80 bg-[#121215] px-3 py-2 text-[11px] font-mono text-zinc-400">
                  <span className="flex items-center gap-2">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        apiHealthy === true
                          ? "bg-emerald-500"
                          : apiHealthy === false
                            ? "bg-rose-500"
                            : "bg-zinc-500"
                      }`}
                    />
                    <span>
                      {apiHealthy === true
                        ? "Platform API Healthy"
                        : apiHealthy === false
                          ? "Platform API Offline"
                          : "Checking Platform API..."}
                    </span>
                  </span>
                  <Link
                    href={authState.authenticated ? "/projects/new" : "/login"}
                    onClick={() => setMobileMenuOpen(false)}
                    className="font-semibold text-zinc-100 underline underline-offset-4"
                  >
                    {authState.authenticated ? "+ Deploy Repo" : "Sign In"}
                  </Link>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      {/* Command Palette Modal (⌘K) — zero animation for high-frequency keyboard trigger */}
      <ModalSurface
        isOpen={commandOpen}
        instant={true}
        align="top"
        onBackdropClick={() => setCommandOpen(false)}
        backdropClassName="fixed inset-0 z-50 flex justify-center bg-black/85 px-4"
        panelClassName="w-full max-w-lg overflow-hidden rounded-xl border border-zinc-700 bg-[#18181b] shadow-2xl"
      >
            <div className="flex items-center border-b border-zinc-800 px-3.5 py-2.5">
              <Command className="mr-2.5 h-4 w-4 shrink-0 text-zinc-400" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPaletteSelectedIdx(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setPaletteSelectedIdx((i) =>
                      filteredCommands.length ? (i + 1) % filteredCommands.length : 0
                    );
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setPaletteSelectedIdx((i) =>
                      filteredCommands.length
                        ? (i - 1 + filteredCommands.length) % filteredCommands.length
                        : 0
                    );
                  } else if (e.key === "Enter" && filteredCommands.length > 0) {
                    e.preventDefault();
                    const picked = filteredCommands[paletteSelectedIdx] || filteredCommands[0];
                    setCommandOpen(false);
                    setQuery("");
                    if (picked.onSelect) picked.onSelect();
                    else if (picked.href) router.push(picked.href);
                  }
                }}
                placeholder="Jump to a project, route, or action..."
                className="w-full bg-transparent text-[13px] text-zinc-100 placeholder-zinc-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setCommandOpen(false)}
                className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto p-1.5">
              {filteredCommands.length === 0 ? (
                <div className="py-8 text-center text-xs text-zinc-500">
                  No matching projects, commands, or routes found.
                </div>
              ) : (
                filteredCommands.map((cmd, idx) => {
                  const Icon = cmd.icon;
                  const active = idx === paletteSelectedIdx;
                  return (
                    <button
                      key={cmd.key}
                      type="button"
                      onClick={() => {
                        setCommandOpen(false);
                        setQuery("");
                        if (cmd.onSelect) cmd.onSelect();
                        else if (cmd.href) router.push(cmd.href);
                      }}
                      className={`flex w-full items-center justify-between rounded-md px-3 py-2.5 text-left text-xs transition-colors cursor-pointer ${
                        active
                          ? "bg-zinc-800 text-white"
                          : "text-zinc-300 hover:bg-zinc-800 hover:text-white"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                        <span className="truncate">{cmd.label}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] text-zinc-500">
                        <span>{cmd.category}</span>
                        <ArrowRight className="h-3 w-3" />
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between border-t border-zinc-800 bg-zinc-950/60 px-3.5 py-1.5 text-[11px] text-zinc-500">
              <span>↑/↓ select &middot; Enter jump</span>
              <span className="font-mono">ESC to close</span>
            </div>
      </ModalSurface>

      {/* Keyboard Shortcuts Modal (?) — zero animation for keyboard trigger */}
      <ModalSurface
        isOpen={shortcutsOpen}
        instant={true}
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        onBackdropClick={() => setShortcutsOpen(false)}
        backdropClassName="fixed inset-0 z-50 flex justify-center bg-black/80 p-4"
        panelClassName="w-full max-w-md overflow-hidden rounded-2xl border border-zinc-700 bg-[#14151b] shadow-2xl"
      >
            <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Keyboard className="h-4 w-4 text-indigo-400" />
                <h3 className="font-heading text-sm font-semibold text-zinc-100">
                  Keyboard Shortcuts
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShortcutsOpen(false)}
                aria-label="Close shortcuts"
                className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="divide-y divide-zinc-800/70 px-5 py-2 text-xs">
              {[
                { keys: "⌘K / Ctrl+K", desc: "Open command palette & search projects" },
                { keys: "g p", desc: "Go to Projects catalog" },
                { keys: "g n", desc: "Start New Deployment wizard" },
                { keys: "g d", desc: "Open Developer Docs" },
                ...(isAdmin ? [{ keys: "g a", desc: "Open Admin console" }] : []),
                { keys: "/", desc: "Focus search bar on Projects" },
                { keys: "?", desc: "Toggle this shortcuts help sheet" },
                { keys: "Esc", desc: "Close open dialogs & menus" },
              ].map((row) => (
                <div key={row.keys} className="flex items-center justify-between py-2.5">
                  <span className="text-zinc-300">{row.desc}</span>
                  <kbd className="rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-zinc-200">
                    {row.keys}
                  </kbd>
                </div>
              ))}
            </div>
      </ModalSurface>
    </>
  );
}

export function Navbar({ mode = "standalone" }: NavbarProps = {}) {
  return (
    <Suspense
      fallback={
        <header className="sticky top-0 z-40 h-12 w-full border-b border-zinc-800 bg-[#09090b]" />
      }
    >
      <NavbarContent mode={mode} />
    </Suspense>
  );
}

export default Navbar;
