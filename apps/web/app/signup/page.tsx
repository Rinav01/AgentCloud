"use client";

import { useState, type FormEvent } from "react";
import { authApi } from "@/lib/api/authApi";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import { AuthAlert, AuthLink, AuthShell, PasswordToggle, AUTH_INPUT_CLASS } from "@/components/auth/AuthShell";
import { GithubSignInButton } from "@/components/auth/GithubSignInButton";

export default function SignupPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");

    if (password.length < 8) {
      setError("Use at least 8 characters for your password.");
      return;
    }

    if (password !== confirmPassword) {
      setError("Those passwords don't match.");
      return;
    }

    setLoading(true);
    try {
      // Build safe unique username from name or email prefix so duplicate display names succeed
      const cleanName = name.trim().toLowerCase().replace(/[^a-z0-9_]/g, "_") || email.split("@")[0];
      const baseSlug = cleanName.length >= 3 ? cleanName : `${cleanName}_dev`;
      const suffix = Math.random().toString(36).slice(2, 6);
      const username = `${baseSlug.slice(0, 24)}_${suffix}`;

      await authApi.register({
        email: email.trim(),
        username,
        password,
      });

      // Automatically sign in upon registration
      await authApi.login({
        email: email.trim(),
        password,
      });

      setMessage("Account created. Taking you to your projects…");
      setTimeout(() => {
        window.location.href = "/projects";
      }, 400);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "We couldn't create that account. The email may already be registered.";
      setError(msg);
      setLoading(false);
    }
  }

  return (
    <AuthShell
      title="Create your"
      highlight="account"
      description="Connect GitHub and deploy your first repository."
      busy={loading}
      footer={
        <>
          Already have an account? <AuthLink href="/login">Sign in</AuthLink>
        </>
      }
    >
      <div className="space-y-4">
        {error && <AuthAlert tone="error">{error}</AuthAlert>}
        {message && <AuthAlert tone="success">{message}</AuthAlert>}

        <GithubSignInButton next="/projects" label="Sign up with GitHub" />

        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            className={AUTH_INPUT_CLASS}
            id="name"
            label="Name"
            type="text"
            autoComplete="name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ada Lovelace"
          />
          <Input
            className={AUTH_INPUT_CLASS}
            id="email"
            label="Email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
          />
          <Input
            className={AUTH_INPUT_CLASS}
            id="password"
            label="Password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            hint="At least 8 characters."
            rightSlot={
              <PasswordToggle shown={showPassword} onToggle={() => setShowPassword((v) => !v)} />
            }
          />
          <Input
            className={AUTH_INPUT_CLASS}
            id="confirmPassword"
            label="Confirm password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
          />

          <Button type="submit" variant="pixel" size="xl" loading={loading} className="w-full">
            {loading ? "Creating account…" : "Create account"}
          </Button>
        </form>
      </div>
    </AuthShell>
  );
}
