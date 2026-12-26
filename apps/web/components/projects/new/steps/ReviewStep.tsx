"use client";

import { AlertCircle, ArrowLeft, ArrowRight, ShieldCheck } from "lucide-react";
import type { WizardStepProps } from "./types";

/**
 * Step 3: everything chosen, the sign-off choice, what happens next, and the button
 * that starts the deployment. (Sign-off had a step of its own until declutter D7.)
 */
export default function ReviewStep({
  state,
  view,
  dispatch,
  isSubmitting,
  submitError,
  onSubmit,
}: WizardStepProps & {
  isSubmitting: boolean;
  submitError: string;
  onSubmit: () => void;
}) {
  const { archMode, branch, frontendBranch, backendDir, rootDir, frontendDir, requireManualGate } = state;
  const { targetRepo, targetFrontendRepo, derivedProjectName } = view;
  return (
    <div className="space-y-4 rounded-2xl border border-zinc-800 bg-surface p-4 sm:p-6">
      <div className="border-b border-zinc-800 pb-3">
        <h2 className="text-sm font-semibold text-zinc-100">
          Ready to Launch Deployment
        </h2>
        <p className="mt-0.5 text-xs text-zinc-400">
          Confirm your settings below. Clicking launch starts static readiness scanning and isolated sandbox verification immediately.
        </p>
      </div>

      <div className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800 bg-canvas text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <span className="text-zinc-400">Project Name</span>
          <span className="font-semibold text-zinc-100">
            {derivedProjectName || "Not selected"}
            <span className="ml-1.5 font-normal text-zinc-400">(from the repository)</span>
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <span className="text-zinc-400">Repository Layout</span>
          <span className="font-mono text-zinc-200">
            {archMode === "DUAL"
              ? "Dual Repositories (Backend + Frontend)"
              : "Single / Monorepo"}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <span className="text-zinc-400">
            {archMode === "DUAL"
              ? "Backend Repository"
              : "Source Repository"}
          </span>
          <div className="flex items-center gap-3">
            <span className="break-all font-mono text-zinc-100">
              {targetRepo || "Not selected"}
            </span>
            <button
              type="button"
              onClick={() => dispatch({ type: "goToStep", step: 1 })}
              className="font-mono text-xs text-zinc-400 underline hover:text-white cursor-pointer"
            >
              Change
            </button>
          </div>
        </div>
        {archMode === "DUAL" && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <span className="text-zinc-400">Frontend Repository</span>
            <span className="break-all font-mono text-zinc-200">
              {targetFrontendRepo || "Not selected"} ({frontendBranch})
            </span>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <span className="text-zinc-400">Branch &amp; Path</span>
          <span className="font-mono text-zinc-200">
            {branch} (
            {archMode === "DUAL" ? "./" : backendDir || rootDir})
            {archMode === "MONO" && frontendDir
              ? ` · UI: ${frontendDir}`
              : ""}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <span className="text-zinc-400">Stack</span>
          <span className="text-zinc-200">Detected automatically during the scan</span>
        </div>
      </div>

      <label
        data-testid="review-signoff-toggle"
        className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-zinc-800 bg-canvas p-4"
      >
        <span className="flex items-start gap-2.5 text-xs">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" aria-hidden="true" />
          <span>
            <strong className="block font-semibold text-zinc-200">Ask me to approve before it goes live</strong>
            <span className="mt-0.5 block leading-relaxed text-zinc-400">
              AgentCloud pauses after the sandbox tests so you can review any AI changes and approve this exact
              build. Turn it off to go live as soon as the tests pass.
            </span>
          </span>
        </span>
        <input
          type="checkbox"
          checked={requireManualGate}
          onChange={(e) => dispatch({ type: "set", field: "requireManualGate", value: e.target.checked })}
          className="mt-1 h-4 w-4 shrink-0 accent-emerald-400"
        />
      </label>

      {/* Plain-language What Happens Next Summary */}
      <div className="rounded-xl border border-indigo-500/25 bg-indigo-950/15 p-3.5 text-xs text-zinc-300">
        <p className="font-mono text-xs font-semibold uppercase tracking-wider text-indigo-300">
          What happens when you click Start deployment
        </p>
        <ol className="mt-2 grid grid-cols-1 gap-1.5 text-xs text-zinc-300 sm:grid-cols-2">
          <li>1. AgentCloud copies your repository and works out how to run it</li>
          <li>2. It builds and tests your app in a safe, isolated space</li>
          <li>3. It asks for any settings your app needs (you can skip the database)</li>
          <li>
            {requireManualGate
              ? "4. It waits for you to approve before going live"
              : "4. It goes live as soon as the tests pass"}
          </li>
        </ol>
      </div>

      {submitError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-950/20 p-3 text-xs text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden />
          <span>{submitError}</span>
        </div>
      )}

      <div className="flex flex-col-reverse gap-2.5 border-t border-zinc-800 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          onClick={() => dispatch({ type: "goToStep", step: 2 })}
          className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3.5 text-xs text-zinc-300 transition-colors hover:text-white cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back</span>
        </button>
        <button
          type="button"
          disabled={isSubmitting}
          onClick={onSubmit}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-indigo-500 px-5 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition-[color,background-color,transform] duration-150 hover:bg-indigo-400 active:scale-[0.97] disabled:opacity-50 cursor-pointer"
        >
          <span>
            {isSubmitting ? "Starting…" : "Start deployment"}
          </span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
