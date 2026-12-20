"use client";

import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  BookOpen,
  FolderGit2,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ShieldCheck,
  User,
} from "lucide-react";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";
import Navbar from "@/components/layout/Navbar";
import PublicNavbar from "@/components/layout/PublicNavbar";
import { motion } from "motion/react";
import Tooltip from "@/components/ui/Tooltip";
import { useAuth } from "@/context/AuthContext";
import { useWorkspaceStore } from "@/lib/stores/workspaceStore";
import { SPRING_SNAPPY, useMotionEngine } from "@/lib/motion-engine";
import { cn } from "@/lib/utils";

const PUBLIC_ROUTES = new Set(["/services", "/docs", "/status", "/legal"]);

interface NavGroup {
  label: string;
  items: {
    label: string;
    href: string;
    icon: React.ComponentType<{ className?: string }>;
    adminOnly?: boolean;
    matchPrefix?: boolean;
  }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: "Workspace",
    items: [
      {
        label: "Projects",
        href: "/projects",
        icon: FolderGit2,
      },
      {
        label: "New Deployment",
        href: "/projects/new",
        icon: Plus,
      },
      {
        label: "Service Map",
        href: "/services",
        icon: Network,
      },
    ],
  },
  {
    label: "Platform",
    items: [
      {
        label: "Documentation",
        href: "/docs",
        icon: BookOpen,
      },
      {
        label: "System Status",
        href: "/status",
        icon: Activity,
      },
      {
        label: "Admin Console",
        href: "/admin",
        icon: ShieldCheck,
        adminOnly: true,
        matchPrefix: true,
      },
    ],
  },
  {
    label: "Account",
    items: [
      {
        label: "Profile & GitHub",
        href: "/profile",
        icon: User,
      },
    ],
  },
];

export interface AppShellProps {
  children: React.ReactNode;
  contentClassName?: string;
}

const AppShellContext = createContext(false);

export function AppShell({ children, contentClassName }: AppShellProps) {
  const isNested = useContext(AppShellContext);
  if (isNested) {
    return <>{children}</>;
  }
  return (
    <AppShellContext.Provider value={true}>
      <AppShellInner contentClassName={contentClassName}>
        {children}
      </AppShellInner>
    </AppShellContext.Provider>
  );
}

