"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  FolderGit2,
  LogOut,
  Plus,
  ShieldCheck,
  User as UserIcon,
} from "lucide-react";
import AccountDataSection from "@/components/account/AccountDataSection";
import AiMemorySection from "@/components/account/AiMemorySection";
import AppShell from "@/components/layout/AppShell";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";
import { authApi, type UserResponse } from "@/lib/api/authApi";
import { projectsApi } from "@/lib/api/projectsApi";
import { servicesApi } from "@/lib/api/servicesApi";

export default function ProfilePage() {
  const router = useRouter();
  const [user, setUser] = useState<Partial<UserResponse> | null>(null);
  const [projectCount, setProjectCount] = useState<number>(0);
  const [loadingProfile, setLoadingProfile] = useState<boolean>(true);

  const [username, setUsername] = useState<string>("");
  const [email, setEmail] = useState<string>("");
  const [password, setPassword] = useState<string>("");
  const [currentPassword, setCurrentPassword] = useState<string>("");
  const [showPassword, setShowPassword] = useState<boolean>(false);

  const [saving, setSaving] = useState<boolean>(false);
  const [unlinkingGithub, setUnlinkingGithub] = useState<boolean>(false);
  const [githubNotice, setGithubNotice] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [message, setMessage] = useState<string>("");

  useEffect(() => {
    let active = true;
    async function load() {
      const cached = authApi.getCachedUser();
      if (active && cached) {
        setUser(cached);
        setUsername(cached.username || "");
        setEmail(cached.email || "");
      }

      const [me, projects] = await Promise.all([
        authApi.getMe().catch(() => null),
        projectsApi.list().catch(() => []),
      ]);

      if (!active) return;
      if (me) {
        setUser(me);
        setUsername(me.username || "");
        setEmail(me.email || "");
      }
      setProjectCount(Array.isArray(projects) ? projects.length : 0);
      setLoadingProfile(false);
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  const handleLogout = () => {
    // Without telling the backend the session cookie stays valid and /login sends you straight back.
    authApi.logout({ notifyBackend: true });
    router.push("/login");
  };

  const handleAccountDeleted = () => {
    authApi.logout();
    router.push("/");
  };

  const handleDisconnectGithub = async () => {
    setUnlinkingGithub(true);
    setGithubNotice("");
    setError("");
    try {
      const res = await servicesApi.disconnectGithub();
      setGithubNotice(
        res.removed_connections > 0
          ? `Disconnected GitHub (${res.removed_connections} connection${res.removed_connections === 1 ? "" : "s"} removed). You can reconnect anytime.`
          : "GitHub account unlinked. You can reconnect anytime."
      );
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to disconnect GitHub account."
      );
    } finally {
      setUnlinkingGithub(false);
    }
  };

  async function handleSaveProfile(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setMessage("");

    const trimmedUsername = username.trim();
    const trimmedEmail = email.trim();
    if (trimmedUsername.length < 3) {
      setError("Username must be at least 3 characters.");
      return;
    }
    if (password && password.length < 8) {
      setError("New password must be at least 8 characters.");
      return;
    }

    setSaving(true);
    try {
      const payload: Parameters<typeof authApi.updateProfile>[0] = {
        username: trimmedUsername,
        email: trimmedEmail,
      };
      if (currentPassword) {
        payload.current_password = currentPassword;
      }
      if (password.trim()) {
        payload.password = password;
      }
      const updated = await authApi.updateProfile(payload);
      setUser(updated);
      setUsername(updated.username || "");
      setEmail(updated.email || "");
      setPassword("");
      setCurrentPassword("");
      setMessage("Profile updated successfully.");
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Unable to update profile. Check your session and try again.";
      setError(msg);
    } finally {
      setSaving(false);
    }
  }

  const isAdmin = user?.role === "admin";
  const displayName = user?.username || "Developer";
  const displayEmail = user?.email || (loadingProfile ? "Loading..." : "No email bound");

  return (
    <AppShell>
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 space-y-6">
        {/* Identity & Session Header Card */}
        <section className="rounded-xl border border-line bg-surface p-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] sm:p-8">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-line bg-canvas">
                <AgentCloudLogo size={44} animation={saving ? "loading" : "ambient"} />
              </div>

              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="font-heading text-xl font-bold tracking-tight text-fg sm:text-2xl">
                    {displayName}
                  </h1>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider ${
                      isAdmin
                        ? "border-indigo-500/40 bg-indigo-500/10 text-ai"
                        : "border-blue-500/40 bg-blue-500/10 text-info"
                    }`}
                  >
                    {isAdmin ? "ADMIN" : "DEVELOPER"}
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-success">
                    <span className="h-1.5 w-1.5 rounded-full bg-success" />
                    ACTIVE SESSION
                  </span>
                </div>

                <p className="mt-1 text-sm text-zinc-400">{displayEmail}</p>
                {user?.id && (
                  <p className="mt-1 font-mono text-[11px] text-zinc-500">
                    USER ID: {user.id}
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              data-testid="logout-button"
              className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg border border-indigo-400/30 bg-indigo-500 px-4 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition-colors hover:bg-indigo-400 cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
              <span>Log out</span>
            </button>
          </div>
        </section>

        {/* Two-Column Account & Workspace Grid */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column: Update Profile & Credentials */}
          <section className="rounded-2xl border border-line bg-surface p-6 sm:p-7 lg:col-span-7">
            <div className="mb-5 border-b border-line pb-4">
              <div className="flex items-center gap-2 font-mono text-xs uppercase tracking-wider text-info">
                <UserIcon className="h-3.5 w-3.5" />
                <span>Account Settings</span>
              </div>
              <h2 className="mt-1.5 font-heading text-lg font-semibold text-fg">
                Update Profile &amp; Credentials
              </h2>
              <p className="mt-1 text-xs text-zinc-400">
                Modify your workspace username, email address, or sign-in password.
              </p>
            </div>

            {error && (
              <div className="mb-4 flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                <span>{error}</span>
              </div>
            )}

            {message && (
              <div className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
                <Check className="h-4 w-4 shrink-0 text-success" />
                <span>{message}</span>
              </div>
            )}

            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="profile-username"
                  className="block font-mono text-xs font-medium uppercase tracking-wider text-zinc-300"
                >
                  Username
                </label>
                <input
                  id="profile-username"
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="developer"
                  className="w-full rounded-xl border border-line bg-canvas px-4 py-2.5 text-sm text-white placeholder:text-zinc-600 outline-none transition-colors focus:border-brand focus:ring-1 focus:ring-brand"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="profile-email"
                  className="block font-mono text-xs font-medium uppercase tracking-wider text-zinc-300"
                >
                  Email address
                </label>
                <input
                  id="profile-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-line bg-canvas px-4 py-2.5 text-sm text-white placeholder:text-zinc-600 outline-none transition-colors focus:border-brand focus:ring-1 focus:ring-brand"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="profile-password"
                  className="block font-mono text-xs font-medium uppercase tracking-wider text-zinc-300"
                >
                  New password <span className="text-zinc-500">(optional)</span>
                </label>
                <div className="relative">
                  <input
                    id="profile-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Leave blank to keep existing password"
                    className="w-full rounded-xl border border-line bg-canvas px-4 py-2.5 pr-12 text-sm text-white placeholder:text-zinc-600 outline-none transition-colors focus:border-brand focus:ring-1 focus:ring-brand"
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

              {(password || email.trim() !== (user?.email || "")) && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="profile-current-password"
                    className="block font-mono text-xs font-medium uppercase tracking-wider text-zinc-300"
                  >
                    Current password
                  </label>
                  <input
                    id="profile-current-password"
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full rounded-xl border border-line bg-canvas px-4 py-2.5 text-sm text-white outline-none transition-colors focus:border-brand focus:ring-1 focus:ring-brand"
                  />
                  <p className="text-xs text-zinc-500">
                    Needed to change your email or password. Leave empty if you only ever signed in with GitHub.
                  </p>
                </div>
              )}

              <button
                type="submit"
                disabled={saving}
                className="mt-2 inline-flex items-center justify-center gap-2 rounded-lg border border-indigo-400/30 bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition-colors hover:bg-indigo-400 disabled:opacity-60 cursor-pointer"
              >
                <span>{saving ? "Saving changes..." : "Save changes"}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          </section>

          {/* Right Column: Workspace Summary & Session Controls */}
          <div className="space-y-6 lg:col-span-5">
            <section className="rounded-2xl border border-line bg-surface p-6">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs uppercase tracking-wider text-info">
                  Workspace Summary
                </span>
                <FolderGit2 className="h-4 w-4 text-ai" />
              </div>

              <div className="mt-4 flex items-baseline gap-2">
                <span className="font-heading text-4xl font-extrabold text-fg tabular-nums">
                  {projectCount}
                </span>
                <span className="font-mono text-xs text-zinc-400">
                  Projects &amp; Deployments
                </span>
              </div>

              <p className="mt-2 text-xs text-zinc-400 leading-relaxed">
                Owned projects, live container runtimes, and encrypted environment vaults linked to your account.
              </p>

              <div className="mt-5 flex flex-wrap gap-2.5">
                <Link
                  href="/projects"
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-canvas px-3.5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-700 hover:text-white"
                >
                  <FolderGit2 className="h-3.5 w-3.5 text-success" />
                  <span>View Projects</span>
                </Link>
                <Link
                  href="/projects/new"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-indigo-400/30 bg-indigo-500 px-3.5 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition-colors hover:bg-indigo-400"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Deploy New</span>
                </Link>
              </div>
            </section>

            <section className="rounded-2xl border border-line bg-surface p-6">
              <div className="flex items-center gap-2 font-mono text-xs uppercase tracking-wider text-info">
                <FolderGit2 className="h-4 w-4" />
                <span>GitHub Connection</span>
              </div>
              <h3 className="mt-2 font-heading text-base font-semibold text-fg">
                Manage GitHub App Link
              </h3>
              <p className="mt-1 text-xs text-zinc-400 leading-relaxed">
                Unlink your GitHub identity and installation tokens from this account without signing out.
              </p>
              {githubNotice && (
                <p className="mt-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                  {githubNotice}
                </p>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleDisconnectGithub}
                  disabled={unlinkingGithub}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                >
                  <span>{unlinkingGithub ? "Disconnecting..." : "Disconnect GitHub"}</span>
                </button>
                <a
                  href={servicesApi.getGithubInstallUrl(false)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-line bg-canvas px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-700 hover:text-white"
                >
                  <span>Reconnect</span>
                </a>
              </div>
            </section>

            <section className="rounded-2xl border border-line bg-surface p-6">
              <div className="flex items-center gap-2 font-mono text-xs uppercase tracking-wider text-ai">
                <ShieldCheck className="h-4 w-4" />
                <span>Session Controls</span>
              </div>
              <h3 className="mt-2 font-heading text-base font-semibold text-fg">
                Sign Out of AgentCloud
              </h3>
              <p className="mt-1 text-xs text-zinc-400 leading-relaxed">
                Signs you out on all your devices and returns you to the login screen.
              </p>
              <button
                type="button"
                onClick={handleLogout}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-line bg-canvas px-4 py-2.5 text-xs font-semibold text-zinc-200 transition-colors hover:border-indigo-500/50 hover:text-white"
              >
                <LogOut className="h-4 w-4 text-ai" />
                <span>Log out of session</span>
              </button>
            </section>

            <AiMemorySection />

            <AccountDataSection username={user?.username || ""} onDeleted={handleAccountDeleted} />
          </div>
        </div>
      </div>
    </AppShell>
  );
}
