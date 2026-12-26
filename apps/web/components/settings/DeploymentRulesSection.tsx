import { GitBranch, ShieldCheck } from "lucide-react";

/** Deployment rules: read-only. These were toggles that never saved anything. */
export default function DeploymentRulesSection({
  requiresManualApproval,
}: {
  requiresManualApproval?: boolean | null;
}) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-surface p-5" data-testid="deployment-rules">
      <h3 className="text-sm font-semibold text-zinc-100">Deployment rules</h3>
      <dl className="mt-3 space-y-2 text-xs">
        <div className="flex items-start justify-between gap-3">
          <dt className="flex items-center gap-2 text-zinc-300">
            <ShieldCheck className="h-4 w-4 text-indigo-400" aria-hidden />
            Manual sign-off before going live
          </dt>
          <dd className="font-medium text-zinc-100">
            {requiresManualApproval == null
              ? "Not reported"
              : requiresManualApproval
                ? "On"
                : "Off"}
          </dd>
        </div>
        <div className="flex items-start justify-between gap-3">
          <dt className="flex items-center gap-2 text-zinc-300">
            <GitBranch className="h-4 w-4 text-zinc-400" aria-hidden />
            Deploy automatically on every push
          </dt>
          <dd className="font-medium text-zinc-400">Not available yet</dd>
        </div>
      </dl>
      <p className="mt-3 text-xs text-zinc-400">
        Sign-off is chosen when you create a deployment and can&apos;t be changed here yet.
      </p>
    </div>
  );
}