function AppShellInner({ children, contentClassName }: AppShellProps) {
  const { reducedMotion } = useMotionEngine();
  const pathname = usePathname() || "/projects";
  const router = useRouter();
  const collapsed = useWorkspaceStore((s) => s.sidebarCollapsed);
  const toggleCollapsed = useWorkspaceStore((s) => s.toggleSidebar);
  const syncSidebarFromStorage = useWorkspaceStore(
    (s) => s.syncSidebarFromStorage
  );
  const authState = useAuth();
  const wasAuthenticatedRef = useRef(false);

  const isPublicRoute = PUBLIC_ROUTES.has(pathname);

  useEffect(() => {
    syncSidebarFromStorage();
  }, [syncSidebarFromStorage]);

  useEffect(() => {
    if (authState.loading) return;
    if (wasAuthenticatedRef.current && !authState.authenticated && !PUBLIC_ROUTES.has(pathname)) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
    wasAuthenticatedRef.current = authState.authenticated;
  }, [authState.authenticated, authState.loading, pathname, router]);

  const isAdmin = authState.isAdmin;

  if (isPublicRoute && !authState.authenticated) {
    return (
      <div className="flex min-h-screen flex-col bg-[#09090b] text-zinc-100">
        <PublicNavbar />
        <main id="main-content" className={cn("flex-1", contentClassName)}>
          {children}
        </main>
      </div>
    );
  }

  const isRouteActive = (href: string, matchPrefix?: boolean): boolean => {
    if (href === "/projects") {
      return (
        pathname === "/projects" ||
        (pathname.startsWith("/projects/") && !pathname.startsWith("/projects/new"))
      );
    }
    if (matchPrefix) {
      return pathname === href || pathname.startsWith(`${href}/`);
    }
    return pathname === href;
  };

  return (
    <div className="flex min-h-screen bg-[#09090b] text-zinc-100">
      {/* Persistent Collapsible Sidebar Rail (Desktop lg+) */}
      <aside
        aria-label="Workspace sidebar"
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 flex-col justify-between border-r border-[#24262f] bg-[#0c0c0e] transition-[width] duration-200 ease-[var(--ease-out)] lg:flex",
          collapsed ? "w-[60px]" : "w-[228px]"
        )}
      >
        <div className="flex flex-col">
          {/* Rail Top Header */}
          <div
            className={cn(
              "flex h-12 items-center border-b border-[#24262f] px-3",
              collapsed ? "justify-center" : "justify-between"
            )}
          >
            {!collapsed && (
              <Link
                href="/"
                className="flex min-w-0 items-center gap-2 font-heading text-[13px] font-semibold tracking-tight text-zinc-100 transition-colors hover:text-white"
              >
                <AgentCloudLogo size={22} animation="hover" />
                <span className="truncate">AgentCloud</span>
              </Link>
            )}

            <Tooltip
              content={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              side="right"
            >
              <button
                type="button"
                onClick={toggleCollapsed}
                data-testid="sidebar-collapse-toggle"
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                aria-expanded={!collapsed}
                className="flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-zinc-400 transition-colors hover:border-[#24262f] hover:bg-[#181920] hover:text-zinc-100 cursor-pointer"
              >
                {collapsed ? (
                  <PanelLeftOpen className="h-3.5 w-3.5" />
                ) : (
                  <PanelLeftClose className="h-3.5 w-3.5" />
                )}
              </button>
            </Tooltip>
          </div>

          {/* Navigation Groups */}
          <nav
            aria-label="Sidebar navigation"
            className="flex flex-col gap-5 px-2.5 py-4"
          >
            {NAV_GROUPS.map((group) => {
              const visibleItems = group.items.filter(
                (item) => !item.adminOnly || isAdmin
              );
              if (visibleItems.length === 0) return null;

              return (
                <div key={group.label} className="space-y-1">
                  {!collapsed && (
                    <div className="px-2.5 pb-1 text-[11px] font-medium text-zinc-500">
                      {group.label}
                    </div>
                  )}
                  <div className="space-y-0.5">
                    {visibleItems.map((item) => {
                      const Icon = item.icon;
                      const active = isRouteActive(item.href, item.matchPrefix);

                      const linkEl = (
                        <Link
                          href={item.href}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "relative flex items-center gap-2.5 rounded-lg border px-2.5 py-1.5 text-[13px] font-medium transition-colors",
                            collapsed ? "justify-center px-0" : "",
                            active
                              ? "border-transparent text-zinc-100"
                              : "border-transparent text-zinc-400 hover:bg-[#14151b] hover:text-zinc-200"
                          )}
                        >
                          {active && (
                            <motion.span
                              layoutId="sidebar-active-pill"
                              aria-hidden="true"
                              transition={
                                reducedMotion
                                  ? { duration: 0 }
                                  : {
                                      type: "spring",
                                      stiffness: SPRING_SNAPPY.stiffness,
                                      damping: SPRING_SNAPPY.damping,
                                      mass: SPRING_SNAPPY.mass,
                                    }
                              }
                              className="pointer-events-none absolute inset-0 rounded-lg border border-[#2b2e3a] bg-[#181920]"
                            />
                          )}
                          <Icon
                            className={cn(
                              "relative z-10 h-4 w-4 shrink-0",
                              active ? "text-indigo-400" : "text-zinc-500"
                            )}
                          />
                          {!collapsed && (
                            <span className="relative z-10 truncate">{item.label}</span>
                          )}
                        </Link>
                      );

                      return collapsed ? (
                        <Tooltip
                          key={item.href}
                          content={item.label}
                          side="right"
                          className="w-full justify-center"
                        >
                          {linkEl}
                        </Tooltip>
                      ) : (
                        <React.Fragment key={item.href}>{linkEl}</React.Fragment>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </nav>
        </div>

        {/* Rail Footer */}
        <div className="border-t border-[#24262f] px-3 py-2.5">
          {collapsed ? (
            <div className="flex justify-center">
              <kbd className="rounded border border-[#24262f] bg-[#111216] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                ⌘K
              </kbd>
            </div>
          ) : (
            <div className="flex items-center justify-between text-[11px] text-zinc-500">
              <span>Command palette</span>
              <kbd className="rounded border border-[#24262f] bg-[#111216] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                ⌘K
              </kbd>
            </div>
          )}
        </div>
      </aside>

      {/* Right Workspace Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <Navbar mode="topbar" />
        <main id="main-content" className={cn("flex-1", contentClassName)}>
          {children}
        </main>
      </div>
    </div>
  );
}

export default AppShell;
