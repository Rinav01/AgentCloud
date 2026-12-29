"use client";

import { useEffect, useState } from "react";
import { Brain } from "lucide-react";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { accountApi } from "@/lib/api/accountApi";

const messageOf = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong. Try again.");

export default function AiMemorySection() {
  const [enabled, setEnabled] = useState<boolean | null>(null); // null until we know
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    accountApi
      .aiMemoryEnabled()
      .then((on) => active && setEnabled(on))
      .catch((err: unknown) => active && setError(messageOf(err)));
    return () => {
      active = false;
    };
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (err: unknown) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  const toggle = () =>
    run(async () => {
      await accountApi.setAiMemory(!enabled);
      setEnabled(!enabled);
    });

  const remove = () =>
    run(async () => {
      await accountApi.deleteAiMemory();
      setNotice("Your AI memory was deleted.");
    });

  return (
    <section className="rounded-2xl border border-line bg-surface p-6">
      <div className="flex items-center justify-between gap-3">
        <h3 id="ai-memory-title" className="flex items-center gap-2 font-heading text-base font-semibold text-fg">
          <Brain className="h-4 w-4 text-ai" />
          AI memory
        </h3>
        <button
          type="button"
          role="switch"
          aria-checked={enabled === true}
          aria-labelledby="ai-memory-title"
          disabled={busy || enabled === null}
          onClick={toggle}
          className={`relative h-6 w-11 shrink-0 rounded-full border transition-colors disabled:opacity-50 cursor-pointer ${
            enabled ? "border-indigo-400/40 bg-indigo-500" : "border-zinc-700 bg-zinc-800"
          }`}
        >
          <span
            className={`absolute left-0.5 top-0.5 h-[18px] w-[18px] rounded-full bg-white transition-transform ${
              enabled ? "translate-x-5" : ""
            }`}
          />
        </button>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-zinc-400">
        When this is on, the AI remembers which fixes worked in your earlier deployments. For that, the name of your
        repository, details of your deployments and errors, and short log excerpts are sent to Hindsight, an outside
        service. Secrets that we recognise are masked first. Only your own deployments use this memory.
      </p>
      <p className="mt-2 text-xs leading-relaxed text-zinc-400">
        Turning it off stops saving and reading. What is already saved stays until you delete it.
      </p>
      {notice && <p role="status" className="mt-2.5 text-xs text-emerald-300">{notice}</p>}
      {error && (
        <p role="alert" className="mt-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </p>
      )}
      <button
        type="button"
        disabled={busy}
        onClick={() => setConfirming(true)}
        className="mt-3 text-xs font-medium text-rose-300 hover:text-rose-200 disabled:opacity-50 cursor-pointer"
      >
        Delete saved memory
      </button>
      <ConfirmDialog
        isOpen={confirming}
        title="Delete your AI memory?"
        description="The AI forgets everything it learned from your deployments. Your apps are not affected."
        confirmLabel="Delete memory"
        cancelLabel="Keep it"
        tone="danger"
        busy={busy}
        onConfirm={remove}
        onClose={() => setConfirming(false)}
      />
    </section>
  );
}
