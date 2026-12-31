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
} from "lucide-react";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";
import Navbar from "@/components/layout/Navbar";
import PageBackdrop, { sceneForPath } from "@/components/layout/PageBackdrop";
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

const NEW_DEPLOYMENT = { label: "New deployment", href: "/projects/new", icon: Plus };

const NAV_GROUPS: NavGroup[] = [
  {
    label: "Workspace",
    items: [
      { label: "Projects", href: "/projects", icon: FolderGit2 },
      { label: "Service map", href: "/services", icon: Network },
      { label: "Admin console", href: "/admin", icon: ShieldCheck, adminOnly: true, matchPrefix: true },
    ],
  },
  {
    label: "Help",
    items: [
      { label: "Documentation", href: "/docs", icon: BookOpen },
      { label: "System status", href: "/status", icon: Activity },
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
      <div className="flex min-h-screen flex-col bg-canvas text-zinc-100">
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
    <div className="flex min-h-screen bg-canvas text-zinc-100">
      {/* Persistent Collapsible Sidebar Rail (Desktop lg+) */}
      <aside
        aria-label="Workspace sidebar"
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 flex-col border-r border-line bg-sidebar transition-[width] duration-200 ease-[var(--ease-out)] lg:flex",
          collapsed ? "w-[60px]" : "w-[228px]"
        )}
      >
        <div className="flex flex-col">
          {/* Rail Top Header */}
          <div
            className={cn(
              "flex h-12 items-center border-b border-line px-3",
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
                className="flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-zinc-400 transition-colors hover:border-line hover:bg-elevated hover:text-zinc-100 cursor-pointer"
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
            <Tooltip content={NEW_DEPLOYMENT.label} side="right" className="w-full justify-center" disabled={!collapsed}>
              <Link
                href={NEW_DEPLOYMENT.href}
                aria-label={NEW_DEPLOYMENT.label}
                aria-current={isRouteActive(NEW_DEPLOYMENT.href) ? "page" : undefined}
                className="flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-indigo-500/40 bg-indigo-500/10 text-[13px] font-semibold text-indigo-200 transition-colors hover:border-indigo-400/70 hover:bg-indigo-500/20 hover:text-white"
              >
                <Plus className="h-4 w-4 shrink-0" />
                {!collapsed && <span>{NEW_DEPLOYMENT.label}</span>}
              </Link>
            </Tooltip>

            {NAV_GROUPS.map((group) => {
              const visibleItems = group.items.filter(
                (item) => !item.adminOnly || isAdmin
              );
              if (visibleItems.length === 0) return null;

              return (
                <div key={group.label} className="space-y-1">
                  {collapsed ? (
                    <div aria-hidden="true" className="mx-1 border-t border-line" />
                  ) : (
                    <p className="px-2.5 pb-0.5 text-[11px] font-medium text-zinc-500">{group.label}</p>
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
                            collapsed ? "w-full justify-center px-0" : "",
                            active
                              ? "border-transparent text-zinc-100"
                              : "border-transparent text-zinc-400 hover:bg-raised hover:text-zinc-200"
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
                              className="pointer-events-none absolute inset-0 rounded-lg border border-line bg-elevated"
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

        {authState.authenticated && (
          <div className="mt-auto border-t border-line p-2.5">
            <Link
              href="/profile"
              aria-label="Profile & GitHub"
              aria-current={isRouteActive("/profile") ? "page" : undefined}
              className={cn(
                "flex items-center gap-2.5 rounded-lg border p-2 transition-colors hover:bg-raised",
                isRouteActive("/profile") ? "border-line bg-elevated" : "border-transparent",
                collapsed && "justify-center p-1"
              )}
            >
              <span
                aria-hidden="true"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-500/20 text-xs font-semibold uppercase text-indigo-200"
              >
                {(authState.username || "?").charAt(0)}
              </span>
              {!collapsed && (
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-medium text-zinc-100">
                    {authState.username || "Account"}
                  </span>
                  <span className="block truncate text-[11px] text-zinc-500">Profile & GitHub</span>
                </span>
              )}
            </Link>
          </div>
        )}
      </aside>

      {/* Right Workspace Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <Navbar mode="topbar" />
        <main id="main-content" className={cn("relative isolate flex-1", contentClassName)}>
          <PageBackdrop fallback={sceneForPath(pathname)} />
          {children}
        </main>
      </div>
    </div>
  );
}

export default AppShell;
