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
    <main className="grid min-h-screen w-full bg-[#09090b] text-zinc-100 selection:bg-indigo-500/30 selection:text-white lg:grid-cols-2">
      {/* Left 50% Window Pane: Animated Brand Logo Stage */}
      <section className="relative flex flex-col items-center justify-center overflow-hidden border-b border-[#22242e] bg-[#09090b] p-8 sm:p-12 lg:min-h-screen lg:border-b-0 lg:border-r">
        {/* Subtle Architectural Grid */}
        <div
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,#18181b_1px,transparent_1px),linear-gradient(to_bottom,#18181b_1px,transparent_1px)] bg-[size:3.5rem_3.5rem] opacity-30"
          aria-hidden="true"
        />
        {/* Large Pulsating Backdrop Watermark */}
        <div
          className="pointer-events-none select-none absolute inset-0 flex items-center justify-center"
          aria-hidden="true"
        >
          <AgentCloudLogo
            size={520}
            variant="backdrop"
            animation={loading ? "loading" : "backdrop"}
          />
        </div>

        {/* Centerpiece Interactive Animated Logo */}
        <Link
          href="/"
          className="group relative z-10 flex flex-col items-center justify-center text-center focus:outline-none"
        >
          <AgentCloudLogo
            size={220}
            animation={loading ? "loading" : "ambient"}
          />
          <span className="mt-6 font-heading text-3xl font-extrabold tracking-tight text-[#fafafa] sm:text-4xl">
            Agent<span className="text-[#818cf8]">Cloud</span>
          </span>
          <span className="mt-2 font-mono text-xs uppercase tracking-[0.28em] text-zinc-400">
            FROM CODE TO DEPLOYED
          </span>
        </Link>
      </section>

      {/* Right 50% Window Pane: Account Creation Fields */}
      <section className="flex flex-col items-center justify-center bg-[#111216] p-8 sm:p-12 lg:min-h-screen">
        <div className="w-full max-w-md">
          <div className="mb-6">
            <p className="font-mono text-xs uppercase tracking-wider text-[#60a5fa]">
              Create Your Account
            </p>
            <h1 className="mt-2 font-heading text-2xl font-bold tracking-tight text-[#fafafa] sm:text-3xl">
              Get started
            </h1>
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
            <div className="mb-5 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              <Check className="h-4 w-4 shrink-0 text-[#34d399]" />
              <span>{message}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Full Name */}
            <div className="space-y-1.5">
              <label
                htmlFor="name"
                className="block font-mono text-xs font-medium uppercase tracking-wider text-zinc-300"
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
                className="w-full rounded-xl border border-[#22242e] bg-[#09090b] px-4 py-2.5 text-sm text-white placeholder:text-zinc-600 outline-none transition-all focus:border-[#6366f1] focus:ring-1 focus:ring-[#6366f1]"
              />
            </div>

            {/* Email Address */}
            <div className="space-y-1.5">
              <label
                htmlFor="email"
                className="block font-mono text-xs font-medium uppercase tracking-wider text-zinc-300"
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
                className="w-full rounded-xl border border-[#22242e] bg-[#09090b] px-4 py-2.5 text-sm text-white placeholder:text-zinc-600 outline-none transition-all focus:border-[#6366f1] focus:ring-1 focus:ring-[#6366f1]"
              />
            </div>

            {/* Password */}
            <div className="space-y-1.5">
              <label
                htmlFor="password"
                className="block font-mono text-xs font-medium uppercase tracking-wider text-zinc-300"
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
                  className="w-full rounded-xl border border-[#22242e] bg-[#09090b] px-4 py-2.5 pr-12 text-sm text-white placeholder:text-zinc-600 outline-none transition-all focus:border-[#6366f1] focus:ring-1 focus:ring-[#6366f1]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-zinc-500 transition-colors hover:text-zinc-300"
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
                className="block font-mono text-xs font-medium uppercase tracking-wider text-zinc-300"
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
                className="w-full rounded-xl border border-[#22242e] bg-[#09090b] px-4 py-2.5 text-sm text-white placeholder:text-zinc-600 outline-none transition-all focus:border-[#6366f1] focus:ring-1 focus:ring-[#6366f1]"
              />
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={loading}
              className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#4f46e5] px-5 py-3 text-sm font-semibold text-white transition-all hover:bg-[#6366f1] active:scale-[0.99] disabled:opacity-70"
            >
              <span>{loading ? "Creating account..." : "Create account"}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="mt-6 text-center text-xs text-zinc-400">
            Already have an account?{" "}
            <Link
              href="/login"
              className="font-medium text-[#818cf8] transition-colors underline-offset-4 hover:text-[#a5b4fc] hover:underline"
            >
              Log in
            </Link>
          </div>

          <div className="mt-4 text-center">
            <Link
              href="/"
              className="font-mono text-[11px] text-zinc-500 transition-colors hover:text-zinc-300"
            >
              ← Back to home
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
