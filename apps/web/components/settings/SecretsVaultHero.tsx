"use client";

import { ShieldCheck } from "lucide-react";
import DeploymentStageCanvas from "@/components/deployment/DeploymentStageCanvas";
import type { DeploymentState } from "@/lib/api/types";

/**
 * Settings header: what this page is for, in one line. The vault picture appears only
 * while secrets are missing, where its "N needed" count says something the text doesn't.
 */
export default function SecretsVaultHero({
  state,
  missingSecretsCount,
}: {
  state?: DeploymentState;
  missingSecretsCount: number;
}) {
  const showVault = missingSecretsCount > 0;
  return (
    <div
      data-testid="secrets-vault-hero"
      className={`grid grid-cols-1 items-center gap-5 rounded-2xl border border-zinc-800 bg-surface p-4 sm:p-5 ${showVault ? "lg:grid-cols-12" : ""}`}
    >
      <div className={`space-y-1.5 ${showVault ? "lg:col-span-7" : ""}`}>
        <h2 className="flex items-center gap-2 font-heading text-lg font-bold tracking-tight text-zinc-50">
          <ShieldCheck className="h-4 w-4 text-indigo-400" aria-hidden="true" />
          Secrets &amp; settings
        </h2>
        <p className="text-xs leading-relaxed text-zinc-400">
          Your app&apos;s own variables, such as database URLs or API keys. They&apos;re stored encrypted and
          never shown again after you save them.
        </p>
      </div>

      {showVault && (
        <div className="lg:col-span-5">
          <DeploymentStageCanvas scene="secrets-vault" state={state} missingSecretsCount={missingSecretsCount} />
        </div>
      )}
    </div>
  );
}
