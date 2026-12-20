"use client";

import { Suspense, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { authApi } from "@/lib/api/authApi";
import { sanitizeNextPath } from "@/lib/urlSafety";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import { AuthAlert, AuthLink, AuthShell, PasswordToggle, AUTH_INPUT_CLASS } from "@/components/auth/AuthShell";
import { GithubSignInButton, githubLoginErrorMessage } from "@/components/auth/GithubSignInButton";

function LoginContent() {
  const searchParams = useSearchParams();
  const nextParam = searchParams.get("next");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(() => githubLoginErrorMessage(searchParams.get("github_error")));
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    setMessage("");

    try {
      await authApi.login({ email, password });
      setMessage("Signed in. Taking you to your projects…");
      const destination = sanitizeNextPath(nextParam, "/projects");
      setTimeout(() => {
        window.location.assign(destination);
      }, 400);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "That email and password don't match. Try again.";
      setError(msg);
      setLoading(false);
    }
  }

  return (
    <AuthShell
      title="Sign in to"
      highlight="AgentCloud"
      busy={loading}
      footer={
        <>
          New to AgentCloud? <AuthLink href="/signup">Create an account</AuthLink>
        </>
      }
    >
      <div className="space-y-4">
        {error && <AuthAlert tone="error">{error}</AuthAlert>}
        {message && <AuthAlert tone="success">{message}</AuthAlert>}

        <GithubSignInButton next={sanitizeNextPath(nextParam, "/projects")} />

        <form onSubmit={handleSubmit} className="space-y-4">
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

          <div className="space-y-1.5">
            <Input
              className={AUTH_INPUT_CLASS}
              id="password"
              label="Password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              rightSlot={
                <PasswordToggle shown={showPassword} onToggle={() => setShowPassword((v) => !v)} />
              }
            />
            <div className="text-right">
              <Link
                href="/forgot-password"
                className="text-xs text-zinc-500 transition-colors duration-150 hover:text-zinc-200"
              >
                Forgot password?
              </Link>
            </div>
          </div>

          <Button type="submit" variant="pixel" size="xl" loading={loading} className="w-full">
            {loading ? "Signing in…" : "Sign in"}
          </Button>
        </form>
      </div>
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-canvas" />}>
      <LoginContent />
    </Suspense>
  );
}
