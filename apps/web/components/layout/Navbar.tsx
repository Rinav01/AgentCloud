"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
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
} from "lucide-react";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";

const navItems = [
  { label: "Projects", href: "/projects" },
  { label: "Admin", href: "/admin" },
  { label: "Docs", href: "/docs" },
  { label: "Status", href: "/status" },
  { label: "Profile", href: "/profile" },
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
  const [query, setQuery] = useState("");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setCommandOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  // Extract breadcrumb segments from pathname
  const segments = pathname.split("/").filter(Boolean);
  const activeProjectId =
    segments[0] === "projects" && segments[1] && segments[1] !== "new"
      ? segments[1]
      : null;

  const filteredCommands = quickJumpCommands.filter(
    (cmd) =>
      cmd.label.toLowerCase().includes(query.toLowerCase()) ||
      cmd.category.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <>
      <header className="sticky top-0 z-40 h-12 w-full border-b border-zinc-800 bg-[#09090b]">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between px-4 sm:px-6">
          {/* Left: Brand & Breadcrumbs */}
          <div className="flex items-center gap-2 text-xs">
            <Link
              href="/"
              className="group flex items-center gap-2 font-semibold tracking-tight text-zinc-100 transition-colors hover:text-white"
            >
              <AgentCloudLogo size={24} animation="ambient" />
              <span className="text-[13px] font-semibold">AgentCloud</span>
            </Link>

            <span className="text-zinc-700">/</span>

            <Link
              href="/projects"
              className="hidden items-center gap-1.5 rounded px-1.5 py-1 font-mono text-xs text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-zinc-200 sm:inline-flex"
            >
              <span>default-org</span>
            </Link>

            {activeProjectId && (
              <>
                <ChevronRight className="hidden h-3.5 w-3.5 text-zinc-700 sm:block" />
                <Link
                  href={`/projects/${activeProjectId}`}
                  className="inline-flex items-center gap-1.5 rounded bg-zinc-900 px-2 py-0.5 font-mono text-xs font-medium text-zinc-200 border border-zinc-800"
                >
                  <FolderGit2 className="h-3 w-3 text-zinc-400" />
                  <span className="max-w-[140px] truncate">{activeProjectId}</span>
                </Link>
              </>
            )}
          </div>

          {/* Center: Command Palette Trigger (⌘K) */}
          <div className="hidden flex-1 justify-center px-6 md:flex">
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              aria-label="Open command palette"
              className="flex h-7 w-full max-w-xs items-center justify-between rounded-md border border-zinc-800 bg-[#121215] px-2.5 text-xs text-zinc-400 transition-colors hover:border-zinc-700 hover:bg-zinc-900 hover:text-zinc-300"
            >
              <span className="flex items-center gap-2">
                <Search className="h-3.5 w-3.5 text-zinc-500" />
                <span>Search projects, logs, SHAs...</span>
              </span>
              <kbd className="inline-flex items-center gap-0.5 rounded border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                ⌘K
              </kbd>
            </button>
          </div>

          {/* Right: Navigation Links, System Status, Account */}
          <div className="flex items-center gap-3">
            <nav className="hidden items-center gap-1 sm:flex">
              {navItems.map((item) => {
                const active = isActive(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${active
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
              className="hidden items-center gap-1.5 rounded-full border border-zinc-800 bg-[#121215] px-2.5 py-0.5 text-[11px] text-zinc-400 lg:flex"
              title="All platform sandboxes and worker queues operational"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span>Systems Normal</span>
            </div>

            <Link
              href="/projects/new"
              className="inline-flex h-7 items-center gap-1.5 rounded-md bg-zinc-100 px-2.5 text-xs font-medium text-zinc-950 transition-colors hover:bg-white"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">New Project</span>
            </Link>

            <Link
              href="/profile"
              title="Account profile & logout"
              aria-label="Account sign in"
              className="flex h-7 w-7 items-center justify-center rounded-md border border-zinc-800 bg-[#121215] text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:bg-zinc-900 hover:text-white"
            >
              <User className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* Command Palette Modal (⌘K) */}
      {commandOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/85 pt-24 px-4"
          onClick={() => setCommandOpen(false)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-lg border border-zinc-700 bg-[#18181b] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center border-b border-zinc-800 px-3 py-2.5">
              <Command className="mr-2.5 h-4 w-4 text-zinc-400" />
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
                      className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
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

            <div className="flex items-center justify-between border-t border-zinc-800 bg-zinc-950/60 px-3 py-1.5 text-[11px] text-zinc-500">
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
