"use client";

import React from "react";
import { CheckCircle2 } from "lucide-react";

export interface WizardStepItem {
  id: 1 | 2 | 3 | 4;
  shortTitle: string;
  subtitle: string;
}

export const WIZARD_STEPS: WizardStepItem[] = [
  {
    id: 1,
    shortTitle: "1. Choose Repo",
    subtitle: "GitHub or Demo source",
  },
  {
    id: 2,
    shortTitle: "2. Branch & Folders",
    subtitle: "Where your code lives",
  },
  {
    id: 3,
    shortTitle: "3. Safety",
    subtitle: "Sign-off before going live",
  },
  {
    id: 4,
    shortTitle: "4. Review & Launch",
    subtitle: "Confirm & start scan",
  },
];

interface WizardStepperProps {
  step: 1 | 2 | 3 | 4;
  canContinueStep1: boolean;
  /** Step 2 is valid; steps 3 and 4 can't be reached until it is. */
  canContinueStep2?: boolean;
  onSelectStep: (step: 1 | 2 | 3 | 4) => void;
}

export default function WizardStepper({
  step,
  canContinueStep1,
  canContinueStep2 = true,
  onSelectStep,
}: WizardStepperProps) {
  const currentMeta = WIZARD_STEPS[step - 1];
  const pct = (step / 4) * 100;
  const circumference = 2 * Math.PI * 15;
  const dashOffset = circumference - (pct / 100) * circumference;

  const canReach = (target: 1 | 2 | 3 | 4) =>
    target <= step || (canContinueStep1 && (target === 2 || canContinueStep2));

  return (
    <div className="mt-5">
      {/* Compact Mobile Step Header with Animated SVG Circular Ring */}
      <div className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-surface p-3.5 sm:hidden">
        <div className="flex items-center gap-3">
          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center">
            <svg viewBox="0 0 38 38" className="h-10 w-10 -rotate-90">
              <circle
                cx="19"
                cy="19"
                r="15"
                fill="none"
                stroke="#27272a"
                strokeWidth="3.2"
              />
              <circle
                cx="19"
                cy="19"
                r="15"
                fill="none"
                stroke="#34d399"
                strokeWidth="3.2"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
                className="transition-[color,background-color,border-color,opacity,transform,box-shadow] duration-500 ease-out"
              />
            </svg>
            <span className="absolute font-mono text-[11px] font-bold text-zinc-100">
              {step}/4
            </span>
          </div>
          <div>
            <div className="text-xs font-semibold text-zinc-100">
              {currentMeta.shortTitle}
            </div>
            <div className="text-[11px] text-zinc-400">
              {currentMeta.subtitle}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {WIZARD_STEPS.map((s) => {
            const reachable = canReach(s.id);
            return (
              <button
                key={s.id}
                type="button"
                disabled={!reachable}
                aria-label={`Go to ${s.shortTitle}`}
                onClick={() => reachable && onSelectStep(s.id)}
                className={`h-2.5 rounded-full transition-[color,background-color,border-color,opacity,transform,box-shadow] ${
                  step === s.id
                    ? "w-6 bg-emerald-400"
                    : step > s.id
                      ? "w-2.5 bg-emerald-500/60"
                      : "w-2.5 bg-zinc-700"
                }`}
              />
            );
          })}
        </div>
      </div>

      {/* Tablet & Desktop 4-Step Connected Stepper */}
      <div className="hidden grid-cols-4 gap-2 sm:grid">
        {WIZARD_STEPS.map((s) => {
          const isCompleted = step > s.id;
          const isCurrent = step === s.id;
          const reachable = canReach(s.id);
          return (
            <button
              key={s.id}
              type="button"
              disabled={!reachable}
              onClick={() => reachable && onSelectStep(s.id)}
              className={`flex flex-col justify-between rounded-xl border px-3.5 py-2.5 text-left transition-[color,background-color,border-color,opacity,transform,box-shadow] ${
                isCurrent
                  ? "border-emerald-500/50 bg-emerald-500/[0.08] text-zinc-50"
                  : isCompleted
                    ? "border-zinc-800 bg-surface text-emerald-400 hover:border-zinc-700 cursor-pointer"
                    : reachable
                      ? "border-zinc-800/80 bg-sunken text-zinc-400 hover:border-zinc-700 cursor-pointer"
                      : "border-zinc-800/60 bg-canvas text-zinc-600 cursor-not-allowed"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold">
                  {s.shortTitle}
                </span>
                {isCompleted && (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                )}
              </div>
              <span className="mt-0.5 truncate text-[11px] text-zinc-400">
                {s.subtitle}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
