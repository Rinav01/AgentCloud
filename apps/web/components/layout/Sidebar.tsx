"use client";

import Link from "next/link";
import { Suspense, useState } from "react";
import { usePathname } from "next/navigation";
import {
  FolderGit2,
  Activity,
  Server,
  BookOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Home,
  Plus,
} from "lucide-react";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";

const navigation = [
  { label: "Overview", href: "/", icon: Home },
  { label: "Projects", href: "/projects", icon: FolderGit2 },
  { label: "New Deployment", href: "/projects/new", icon: Plus },
  { label: "Live Telemetry", href: "/metrics", icon: Activity },
  { label: "Admin & Settings", href: "/admin", icon: Server },
  { label: "Documentation", href: "/about", icon: BookOpen },
];

function SidebarContent() {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);

  return (
    <aside
      className={`fixed left-0 top-0 z-50 flex h-screen flex-col border-r border-zinc-800 bg-[#0c0c0e] transition-all duration-200 ${
        collapsed ? "w-[52px]" : "w-[220px]"
      }`}
    >
      {/* Brand Header */}
      <div className="flex h-12 items-center justify-between border-b border-zinc-800 px-3">
        <Link
          href="/"
          aria-label="AgentCloud home"
          className="group flex items-center gap-2.5 overflow-hidden text-zinc-100"
        >
          <AgentCloudLogo size={24} animation="ambient" />
          {!collapsed && (
            <span className="truncate text-[13px] font-semibold tracking-tight">
              AgentCloud
            </span>
          )}
        </Link>

        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="hidden rounded p-1 text-zinc-500 transition-colors hover:bg-zinc-900 hover:text-zinc-300 sm:inline-flex"
        >
          {collapsed ? (
            <PanelLeftOpen className="h-3.5 w-3.5" />
          ) : (
            <PanelLeftClose className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 space-y-1 p-2">
        {navigation.map((item) => {
          const Icon = item.icon;
          const active =
            item.href === "/"
              ? pathname === "/"
              : pathname === item.href || pathname.startsWith(`${item.href}/`);

          return (
            <Link
              key={item.href}
              href={item.href}
              aria-label={item.label}
              aria-current={active ? "page" : undefined}
              title={collapsed ? item.label : undefined}
              className={`group relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-xs font-medium transition-colors ${
                active
                  ? "bg-zinc-900 text-zinc-100"
                  : "text-zinc-400 hover:bg-zinc-900/60 hover:text-zinc-200"
              }`}
            >
              {active && (
                <span className="absolute left-0 top-1.5 h-5 w-[2px] rounded-r bg-zinc-100" />
              )}
              <Icon className="h-4 w-4 shrink-0 text-zinc-400 group-hover:text-zinc-200" />
              {!collapsed && <span className="truncate">{item.label}</span>}
            </Link>
          );
        })}
      </nav>

      {/* Workspace Footer */}
      <div className="border-t border-zinc-800 p-2.5">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900 font-mono text-[11px] font-medium text-zinc-300">
            D
          </div>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-zinc-200">default-org</p>
              <p className="truncate font-mono text-[10px] text-zinc-500">Production Plane</p>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

export default function Sidebar() {
  return (
    <Suspense
      fallback={
        <aside className="fixed left-0 top-0 z-50 h-screen w-[220px] border-r border-zinc-800 bg-[#0c0c0e]" />
      }
    >
      <SidebarContent />
    </Suspense>
  );
}
