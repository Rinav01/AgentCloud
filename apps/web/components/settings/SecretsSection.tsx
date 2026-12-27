"use client";

import Link from "next/link";
import SecretsTable, { type SecretRow } from "@/components/settings/SecretsTable";

export interface SecretsFeedback {
  kind: "missing" | "ok" | "error";
  msg: string;
  /** Where to go next. Shown as a link; Settings never navigates by itself. */
  link?: { href: string; label: string };
}

/** The result of the last save or delete, a load failure if any, and the secrets table. */
export default function SecretsSection({
  feedback,
  loadError,
  onRetry,
  rows,
  onSaveSecrets,
  onDeleteSecret,
}: {
  feedback: SecretsFeedback | null;
  loadError: string | null;
  onRetry: () => void;
  rows: SecretRow[];
  onSaveSecrets: (secrets: Record<string, string>) => Promise<void>;
  onDeleteSecret: (key: string) => Promise<void>;
}) {
  const unreadableCount = rows.filter((row) => row.unreadable).length;
  return (
    <>
      {feedback && (
        <div
          role={feedback.kind === "error" ? "alert" : "status"}
          data-testid="secrets-feedback"
          className={`rounded-lg border px-4 py-3 text-xs font-mono ${
            feedback.kind === "missing"
              ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
              : feedback.kind === "error"
              ? "border-rose-500/35 bg-rose-500/10 text-rose-200"
              : "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
          }`}
        >
          <span>{feedback.msg}</span>
          {feedback.link && (
            <Link
              href={feedback.link.href}
              className="ml-2 underline underline-offset-4 hover:text-white"
            >
              {feedback.link.label} →
            </Link>
          )}
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          data-testid="secrets-load-error"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <span>
            Couldn&apos;t load your secrets, so this list may be incomplete. {loadError}
          </span>
          <button
            type="button"
            onClick={onRetry}
            className="rounded-md border border-rose-400/40 px-3 py-1 font-medium hover:bg-rose-500/20 cursor-pointer"
          >
            Try again
          </button>
        </div>
      )}

      {unreadableCount > 0 && (
        <div
          role="alert"
          data-testid="secrets-unreadable"
          className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          {unreadableCount === 1 ? "1 saved secret can't be read." : `${unreadableCount} saved secrets can't be read.`}{" "}
          The platform&apos;s encryption key may have changed. Enter the values again with Replace or Paste .env
          before you redeploy. If your app is running now, it keeps the values it started with.
        </div>
      )}

      {/* Secrets Vault Table */}
      <SecretsTable
        initialSecrets={rows}
        loadFailed={Boolean(loadError)}
        onSaveSecrets={onSaveSecrets}
        onDeleteSecret={onDeleteSecret}
      />
    </>
  );
}
