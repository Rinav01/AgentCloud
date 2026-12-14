"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, LogOut, User } from "lucide-react";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";
import {
  AUTH_CHANGED_EVENT,
  authApi,
  readClientAuthState,
  type ClientAuthState,
} from "@/lib/api/authApi";

const UNAUTHENTICATED_STATE: ClientAuthState = {
  authenticated: false,
  isAdmin: false,
  username: null,
  email: null,
};

export default function PublicNavbar() {
  const pathname = usePathname();
  const [auth, setAuth] = useState<ClientAuthState>(UNAUTHENTICATED_STATE);

  useEffect(() => {
    let active = true;
    const syncAuth = () => {
      if (!active) return;
      setAuth(readClientAuthState());
    };

    Promise.resolve().then(syncAuth);

    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === "agentcloud_session_token" || e.key === "agentcloud_user_profile") {
        syncAuth();
      }
    };

    window.addEventListener(AUTH_CHANGED_EVENT, syncAuth);
    window.addEventListener("storage", onStorage);
    return () => {
      active = false;
      window.removeEventListener(AUTH_CHANGED_EVENT, syncAuth);
      window.removeEventListener("storage", onStorage);
    };
  }, [pathname]);

  const displayIdentity = auth.username || auth.email || "Signed in";

  return (
    <header className="sticky top-0 z-40 h-14 w-full border-b border-zinc-800 bg-[#09090b]">
      <div className="mx-auto flex h-full max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        {/* Brand */}
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="group flex items-center gap-2.5 font-semibold tracking-tight text-zinc-100 transition-colors hover:text-white"
          >
            <AgentCloudLogo size={30} animation="ambient" />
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

        {/* Auth / Workspace CTAs */}
        <div className="flex items-center gap-2.5 sm:gap-3">
          {auth.authenticated ? (
            <>
              <Link
                href="/profile"
                data-testid="public-nav-user"
                title={`Signed in as ${displayIdentity}`}
                className="hidden items-center gap-1.5 rounded-md border border-[#24262f] bg-[#121215] px-2.5 py-1.5 font-mono text-[11px] text-zinc-300 transition-colors hover:border-[#3b3e4c] hover:text-white sm:inline-flex"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                <User className="h-3 w-3 text-zinc-400" />
                <span className="max-w-[140px] truncate">{displayIdentity}</span>
              </Link>
              <Link
                href="/projects"
                data-testid="public-nav-workspace"
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-zinc-100 px-3.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white"
              >
                <span>Open Workspace</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <button
                type="button"
                data-testid="public-nav-signout"
                onClick={() => authApi.logout({ notifyBackend: true })}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-800 bg-[#121215] px-2.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5 text-zinc-400" />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </>
          ) : (
            <>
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
            </>
          )}
        </div>
      </div>
    </header>
  );
}
