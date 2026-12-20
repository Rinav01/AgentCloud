"use client";

import React from "react";
import Link from "next/link";
import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff } from "lucide-react";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";
import { CONTAINER } from "@/components/marketing/Section";
import { AuthBrandPanel } from "./AuthBrandPanel";
import { cn } from "@/lib/utils";

/** Square corners for `Input` on auth screens, matching the pixel buttons. */
export const AUTH_INPUT_CLASS = "rounded-[2px]";

interface AuthShellProps {
  title: string;
  /** Trailing phrase of the title, rendered with the marketing brand gradient. */
  highlight?: string;
  description?: React.ReactNode;
  /** Shown under the card, e.g. "Don't have an account? Sign up". */
  footer?: React.ReactNode;
  /** Switches the logo into its loading animation while a request is in flight. */
  busy?: boolean;
  children: React.ReactNode;
}

/**
 * Frame shared by every auth screen (Persuade mode): the landing page's grid backdrop and top bar,
 * a dashed retro form card, and an animated product panel from `lg` up.
 */
export function AuthShell({ title, highlight, description, footer, busy = false, children }: AuthShellProps) {
  return (
    <div className="relative min-h-screen bg-canvas text-zinc-100 selection:bg-brand/40 selection:text-white">
      {/* Same architectural grid as the landing page, plus a faint glow behind the form */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#18181b_1px,transparent_1px),linear-gradient(to_bottom,#18181b_1px,transparent_1px)] bg-[size:5rem_5rem] opacity-25 [mask-image:radial-gradient(ellipse_75%_65%_at_50%_0%,#000_65%,transparent_100%)]" />
        <div className="absolute left-1/2 top-[38%] h-[560px] w-[560px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(99,102,241,0.10),transparent)] lg:left-[30%]" />
      </div>

      <header className="relative z-10">
        <div className={cn(CONTAINER, "flex h-14 items-center justify-between")}>
          <Link
            href="/"
            aria-label="AgentCloud home"
            className="group flex items-center gap-2.5 rounded-md text-zinc-100"
          >
            <AgentCloudLogo size={26} animation={busy ? "loading" : "hover"} />
            <span className="font-heading text-[15px] font-semibold">AgentCloud</span>
          </Link>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-zinc-400 transition-colors duration-150 hover:text-zinc-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to home
          </Link>
        </div>
      </header>

      <div className="relative z-10 mx-auto grid w-full max-w-6xl items-center gap-12 px-5 pb-16 pt-6 sm:px-8 sm:pt-12 lg:min-h-[calc(100vh-3.5rem)] lg:grid-cols-12 lg:gap-16 lg:py-10">
        <main id="main-content" className="w-full lg:col-span-5">
          <div className="mx-auto w-full max-w-[420px] lg:mx-0">
            <div className="corner-tick relative overflow-hidden rounded-2xl border border-dashed border-white/15 bg-surface/90 p-6 shadow-[0_24px_80px_-24px_rgba(0,0,0,0.7)] backdrop-blur-[2px] sm:p-8">
              <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-px overflow-hidden">
                <span className="ac-term-sheen block h-full w-1/3 bg-gradient-to-r from-transparent via-indigo-400/35 to-transparent" />
              </span>
              <h1 className="font-display display-tune text-h2 text-zinc-50 text-balance sm:text-h1">
                {title}
                {highlight && (
                  <>
                    {" "}
                    <span className="text-brand-gradient">{highlight}</span>
                  </>
                )}
              </h1>
              {description && (
                <p className="mt-3 text-sm leading-relaxed text-zinc-400 text-pretty">{description}</p>
              )}
              <div className="mt-7">{children}</div>
            </div>

            {footer && <div className="mt-6 text-center text-sm text-zinc-500 lg:text-left">{footer}</div>}

            <p className="mt-4 text-center text-xs leading-relaxed text-zinc-600 lg:text-left">
              By continuing, you agree to the{" "}
              <Link href="/legal" className="text-zinc-400 underline-offset-2 hover:text-zinc-200 hover:underline">
                terms and privacy policy
              </Link>
              .
            </p>
          </div>
        </main>
        <AuthBrandPanel className="hidden lg:col-span-7 lg:flex" />
      </div>
    </div>
  );
}

/** Inline form-level status message. */
export function AuthAlert({
  tone,
  children,
  className,
}: {
  tone: "error" | "success";
  children: React.ReactNode;
  className?: string;
}) {
  const Icon = tone === "error" ? AlertCircle : CheckCircle2;
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2.5 rounded-[2px] border px-3 py-2.5 text-sm",
        tone === "error"
          ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
          : "border-emerald-500/30 bg-emerald-500/10 text-emerald-200",
        className
      )}
    >
      <Icon
        className={cn(
          "mt-0.5 h-4 w-4 shrink-0",
          tone === "error" ? "text-rose-400" : "text-emerald-400"
        )}
        aria-hidden="true"
      />
      <span>{children}</span>
    </div>
  );
}

/** Icon button for the Input rightSlot that toggles password visibility. */
export function PasswordToggle({ shown, onToggle }: { shown: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={shown ? "Hide password" : "Show password"}
      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-[2px] text-zinc-500 transition-colors duration-150 hover:bg-elevated hover:text-zinc-200"
    >
      {shown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
    </button>
  );
}

/** Text link styled for auth footers. */
export function AuthLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="font-medium text-zinc-200 underline-offset-4 transition-colors duration-150 hover:text-white hover:underline"
    >
      {children}
    </Link>
  );
}

/** "or" divider between the GitHub button and the email form. */
export function AuthDivider({ label = "or" }: { label?: string }) {
  return (
    <div className="flex items-center gap-3" aria-hidden="true">
      <span className="flex-1 border-t border-dashed border-white/10" />
      <span className="font-pixel text-[11px] uppercase leading-none tracking-[0.04em] text-zinc-500">{label}</span>
      <span className="flex-1 border-t border-dashed border-white/10" />
    </div>
  );
}
