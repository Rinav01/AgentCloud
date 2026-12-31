"use client";

import { useState, type FormEvent } from "react";
import { ABUSE_REASONS, accountApi, type AbuseReport } from "@/lib/api/accountApi";

const FIELD =
  "w-full rounded-xl border border-line bg-canvas px-4 py-2.5 text-sm text-white placeholder:text-zinc-600 outline-none transition-colors focus:border-brand focus:ring-1 focus:ring-brand";

export default function ReportAbuseForm({ requestId }: { requestId: string }) {
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    setSending(true);
    setError("");
    try {
      await accountApi.reportAbuse({
        app: text("app"),
        reason: text("reason") as AbuseReport["reason"],
        details: text("details"),
        ...(text("contact") ? { contact: text("contact") } : {}),
        ...(requestId ? { request_id: requestId } : {}),
      });
      setSent(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Couldn't send your report. Try again.");
    } finally {
      setSending(false);
    }
  }

  if (sent) {
    return (
      <p role="status" className="mt-6 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-200">
        Thank you. The administrators have your report. If someone is in danger, contact the police as well.
      </p>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="mt-6 space-y-4 text-sm text-zinc-300">
      <label className="block space-y-1.5">
        <span>Address of the app</span>
        <input name="app" required minLength={3} maxLength={300} placeholder="https://..." className={FIELD} />
      </label>
      <label className="block space-y-1.5">
        <span>What is wrong with it?</span>
        <select name="reason" required defaultValue="" className={FIELD}>
          <option value="" disabled>
            Choose a reason
          </option>
          {Object.entries(ABUSE_REASONS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1.5">
        <span>What did you see?</span>
        <textarea name="details" required minLength={10} maxLength={3000} rows={5} className={FIELD} />
      </label>
      <label className="block space-y-1.5">
        <span>
          Your email address <span className="text-zinc-500">(optional, only if you want an answer)</span>
        </span>
        <input name="contact" type="email" autoComplete="email" className={FIELD} />
      </label>
      {error && (
        <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={sending}
        className="inline-flex min-h-10 items-center justify-center rounded-lg border border-indigo-400/30 bg-indigo-500 px-5 text-sm font-semibold text-white transition-colors hover:bg-indigo-400 disabled:opacity-60 cursor-pointer"
      >
        {sending ? "Sending..." : "Send report"}
      </button>
    </form>
  );
}
