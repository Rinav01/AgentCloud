"use client";

import { ArrowLeft, ArrowRight, ShieldCheck } from "lucide-react";
import type { WizardStepProps } from "./types";

/** Step 3: whether a person approves the build before it goes live. */
export default function SafetyStep({ state, dispatch }: Pick<WizardStepProps, "state" | "dispatch">) {
  return (
    <div className="space-y-4 rounded-2xl border border-zinc-800 bg-surface p-4 sm:p-6">
      <div className="border-b border-zinc-800 pb-3">
        <h2 className="text-sm font-semibold text-zinc-100">
          Launch Safety
        </h2>
        <p className="mt-0.5 text-xs text-zinc-400">
          AgentCloud detects your language, framework and start command automatically when it scans the repository.
        </p>
      </div>

      <div className="rounded-xl border border-zinc-800 bg-canvas p-4">
        <label className="flex cursor-pointer items-start justify-between gap-3">
          <span className="flex items-start gap-2.5 text-xs">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" />
            <span>
              <strong className="block font-semibold text-zinc-200">
                Ask me to approve before it goes live
              </strong>
              <span className="mt-0.5 block leading-relaxed text-zinc-400">
                When enabled, AgentCloud pauses after sandbox verification so you can review any AI changes and approve this exact build before it goes live.
              </span>
            </span>
          </span>
          <input
            type="checkbox"
            checked={state.requireManualGate}
            onChange={(e) => dispatch({ type: "set", field: "requireManualGate", value: e.target.checked })}
            className="mt-1 h-4 w-4 shrink-0 accent-emerald-400"
          />
        </label>
      </div>

      <div className="flex flex-col-reverse gap-2.5 border-t border-zinc-800 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          onClick={() => dispatch({ type: "goToStep", step: 2 })}
          className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3.5 text-xs text-zinc-300 transition-colors hover:text-white cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back</span>
        </button>
        <button
          type="button"
          onClick={() => dispatch({ type: "goToStep", step: 4 })}
          className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-zinc-100 px-5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white cursor-pointer"
        >
          <span>Review Configuration</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
