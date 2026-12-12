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
} from "lucide-react";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";
import { API_BASE_URL } from "@/lib/api/client";
import { deploymentsApi } from "@/lib/api/deploymentsApi";

const baseNavItems = [
  { label: "Projects", href: "/projects", adminOnly: false },
  { label: "Services", href: "/services", adminOnly: false },
  { label: "Admin", href: "/admin", adminOnly: true },
  { label: "Docs", href: "/docs", adminOnly: false },
  { label: "Status", href: "/status", adminOnly: false },
  { label: "Profile", href: "/profile", adminOnly: false },
];

const quickJumpCommands = [
  { label: "All Projects Catalog", href: "/projects", category: "Navigation", icon: FolderGit2 },
  { label: "Interactive Services Architecture Map", href: "/services", category: "Platform", icon: ShieldCheck },
  { label: "Deploy New Repository", href: "/projects/new", category: "Actions", icon: Plus },
  { label: "System & Platform Admin", href: "/admin", category: "Platform", icon: Activity },
  { label: "Developer Documentation", href: "/docs", category: "Docs", icon: BookOpen },
  { label: "Platform Health & Status", href: "/status", category: "Platform", icon: Activity },
  { label: "About AgentCloud", href: "/about", category: "Platform", icon: BookOpen },
  { label: "Privacy & Legal", href: "/legal", category: "Platform", icon: ShieldCheck },
  { label: "Account Profile & Settings", href: "/profile", category: "Account", icon: User },
  { label: "Account Sign In", href: "/login", category: "Account", icon: User },
];

