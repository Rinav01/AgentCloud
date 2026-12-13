import React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import Navbar from "@/components/layout/Navbar";
import { cn } from "@/lib/utils";

export interface PageShellHeader {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  backHref?: string;
  backLabel?: string;
}

export interface PageShellProps {
  children: React.ReactNode;
  header?: PageShellHeader;
  maxWidth?: "wide" | "standard" | "narrow";
  className?: string;
}

const WIDTH_CLASSES = {
  wide: "max-w-[1440px]",
  standard: "max-w-5xl",
  narrow: "max-w-3xl",
};

export function PageShell({
  children,
  header,
  maxWidth = "wide",
  className,
}: PageShellProps) {
  return (
    <main id="main-content" className="min-h-screen bg-[#09090b] text-zinc-100">
      <Navbar />
      <div
        className={cn(
          "mx-auto px-4 py-8 sm:px-6",
          WIDTH_CLASSES[maxWidth],
          className
        )}
      >
        {header && (
          <header className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[#24262f] pb-5">
            <div className="min-w-0">
              {header.backHref && (
                <Link
                  href={header.backHref}
                  className="mb-2 inline-flex items-center gap-1.5 font-mono text-xs text-zinc-400 transition-colors hover:text-zinc-200"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>{header.backLabel || "Back"}</span>
                </Link>
              )}
              {header.eyebrow && (
                <p className="font-mono text-[11px] uppercase tracking-wider text-indigo-300">
                  {header.eyebrow}
                </p>
              )}
              <h1 className="mt-1 font-heading text-xl font-semibold tracking-tight text-zinc-100 sm:text-2xl">
                {header.title}
              </h1>
              {header.subtitle && (
                <p className="mt-1 text-xs text-zinc-400 sm:text-sm">
                  {header.subtitle}
                </p>
              )}
            </div>
            {header.actions && (
              <div className="flex flex-wrap items-center gap-2">
                {header.actions}
              </div>
            )}
          </header>
        )}
        {children}
      </div>
    </main>
  );
}

export default PageShell;
