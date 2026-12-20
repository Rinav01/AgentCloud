"use client";

import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { authApi } from "@/lib/api/authApi";
import Button, { ButtonLink } from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import { AuthAlert, AuthLink, AuthShell, AUTH_INPUT_CLASS } from "@/components/auth/AuthShell";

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
      setError(err instanceof Error ? err.message : "We couldn't send a reset link. Try again.");
    } finally {
      setLoading(false);
    }
  }

  const footer = (
    <>
      Remembered it? <AuthLink href="/login">Back to sign in</AuthLink>
    </>
  );

  if (submitted) {
    return (
      <AuthShell
        title="Check your"
        highlight="inbox"
        description={
          <>
            If an account exists for <span className="text-zinc-200">{email}</span>, we&apos;ve
            sent a link to reset your password.
          </>
        }
        footer={footer}
      >
        <div className="space-y-4">
          {/* Direct token link, only returned by the API in development */}
          {resetUrl && (
            <div className="corner-tick rounded-[2px] border border-dashed border-white/15 bg-sunken p-4">
              <p className="text-sm font-medium text-zinc-200">Development reset link</p>
              <p className="mt-1 text-xs text-zinc-500">
                Email delivery is disabled in this environment, so you can reset directly.
              </p>
              <ButtonLink
                href={resetUrl}
                variant="pixel"
                size="sm"
                className="mt-3"
                rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
              >
                Reset password
              </ButtonLink>
            </div>
          )}
          <Button
            variant="pixel-outline"
            size="xl"
            className="w-full"
            onClick={() => {
              setSubmitted(false);
              setResetUrl(null);
            }}
          >
            Use a different email
          </Button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Reset your"
      highlight="password"
      description="Enter the email you signed up with and we'll send you a reset link."
      busy={loading}
      footer={footer}
    >
      <div className="space-y-4">
        {error && <AuthAlert tone="error">{error}</AuthAlert>}
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            className={AUTH_INPUT_CLASS}
            id="email"
            label="Email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@company.com"
          />
          <Button type="submit" variant="pixel" size="xl" loading={loading} className="w-full">
            {loading ? "Sending link…" : "Send reset link"}
          </Button>
        </form>
      </div>
    </AuthShell>
  );
}
