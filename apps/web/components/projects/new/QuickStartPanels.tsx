"use client";

import { CheckCircle2, Layers, Server } from "lucide-react";

export function ArchitectureSelectorCard({
  archMode,
  onChangeMode,
}: {
  archMode: "MONO" | "DUAL";
  onChangeMode: (mode: "MONO" | "DUAL") => void;
}) {
  return (
    <div className="rounded-2xl border border-zinc-800 bg-[#121215] p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">
            Repository Layout
          </h2>
          <p className="text-xs text-zinc-400">
            Deploy a single repository (or monorepo) or pair separate backend and frontend repos.
          </p>
        </div>
        <span className="rounded-md border border-zinc-800 bg-zinc-950 px-2 py-0.5 font-mono text-[10px] text-zinc-400">
          {archMode === "MONO" ? "Single / Monorepo" : "Dual-Repo Bridge"}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => onChangeMode("MONO")}
          className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
            archMode === "MONO"
              ? "border-emerald-500/60 bg-emerald-500/[0.07] text-zinc-100"
              : "border-zinc-800 bg-[#09090b] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
          }`}
        >
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-200">
            <Layers className="h-4 w-4 text-emerald-400" />
          </div>
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
              <span>Single or Monorepo</span>
              {archMode === "MONO" && (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              )}
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
              One repository containing your service or backend + frontend folders.
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onChangeMode("DUAL")}
          className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
            archMode === "DUAL"
              ? "border-emerald-500/60 bg-emerald-500/[0.07] text-zinc-100"
              : "border-zinc-800 bg-[#09090b] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
          }`}
        >
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-200">
            <Server className="h-4 w-4 text-blue-400" />
          </div>
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
              <span>Dual Repositories</span>
              {archMode === "DUAL" && (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              )}
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
              Pair separate Backend API + Frontend UI repos over one private network.
            </p>
          </div>
        </button>
      </div>
    </div>
  );
}
