import Link from "next/link";
import { Database, KeyRound, Sparkles } from "lucide-react";
import { canSecretsHelp, missingModuleName } from "@/lib/deployment/failureKind";

/**
 * After a failed run: one other thing to try besides the hero's Retry.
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
    <div data-testid="failure-next-steps" className="space-y-2 px-1">
      {packageName && (
        <p data-testid="missing-module-hint" className="text-xs text-zinc-300">
          Your app imports <code className="font-mono text-zinc-100">{packageName}</code>, but it
          isn&apos;t installed. Add it to your dependencies (for example requirements.txt or
          package.json), push the change, then retry.
        </p>
      )}
      {/* One other thing to try: the most likely fix for this failure. */}
      {onFixDatabase ? (
        <button
          type="button"
          data-testid="action-fix-database"
          onClick={onFixDatabase}
          className={linkClass}
        >
          <Database className="h-3.5 w-3.5" />
          <span>Fix database</span>
        </button>
      ) : secretsMayHelp ? (
        <Link href={`/projects/${projectId}/settings`} data-testid="action-edit-secrets" className={linkClass}>
          <KeyRound className="h-3.5 w-3.5" />
          <span>Edit secrets</span>
        </Link>
      ) : (
        <Link href={`/projects/${projectId}/fixes`} data-testid="action-see-ai-fix" className={linkClass}>
          <Sparkles className="h-3.5 w-3.5" />
          <span>See the AI fix</span>
        </Link>
      )}
    </div>
  );
}

const linkClass =
  "inline-flex items-center gap-1.5 text-xs text-indigo-300 underline underline-offset-4 hover:text-indigo-200 cursor-pointer";
