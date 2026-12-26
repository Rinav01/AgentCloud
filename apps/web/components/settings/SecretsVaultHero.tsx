"use client";

import { ArrowRight, Rocket, ShieldCheck } from "lucide-react";
import DeploymentStageCanvas from "@/components/deployment/DeploymentStageCanvas";
import type { DeploymentState } from "@/lib/api/types";

/** Settings header card: what this page is for, the one way onwards, and the vault illustration. */
export default function SecretsVaultHero({
  state,
  routing,
  onContinue,
  missingSecretsCount,
}: {
  state?: DeploymentState;
  routing: boolean;
  onContinue: () => void;
  missingSecretsCount: number;
}) {
  const isLive = state === "RUNNING" || state === "LIVE";
  return (
    <div className="grid grid-cols-1 items-center gap-5 rounded-2xl border border-zinc-800 bg-surface p-4 sm:p-6 lg:grid-cols-12">
      <div className="space-y-3 lg:col-span-7">
        <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/35 bg-indigo-500/10 px-3 py-1 font-mono text-xs font-semibold text-indigo-300">
          <ShieldCheck className="h-3.5 w-3.5 text-indigo-400" />
          <span>ENCRYPTED SECRETS</span>
        </div>
        <h2 className="font-heading text-lg font-bold tracking-tight text-zinc-50 sm:text-xl">
          {isLive
            ? "Application secrets synced & live in production"
            : "Manage your application secrets & project rules"}
        </h2>
        <p className="text-xs leading-relaxed text-zinc-400">
          Only user-owned app variables (such as database URLs or third-party API keys) belong here. Internal platform keys are auto-generated, and saved values are strictly masked and never returned in plaintext.
        </p>
        <div className="pt-1">
          <button
            type="button"
            onClick={onContinue}
            disabled={routing}
            className="inline-flex min-h-9 w-full items-center justify-center gap-2 rounded-lg bg-emerald-400 px-4 py-2 text-xs font-semibold text-zinc-950 shadow-md shadow-emerald-500/10 transition-[color,background-color,transform] duration-150 hover:bg-emerald-300 active:scale-[0.97] disabled:opacity-50 sm:w-auto cursor-pointer"
          >
            <Rocket className="h-3.5 w-3.5" />
            <span>
              {routing
                ? "Routing..."
                : isLive
                  ? "View Live Link Confirmation"
                  : "Continue to Deploy Pipeline"}
            </span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="lg:col-span-5">
        <DeploymentStageCanvas scene="secrets-vault" state={state} missingSecretsCount={missingSecretsCount} />
      </div>
    </div>
  );
}
