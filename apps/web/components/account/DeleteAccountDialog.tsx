"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { ModalSurface } from "@/lib/motion-engine";
import { accountApi, type AccountApp, type DeletionPreview } from "@/lib/api/accountApi";

interface DeleteAccountDialogProps {
  username: string;
  onClose: () => void;
  onDeleted: () => void;
}

const messageOf = (err: unknown) =>
  err instanceof Error ? err.message : "Something went wrong. Your account was not deleted.";

function AppList({ apps }: { apps: AccountApp[] }) {
  return (
    <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto rounded-lg border border-zinc-800 bg-canvas p-2.5">
      {apps.map((app) => (
        <li key={app.id} className="text-zinc-200">
          {app.name}
          {app.has_database && <span className="text-rose-300"> and its database</span>}
        </li>
      ))}
    </ul>
  );
}

export default function DeleteAccountDialog({ username, onClose, onDeleted }: DeleteAccountDialogProps) {
  const [preview, setPreview] = useState<DeletionPreview | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  // Loaded again after a failed attempt: some apps may be gone, or new ones may have appeared.
  useEffect(() => {
    let active = true;
    accountApi
      .deletionPreview()
      .then((p) => active && setPreview(p))
      .catch((err: unknown) => active && setError(messageOf(err)));
    return () => {
      active = false;
    };
  }, [attempt]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const withPassword = preview?.confirm_with === "password";

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!preview) return;
    setBusy(true);
    setError("");
    try {
      await accountApi.deleteAccount({
        [withPassword ? "password" : "username"]: typed,
        app_ids: preview.apps.map((a) => a.id),
      });
      onDeleted();
    } catch (err: unknown) {
      setError(messageOf(err));
      setAttempt((n) => n + 1);
      setBusy(false);
    }
  }

  return (
    <ModalSurface
      isOpen
      onBackdropClick={() => !busy && onClose()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-account-title"
      backdropClassName="fixed inset-0 z-50 flex justify-center bg-black/80 p-4"
      panelClassName="w-full max-w-md overflow-hidden rounded-2xl border border-zinc-700 bg-raised shadow-2xl"
    >
      <form onSubmit={handleSubmit}>
        <h3
          id="delete-account-title"
          className="flex items-center gap-2.5 border-b border-zinc-800 px-5 py-4 font-heading text-sm font-semibold text-zinc-100"
        >
          <AlertTriangle className="h-4 w-4 text-rose-400" />
          Delete your account?
        </h3>

        <div className="space-y-3 px-5 py-4 text-xs leading-relaxed text-zinc-400">
          <p>This can&apos;t be undone. Download your data first if you want to keep a copy.</p>
          {!preview && !error && <p>Checking your apps...</p>}
          {preview && (
            <>
              {preview.apps.length > 0 ? (
                <div>
                  <p className="font-semibold text-rose-300">These go offline and are deleted:</p>
                  <AppList apps={preview.apps} />
                </div>
              ) : (
                <p>You have no apps that would be deleted.</p>
              )}
              {preview.shared_apps.length > 0 && (
                <div>
                  <p className="font-semibold text-zinc-300">These stay online, because teammates use them too:</p>
                  <AppList apps={preview.shared_apps} />
                </div>
              )}
              {preview.blocked_reason ? (
                <p role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-200">
                  {preview.blocked_reason}
                </p>
              ) : (
                <div className="space-y-1.5">
                  <label htmlFor="delete-account-confirm" className="block text-zinc-300">
                    {withPassword ? "Your password" : `Type your username (${username}) to confirm`}
                  </label>
                  <input
                    id="delete-account-confirm"
                    type={withPassword ? "password" : "text"}
                    autoComplete={withPassword ? "current-password" : "off"}
                    autoFocus
                    value={typed}
                    disabled={busy}
                    onChange={(e) => setTyped(e.target.value)}
                    className="h-9 w-full rounded-lg border border-zinc-700 bg-canvas px-3 text-zinc-100 outline-none focus:border-rose-500/50"
                  />
                </div>
              )}
            </>
          )}
          {error && (
            <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-300">
              {error}
            </p>
          )}
          {busy && <p role="status">Removing your apps. This can take a few minutes; keep this page open.</p>}
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-zinc-800 bg-surface px-5 py-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="inline-flex min-h-9 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 px-3.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white disabled:opacity-50 cursor-pointer"
          >
            Keep my account
          </button>
          <button
            type="submit"
            disabled={busy || !preview || Boolean(preview.blocked_reason) || !typed.trim()}
            className="inline-flex min-h-9 items-center justify-center gap-2 rounded-lg bg-rose-500 px-4 text-xs font-semibold text-white transition-colors hover:bg-rose-400 disabled:opacity-50 cursor-pointer"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Delete my account
          </button>
        </div>
      </form>
    </ModalSurface>
  );
}
