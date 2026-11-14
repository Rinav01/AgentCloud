"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  FolderGit2,
  Terminal,
  Sparkles,
  ShieldCheck,
  ChevronRight,
  BookOpen,
  ArrowRight,
} from "lucide-react";
import PublicNavbar from "@/components/layout/PublicNavbar";

const featureNavItems = [
  {
    phase: "01",
    title: "AST & Dependency Scanner",
    shortTitle: "AST Scanner",
    href: "/features/scanner",
    icon: FolderGit2,
    badge: "Ingestion",
  },
  {
    phase: "02",
    title: "Isolated Ephemeral Sandboxes",
    shortTitle: "Docker Sandboxes",
    href: "/features/sandbox",
    icon: Terminal,
    badge: "Runtime",
  },
  {
    phase: "03",
    title: "Autonomous AI Remediation",
    shortTitle: "AI Remediation",
    href: "/features/remediation",
    icon: Sparkles,
    badge: "Repair Loop",
  },
  {
    phase: "04",
    title: "Cryptographic Gatekeeper",
    shortTitle: "Gatekeeper & Ingress",
    href: "/features/gatekeeper",
    icon: ShieldCheck,
    badge: "Traefik Lock",
  },
];

export default function FeaturesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100 flex flex-col">
      <PublicNavbar />

      <div className="mx-auto flex-1 w-full max-w-[1440px] px-4 sm:px-6 lg:px-8 py-6">
        {/* Top Pipeline Architecture Stepper Bar */}
        <div className="mb-6 rounded-xl border border-zinc-800 bg-[#121215] p-3 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 px-2">
              <span className="flex h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
                Autonomous Execution Pipeline
              </span>
            </div>

            {/* Stepper Tabs */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              {featureNavItems.map((item, idx) => {
                const isActive = pathname === item.href;
                const Icon = item.icon;

                return (
                  <React.Fragment key={item.href}>
                    {idx > 0 && (
                      <span className="text-zinc-700 text-xs select-none hidden sm:inline">
                        →
                      </span>
                    )}
                    <Link
                      href={item.href}
                      className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 font-mono text-xs transition-all border ${
                        isActive
                          ? "border-zinc-700 bg-zinc-800 text-white font-semibold shadow-inner"
                          : "border-transparent bg-transparent text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900/60"
                      }`}
                    >
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded font-mono text-[10px] font-bold ${
                          isActive
                            ? "bg-blue-500/20 text-blue-400 border border-blue-500/40"
                            : "bg-zinc-900 text-zinc-500 border border-zinc-800"
                        }`}
                      >
                        {item.phase}
                      </span>
                      <span className="hidden md:inline">{item.shortTitle}</span>
                      <span className="md:hidden">{item.phase}</span>
                    </Link>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        </div>

        {/* Full-Width Split-Screen Workbench Body */}
        <main className="w-full min-w-0">
          {children}
        </main>
      </div>
    </div>
  );
}
