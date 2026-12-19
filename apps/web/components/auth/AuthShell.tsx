"use client";

import React from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Eye, EyeOff } from "lucide-react";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";
import { AuthBrandPanel } from "./AuthBrandPanel";
import { cn } from "@/lib/utils";

interface AuthShellProps {
  title: string;
  description?: React.ReactNode;
  /** Shown under the card, e.g. "Don't have an account? Sign up". */
  footer?: React.ReactNode;
  /** Switches the logo into its loading animation while a request is in flight. */
  busy?: boolean;
  children: React.ReactNode;
}

/** Frame shared by every auth screen: centered form, plus an animated brand panel from `lg` up. */
export function AuthShell({ title, description, footer, busy = false, children }: AuthShellProps) {
  return (
    <div className="min-h-screen bg-canvas text-zinc-100 lg:grid lg:grid-cols-2">
      <main
        id="main-content"
        className="flex min-h-screen flex-col items-center px-5 py-10 sm:py-16 lg:justify-center"
      >
        <Link
          href="/"
          aria-label="AgentCloud home"
          className="group mb-10 inline-flex items-center gap-2.5 rounded-md text-zinc-100"
        >
          <AgentCloudLogo size={28} animation={busy ? "loading" : "hover"} />
          <span className="font-heading text-[15px] font-semibold">AgentCloud</span>
        </Link>

        <div className="w-full max-w-[400px]">
          <div className="rounded-xl border border-line bg-surface p-6 sm:p-8">
            <h1 className="font-heading text-h3 font-semibold text-zinc-50">{title}</h1>
            {description && (
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">{description}</p>
            )}
            <div className="mt-6">{children}</div>
          </div>

          {footer && <div className="mt-6 text-center text-sm text-zinc-500">{footer}</div>}

          <p className="mt-8 text-center text-xs leading-relaxed text-zinc-600">
            By continuing, you agree to the{" "}
            <Link href="/legal" className="text-zinc-400 underline-offset-2 hover:text-zinc-200 hover:underline">
              terms and privacy policy
            </Link>
            .
          </p>
        </div>
      </main>
      <AuthBrandPanel className="hidden lg:flex" />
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
        "flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm",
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
      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-zinc-500 transition-colors duration-150 hover:bg-elevated hover:text-zinc-200"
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
