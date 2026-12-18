"use client";

import { useEffect, useState } from "react";
import { Eye, LogOut } from "lucide-react";
import { adminApi } from "@/lib/api/adminApi";
import {
  clearActiveImpersonation,
  getActiveImpersonation,
  IMPERSONATE_CHANGE_EVENT,
  type ImpersonationState,
} from "@/lib/impersonate";

export default function ImpersonateBanner() {
  const [state, setState] = useState<ImpersonationState | null>(null);
  const [nowMs, setNowMs] = useState<number>(0);
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    const sync = () => {
      setState(getActiveImpersonation());
      setNowMs(Date.now());
    };
    const t = setTimeout(sync, 0);
    window.addEventListener(IMPERSONATE_CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      sync();
    }, 15000);
    return () => {
      clearTimeout(t);
      clearInterval(interval);
      window.removeEventListener(IMPERSONATE_CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  if (!state) return null;

  const remainingMs = nowMs > 0 ? Math.max(0, Date.parse(state.expiresAt) - nowMs) : 0;
  const remainingMin = Math.max(1, Math.ceil(remainingMs / 60000));

  const handleExit = async () => {
    setExiting(true);
    try {
      await adminApi.stopImpersonation(state.targetUserId);
    } catch {
      // Clear local support view state even if network call fails
    } finally {
      clearActiveImpersonation();
      setState(null);
      setExiting(false);
    }
  };

  return (
    <div
      role="region"
      aria-label="Read-only support view banner"
      className="sticky top-0 z-50 border-b border-amber-400/40 bg-amber-950/95 px-4 py-2 text-xs text-amber-100 backdrop-blur"
    >
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Eye className="h-4 w-4 shrink-0 text-amber-300" />
          <span>
            Viewing as <strong>{state.targetUsername}</strong> ({state.targetEmail}) &mdash;{" "}
            <span className="font-mono text-amber-200">READ-ONLY SUPPORT MODE</span>
          </span>
          <span className="hidden font-mono text-[11px] text-amber-300/80 sm:inline">
            &middot; {remainingMin}m left
          </span>
        </div>
        <button
          type="button"
          onClick={handleExit}
          disabled={exiting}
          className="inline-flex items-center gap-1.5 rounded-md border border-amber-400/40 bg-amber-500/20 px-2.5 py-1 font-mono text-[11px] font-semibold text-amber-50 hover:bg-amber-500/30 disabled:opacity-50 cursor-pointer"
        >
          <LogOut className="h-3 w-3" />
          <span>{exiting ? "Exiting..." : "Exit support view"}</span>
        </button>
      </div>
    </div>
  );
}
