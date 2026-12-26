import Link from "next/link";
import { Database, KeyRound, Sparkles } from "lucide-react";
import { canSecretsHelp, missingModuleName } from "@/lib/deployment/failureKind";

/**
 * After a failed run: what else can help, beyond the hero's Retry.
 * The error itself is already in the hero; the full AI-fix workspace is on AI Fixes.
 */
export default function FailureNextSteps({
  projectId,
  failureClass,
  error,
  onFixDatabase,
}: {
  projectId: string;
  failureClass?: string | null;
  error?: string | null;
  /** Given only when the failure looks database-related. */
  onFixDatabase?: () => void;
}) {
  const packageName = missingModuleName(error);
  const secretsMayHelp = canSecretsHelp({ failureClass, error });

  return (
    <div
      data-testid="failure-next-steps"
      className="rounded-xl border border-zinc-800 bg-surface p-4 sm:p-5 space-y-3"
    >
      <h3 className="text-sm font-semibold text-zinc-100">What you can try</h3>
      {packageName && (
        <p data-testid="missing-module-hint" className="text-xs text-zinc-300">
          Your app imports <code className="font-mono text-zinc-100">{packageName}</code>, but it
          isn&apos;t installed. Add it to your dependencies (for example requirements.txt or
          package.json), push the change, then retry.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2.5">
        {onFixDatabase && (
          <button
            type="button"
            data-testid="action-fix-database"
            onClick={onFixDatabase}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
          >
            <Database className="h-3.5 w-3.5 text-indigo-300" />
            <span>Fix database</span>
          </button>
        )}
        {secretsMayHelp && (
          <Link
            href={`/projects/${projectId}/settings`}
            data-testid="action-edit-secrets"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
          >
            <KeyRound className="h-3.5 w-3.5 text-amber-300" />
            <span>Edit secrets</span>
          </Link>
        )}
        <Link
          href={`/projects/${projectId}/fixes`}
          data-testid="action-see-ai-fix"
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-indigo-500/40 bg-indigo-500/10 px-3 text-xs font-medium text-indigo-200 hover:bg-indigo-500/20"
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>See the AI fix</span>
        </Link>
      </div>
    </div>
  );
}
