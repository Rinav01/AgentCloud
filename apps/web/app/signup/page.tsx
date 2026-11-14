"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowRight, Check, Eye, EyeOff, AlertCircle } from "lucide-react";
import { authApi } from "@/lib/api/authApi";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";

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
      setError("Password must contain at least 8 characters.");
      return;
    }

    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setLoading(true);
    try {
      // Build safe username from name or email prefix
      const cleanName = name.trim().toLowerCase().replace(/[^a-z0-9_]/g, "_") || email.split("@")[0];
      const username = cleanName.length >= 3 ? cleanName : `${cleanName}_dev`;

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

      setMessage("Account created successfully. Directing to your projects dashboard...");
      setTimeout(() => {
        window.location.href = "/projects";
      }, 400);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Registration failed. This email or username may already exist.";
      setError(msg);
      setLoading(false);
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center bg-[#09090b] px-5 py-12 text-zinc-100 selection:bg-zinc-800 selection:text-white">
      <div className="relative z-10 w-full max-w-[1040px]">
        {/* Brand Logo Header */}
        <div className="mb-8 flex justify-center">
          <Link
            href="/"
            className="group inline-flex items-center gap-2.5 rounded-xl border border-zinc-800 bg-[#121215] px-4 py-2 transition-all hover:border-zinc-700 hover:bg-[#18181b]"
          >
            <AgentCloudLogo size={28} animation="ambient" />
            <span className="font-heading text-base font-bold tracking-tight text-white">
              Agent<span className="text-zinc-400">Cloud</span>
            </span>
          </Link>
        </div>

        {/* Dual-Column Auth Container */}
        <div className="grid overflow-hidden rounded-2xl border border-zinc-800 bg-[#121215] shadow-2xl lg:grid-cols-2">
          {/* Left Panel: Value Proposition & Onboarding Intro */}
          <section className="relative flex min-h-[560px] flex-col justify-between border-b border-zinc-800 p-8 sm:p-12 lg:border-b-0 lg:border-r">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900/80 px-3 py-1 font-mono text-xs uppercase tracking-wider text-zinc-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
                Build / Analyze / Deploy
              </div>

              <h1 className="mt-8 font-heading text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                START <br />
                <span className="text-zinc-400">BUILDING.</span>
              </h1>

              <p className="mt-4 max-w-sm text-sm leading-relaxed text-zinc-400">
                Create your workspace and bring your repositories, AST code analysis,
                and zero-configuration development sandboxes together.
              </p>
            </div>

            <div className="mt-12 space-y-4">
              <div className="h-px w-full bg-zinc-800" />

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5 font-mono text-xs text-zinc-400">
                <span className="inline-flex items-center gap-1.5 text-zinc-300">
                  <Check className="h-3.5 w-3.5 text-emerald-400" /> Connect Repositories
                </span>
                <span className="inline-flex items-center gap-1.5 text-zinc-300">
                  <Check className="h-3.5 w-3.5 text-emerald-400" /> Analyze Code
                </span>
                <span className="inline-flex items-center gap-1.5 text-zinc-300">
                  <Check className="h-3.5 w-3.5 text-emerald-400" /> Manage Deployments
                </span>
              </div>
            </div>
          </section>

          {/* Right Panel: Account Creation Form */}
          <section className="flex flex-col justify-center p-8 sm:p-12 bg-[#0d0d10]">
            <div className="mb-6">
              <p className="font-mono text-xs uppercase tracking-wider text-zinc-400">
                Create Your Account
              </p>
              <h2 className="mt-2 font-heading text-2xl font-bold tracking-tight text-white sm:text-3xl">
                Get started
              </h2>
              <p className="mt-1.5 text-xs text-zinc-400">
                Set up your account to enter AgentCloud.
              </p>
            </div>

            {error && (
              <div className="mb-5 flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                <span>{error}</span>
              </div>
            )}

            {message && (
              <div className="mb-5 flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900/90 p-3 text-xs text-zinc-200">
                <Check className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>{message}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Full Name */}
              <div className="space-y-1.5">
                <label
                  htmlFor="name"
                  className="block text-xs font-medium uppercase tracking-wider text-zinc-300 font-mono"
                >
                  Full name
                </label>
                <input
                  id="name"
                  type="text"
                  autoComplete="name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  className="w-full rounded-xl border border-zinc-800 bg-[#09090b] px-4 py-2.5 text-sm text-white placeholder:text-zinc-600 outline-none transition-all focus:border-zinc-500 focus:ring-1 focus:ring-zinc-600"
                />
              </div>

              {/* Email Address */}
              <div className="space-y-1.5">
                <label
                  htmlFor="email"
                  className="block text-xs font-medium uppercase tracking-wider text-zinc-300 font-mono"
                >
                  Email address
                </label>
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="w-full rounded-xl border border-zinc-800 bg-[#09090b] px-4 py-2.5 text-sm text-white placeholder:text-zinc-600 outline-none transition-all focus:border-zinc-500 focus:ring-1 focus:ring-zinc-600"
                />
              </div>

              {/* Password */}
              <div className="space-y-1.5">
                <label
                  htmlFor="password"
                  className="block text-xs font-medium uppercase tracking-wider text-zinc-300 font-mono"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 8 characters"
                    className="w-full rounded-xl border border-zinc-800 bg-[#09090b] px-4 py-2.5 pr-12 text-sm text-white placeholder:text-zinc-600 outline-none transition-all focus:border-zinc-500 focus:ring-1 focus:ring-zinc-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300 transition-colors"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              {/* Confirm Password */}
              <div className="space-y-1.5">
                <label
                  htmlFor="confirmPassword"
                  className="block text-xs font-medium uppercase tracking-wider text-zinc-300 font-mono"
                >
                  Confirm password
                </label>
                <input
                  id="confirmPassword"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter your password"
                  className="w-full rounded-xl border border-zinc-800 bg-[#09090b] px-4 py-2.5 text-sm text-white placeholder:text-zinc-600 outline-none transition-all focus:border-zinc-500 focus:ring-1 focus:ring-zinc-600"
                />
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                disabled={loading}
                className="mt-3 w-full inline-flex items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-semibold text-black transition-all hover:bg-zinc-200 active:scale-[0.99] disabled:opacity-70 shadow-sm"
              >
                <span>{loading ? "Creating account..." : "Create account"}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>

            <div className="mt-6 text-center text-xs text-zinc-400">
              Already have an account?{" "}
              <Link
                href="/login"
                className="font-medium text-white hover:text-zinc-200 transition-colors underline-offset-4 hover:underline"
              >
                Log in
              </Link>
            </div>

            <div className="mt-4 text-center">
              <Link
                href="/"
                className="font-mono text-[11px] text-zinc-500 hover:text-zinc-300 transition-colors"
              >
                ← Back to home
              </Link>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