function NavbarContent() {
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
  const [isAdmin, setIsAdmin] = useState(false);
  const [apiHealthy, setApiHealthy] = useState<boolean | null>(null);
  const [startingSession, setStartingSession] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      try {
        const token =
          typeof window !== "undefined"
            ? localStorage.getItem("agentcloud_session_token") || ""
            : "";
        const parts = token.split(".");
        if (parts.length === 3) {
          const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
          const payload = JSON.parse(atob(b64));
          setIsAdmin(payload?.role === "admin");
        }
      } catch {
        setIsAdmin(false);
      }
    });

    fetch(`${API_BASE_URL}/healthz`)
      .then((res) => {
        if (!cancelled) setApiHealthy(res.ok);
      })
      .catch(() => {
        if (!cancelled) setApiHealthy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  const handleStartNewSession = async () => {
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

  const navItems = baseNavItems.filter((item) => !item.adminOnly || isAdmin);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setCommandOpen(false);
        setMobileMenuOpen(false);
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

  const filteredCommands = quickJumpCommands
    .filter((cmd) => isAdmin || cmd.href !== "/admin")
    .filter(
      (cmd) =>
        cmd.label.toLowerCase().includes(query.toLowerCase()) ||
        cmd.category.toLowerCase().includes(query.toLowerCase())
    );

  return (
    <>
      <header className="sticky top-0 z-40 w-full border-b border-zinc-800 bg-[#09090b]/95 backdrop-blur-md">
        <div className="mx-auto flex h-12 max-w-[1440px] items-center justify-between gap-2 px-4 sm:px-6">
          {/* Left: Brand & Breadcrumbs */}
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <Link
              href="/"
              className="group flex shrink-0 items-center gap-2 font-semibold tracking-tight text-zinc-100 transition-colors hover:text-white"
            >
              <AgentCloudLogo size={24} animation="ambient" />
              <span className="text-[13px] font-semibold">AgentCloud</span>
            </Link>

            <span className="hidden text-zinc-700 sm:inline">/</span>

            <Link
              href="/projects"
              className="hidden items-center gap-1.5 rounded px-1.5 py-1 font-mono text-xs text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-zinc-200 sm:inline-flex"
            >
              <span>workspace</span>
            </Link>

            {activeProjectId && (
              <>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-700" />
                <Link
                  href={`/projects/${activeProjectId}`}
                  className="inline-flex min-w-0 items-center gap-1.5 rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-xs font-medium text-zinc-200"
                >
                  <FolderGit2 className="h-3 w-3 shrink-0 text-zinc-400" />
                  <span className="max-w-[96px] truncate sm:max-w-[140px]">
                    {activeProjectId.slice(0, 12)}
                  </span>
                </Link>
              </>
            )}
          </div>

          {/* Center: Command Palette Trigger (⌘K) on md+ */}
          <div className="hidden flex-1 justify-center px-4 md:flex">
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              aria-label="Open command palette"
              className="flex h-7 w-full max-w-xs items-center justify-between rounded-md border border-zinc-800 bg-[#121215] px-2.5 text-xs text-zinc-400 transition-colors hover:border-zinc-700 hover:bg-zinc-900 hover:text-zinc-300 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Search className="h-3.5 w-3.5 text-zinc-500" />
                <span>Jump to projects, routes...</span>
              </span>
              <kbd className="inline-flex items-center gap-0.5 rounded border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                ⌘K
              </kbd>
            </button>
          </div>

          {/* Right: Navigation Links, System Status, Account & Mobile Controls */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            <nav
              aria-label="Primary navigation"
              className="hidden items-center gap-1 sm:flex"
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

            <div className="hidden h-4 w-px bg-zinc-800 sm:block" />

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

            <Link
              href="/profile"
              title="Account profile & logout"
              aria-label="Account sign in"
              className="hidden h-7 w-7 items-center justify-center rounded-md border border-zinc-800 bg-[#121215] text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:bg-zinc-900 hover:text-white sm:flex"
            >
              <User className="h-3.5 w-3.5" />
            </Link>

            {/* Mobile Hamburger Toggle */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label="Toggle navigation menu"
              aria-expanded={mobileMenuOpen}
              data-testid="mobile-nav-toggle"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-zinc-800 bg-[#121215] text-zinc-200 transition-colors hover:border-zinc-700 hover:bg-zinc-900 sm:hidden cursor-pointer"
            >
              {mobileMenuOpen ? (
                <X className="h-4 w-4" />
              ) : (
                <Menu className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile Responsive Navigation Drawer */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.div
              data-testid="mobile-nav-drawer"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              className="overflow-hidden border-t border-zinc-800 bg-[#0d0d11] sm:hidden"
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
                    href="/projects/new"
                    onClick={() => setMobileMenuOpen(false)}
                    className="font-semibold text-zinc-100 underline underline-offset-4"
                  >
                    + Deploy Repo
                  </Link>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      {/* Command Palette Modal (⌘K) */}
      {commandOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/85 px-4 pt-16 sm:pt-24"
          onClick={() => setCommandOpen(false)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-xl border border-zinc-700 bg-[#18181b] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center border-b border-zinc-800 px-3.5 py-2.5">
              <Command className="mr-2.5 h-4 w-4 shrink-0 text-zinc-400" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Type a command or search routes..."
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
                  No matching commands or routes found.
                </div>
              ) : (
                filteredCommands.map((cmd) => {
                  const Icon = cmd.icon;
                  return (
                    <button
                      key={cmd.href}
                      type="button"
                      onClick={() => {
                        setCommandOpen(false);
                        setQuery("");
                        router.push(cmd.href);
                      }}
                      className="flex w-full items-center justify-between rounded-md px-3 py-2.5 text-left text-xs text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="h-3.5 w-3.5 text-zinc-400" />
                        <span>{cmd.label}</span>
                      </span>
                      <span className="flex items-center gap-1.5 font-mono text-[11px] text-zinc-500">
                        <span>{cmd.category}</span>
                        <ArrowRight className="h-3 w-3" />
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between border-t border-zinc-800 bg-zinc-950/60 px-3.5 py-1.5 text-[11px] text-zinc-500">
              <span>Navigate with Tab / Enter</span>
              <span className="font-mono">ESC to close</span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function Navbar() {
  return (
    <Suspense
      fallback={
        <header className="sticky top-0 z-40 h-12 w-full border-b border-zinc-800 bg-[#09090b]" />
      }
    >
      <NavbarContent />
    </Suspense>
  );
}

export default Navbar;
