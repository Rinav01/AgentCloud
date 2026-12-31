"use client";

import { Check } from "lucide-react";

export interface StepLineItem {
  id: number;
  label: string;
  status: "done" | "current" | "upcoming";
  /** Finished (or already reached) steps can be opened again. */
  reachable: boolean;
  /** A finished step that is open for a look back. */
  viewing?: boolean;
}

/** One slim line naming the steps of a journey: where you are, and what is already done. */
export default function StepLine({
  steps,
  label,
  onSelect,
}: {
  steps: StepLineItem[];
  label: string;
  onSelect: (id: number) => void;
}) {
  return (
    <nav aria-label={label}>
      <ol className="flex items-center gap-1 sm:gap-2">
        {steps.map((step, index) => (
          <li key={step.id} className={`flex items-center gap-1 sm:gap-2 ${index ? "flex-1" : ""}`}>
            {index > 0 && (
              <span
                aria-hidden="true"
                className={`h-px min-w-1 flex-1 sm:min-w-3 ${step.status === "upcoming" ? "bg-line" : "bg-brand/50"}`}
              />
            )}
            <button
              type="button"
              disabled={!step.reachable}
              aria-current={step.status === "current" ? "step" : undefined}
              onClick={() => onSelect(step.id)}
              className="group flex items-center gap-2 rounded-md py-1 text-xs transition-transform duration-150 enabled:cursor-pointer enabled:active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60"
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border tabular-nums ${
                  step.status === "current"
                    ? "border-brand bg-brand text-white"
                    : step.status === "done"
                      ? "border-brand/50 bg-brand/15 text-indigo-200"
                      : "border-line text-zinc-500"
                } ${step.viewing ? "ring-2 ring-brand ring-offset-2 ring-offset-canvas" : ""}`}
              >
                {step.status === "done" ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : index + 1}
              </span>
              <span
                className={
                  step.status === "current"
                    ? "whitespace-nowrap font-semibold text-zinc-100"
                    : "sr-only text-zinc-400 transition-colors group-enabled:group-hover:text-zinc-100 sm:not-sr-only"
                }
              >
                {step.label}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
