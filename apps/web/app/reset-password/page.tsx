"use client";

import BrandedLoader from "@/components/ui/BrandedLoader";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { authApi } from "@/lib/api/authApi";
import Button, { ButtonLink } from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import { AuthAlert, AuthLink, AuthShell, PasswordToggle, AUTH_INPUT_CLASS } from "@/components/auth/AuthShell";

function ResetPasswordContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tokenFromUrl = searchParams.get("token") || "";

  const [token, setToken] = useState(tokenFromUrl);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (!token.trim()) {
      setError("This reset link is missing its token. Request a new one.");
      return;
    }

    if (newPassword.length < 6) {
      setError("Use at least 6 characters for your password.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setError("Those passwords don't match.");
      return;
    }

    setLoading(true);

    try {
      await authApi.resetPassword(token.trim(), newPassword);
      setSuccess(true);
      setTimeout(() => {
        router.push("/login");
      }, 2500);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "We couldn't reset your password. The link may have expired.");
    } finally {
      setLoading(false);
    }
  }

  if (success) {
    return (
      <AuthShell
        title="Password"
        highlight="updated"
        description="You can now sign in with your new password. Redirecting you in a moment…"
      >
        <ButtonLink href="/login" variant="pixel" size="xl" className="w-full">
          Go to sign in
        </ButtonLink>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Choose a new"
      highlight="password"
      busy={loading}
      footer={
        <>
          Link expired? <AuthLink href="/forgot-password">Request a new one</AuthLink>
        </>
      }
    >
      <div className="space-y-4">
        {error && <AuthAlert tone="error">{error}</AuthAlert>}
        <form onSubmit={handleSubmit} className="space-y-4">
          {!tokenFromUrl && (
            <Input
              id="token"
              label="Reset token"
              type="text"
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Paste the token from your email"
              className={`${AUTH_INPUT_CLASS} font-mono`}
            />
          )}
          <Input
            className={AUTH_INPUT_CLASS}
            id="newPassword"
            label="New password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            required
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            hint="At least 6 characters."
            rightSlot={
              <PasswordToggle shown={showPassword} onToggle={() => setShowPassword((v) => !v)} />
            }
          />
          <Input
            className={AUTH_INPUT_CLASS}
            id="confirmPassword"
            label="Confirm new password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
          />
          <Button type="submit" variant="pixel" size="xl" loading={loading} className="w-full">
            {loading ? "Updating password…" : "Update password"}
          </Button>
        </form>
      </div>
    </AuthShell>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<BrandedLoader message="Loading recovery form" />}>
      <ResetPasswordContent />
    </Suspense>
  );
}
