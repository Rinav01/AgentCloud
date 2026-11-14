"use client";

import Link from "next/link";
import { useState } from "react";
import { authApi } from "@/lib/api/authApi";
import { ArrowLeft, ArrowRight, CheckCircle2, Loader2, Mail, KeyRound } from "lucide-react";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [resetUrl, setResetUrl] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email.trim()) return;

    setError("");
    setLoading(true);

    try {
      const res = await authApi.requestPasswordReset(email);
      setSubmitted(true);
      if (res.reset_url) {
        setResetUrl(res.reset_url);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to request password reset.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#090a0d] px-5 py-12 text-white">
      {/* Background glow */}
      <div className="pointer-events-none absolute left-1/2 top-0 h-[400px] w-[600px] -translate-x-1/2 rounded-full bg-cyan-500/[0.06] blur-[120px]" />

      <div className="relative z-10 w-full max-w-md rounded-3xl border border-white/10 bg-[#101319]/90 p-8 shadow-2xl sm:p-10">
        <Link href="/" className="group mb-10 flex items-center gap-3">
          <AgentCloudLogo size={32} animation="ambient" />
          <span className="font-heading text-xl font-bold tracking-tight text-white">
            Agent<span className="text-zinc-400">Cloud</span>
          </span>
        </Link>

        {!submitted ? (
          <>
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.035] px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-cyan-300">
              <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
              Account recovery
            </div>

            <h1 className="mt-4 text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Forgot password?
            </h1>

            <p className="mt-2 text-xs leading-relaxed text-gray-400">
              Enter the email address associated with your account and we will send you password reset instructions.
            </p>

            {error && (
              <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-950/20 p-3 text-xs text-rose-300">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <div>
                <label htmlFor="email" className="block text-xs font-medium text-gray-300 mb-1.5">
                  Email address
                </label>

                <div className="relative">
                  <Mail className="absolute left-3.5 top-3.5 h-4 w-4 text-gray-500" />
                  <input
                    id="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@example.com"
                    className="w-full rounded-xl border border-white/10 bg-black/40 pl-10 pr-4 py-3 text-xs text-white outline-none transition placeholder:text-gray-600 focus:border-cyan-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-xs font-semibold text-black transition hover:bg-gray-200 disabled:opacity-50"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-black" />
                    <span>Sending instructions...</span>
                  </>
                ) : (
                  <>
                    <span>Send reset link</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </>
                )}
              </button>
            </form>
          </>
        ) : (
          <div>
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-400">
              <CheckCircle2 className="h-6 w-6" />
            </div>

            <div className="font-mono text-[10px] uppercase tracking-wider text-emerald-400">
              Request dispatched
            </div>

            <h1 className="mt-2 text-2xl font-bold tracking-tight text-white">
              Check your inbox
            </h1>

            <p className="mt-3 text-xs leading-relaxed text-gray-400">
              If an account exists for <span className="font-mono text-cyan-300">{email}</span>, you will receive password reset instructions.
            </p>

            {/* Direct Token Link for development / testing */}
            {resetUrl && (
              <div className="mt-5 rounded-2xl border border-cyan-500/30 bg-cyan-950/20 p-4">
                <div className="flex items-center gap-2 font-mono text-[11px] text-cyan-300 font-semibold">
                  <KeyRound className="h-4 w-4" />
                  <span>One-Click Password Reset (Dev Link):</span>
                </div>
                <p className="mt-1 text-[11px] text-gray-400">
                  Click below to proceed to the password update screen:
                </p>
                <Link
                  href={resetUrl}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-cyan-600 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-cyan-950/40 hover:bg-cyan-500 transition-all"
                >
                  <span>Reset Password Now</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            )}

            <div className="mt-6 space-y-2">
              <button
                onClick={() => {
                  setSubmitted(false);
                  setResetUrl(null);
                }}
                className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-xs font-medium text-gray-300 hover:bg-white/10 hover:text-white"
              >
                Try another email
              </button>

              <Link
                href="/login"
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-white/10 px-4 py-2.5 text-xs font-medium text-white hover:bg-white/15"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to login
              </Link>
            </div>
          </div>
        )}

        <div className="mt-8 border-t border-white/[0.08] pt-4 text-center">
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-xs text-gray-400 hover:text-white transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to login
          </Link>
        </div>
      </div>
    </main>
  );
}
