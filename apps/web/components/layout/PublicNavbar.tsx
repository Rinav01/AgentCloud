"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight } from "lucide-react";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";

export default function PublicNavbar() {
  const pathname = usePathname();

  return (
    <header className="sticky top-0 z-40 h-14 w-full border-b border-zinc-800 bg-[#09090b]/90 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        {/* Brand */}
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="group flex items-center gap-2.5 font-semibold tracking-tight text-zinc-100 transition-colors hover:text-white"
          >
            <AgentCloudLogo size={28} animation="ambient" />
            <span className="text-sm font-semibold tracking-tight">
              AgentCloud
            </span>
          </Link>

          <nav className="hidden items-center gap-1 md:flex">
            <Link
              href="/services"
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                pathname === "/services"
                  ? "text-zinc-100 font-semibold"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              Services Map
            </Link>
            <Link
              href="/features/scanner"
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                pathname?.startsWith("/features")
                  ? "text-zinc-100 font-semibold"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              Pipeline Specs
            </Link>
            <Link
              href="/features"
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                pathname === "/features"
                  ? "text-zinc-100 font-semibold"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              Features
            </Link>
            <Link
              href="/docs"
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                pathname === "/docs"
                  ? "text-zinc-100 font-semibold"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              Docs
            </Link>
            <Link
              href="/status"
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                pathname === "/status"
                  ? "text-zinc-100 font-semibold"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              Status
            </Link>
            <Link
              href="/about"
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                pathname === "/about"
                  ? "text-zinc-100 font-semibold"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              About Team
            </Link>
          </nav>
        </div>

        {/* Auth CTAs */}
        <div className="flex items-center gap-3">
          <Link
            href="/login"
            className="rounded-md px-3.5 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:text-white"
          >
            Sign In
          </Link>
          <Link
            href="/signup"
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-zinc-100 px-3.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white"
          >
            <span>Get Started</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    </header>
  );
}

