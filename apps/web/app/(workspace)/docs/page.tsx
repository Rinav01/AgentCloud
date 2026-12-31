import Link from "next/link";
import {
  BookOpen,
  Shield,
  Terminal,
  Cpu,
  GitBranch,
  Database,
  Rocket,
  Wrench,
  RotateCcw,
  KeyRound,
} from "lucide-react";
import AppShell from "@/components/layout/AppShell";

const QUICK_TASKS = [
  {
    id: "deploy-repo",
    title: "Deploy my first repository",
    summary:
      "Use New Project → pick a demo repo, connect GitHub, or paste any public Git URL. AgentCloud detects your framework, builds in an isolated sandbox, and runs a real HTTP check.",
    icon: Rocket,
    href: "/projects/new",
    cta: "Start Deployment Wizard",
  },
  {
    id: "secrets",
    title: "Add env vars or skip database",
    summary:
      "Only add secrets your app actually reads (like OPENAI_API_KEY or DATABASE_URL). If your app is stateless or uses SQLite/in-memory storage, choose Skip Database during scan.",
    icon: KeyRound,
    href: "/projects",
    cta: "Open Projects",
  },
  {
    id: "fix-build",
    title: "Fix a failed build or startup error",
    summary:
      "Open your project and check the AI Fixes tab. AgentCloud classifies container exit codes, missing packages, or port mismatches and proposes reviewable diffs.",
    icon: Wrench,
    href: "/projects",
    cta: "Inspect Deployments",
  },
  {
    id: "github",
    title: "Connect or transfer GitHub",
    summary:
      "If GitHub says your account is already linked elsewhere, use Transfer GitHub on the New Project page or manage your link in Account Profile.",
    icon: GitBranch,
    href: "/profile",
    cta: "Manage GitHub Link",
  },
  {
    id: "rollback",
    title: "Roll back or redeploy safely",
    summary:
      "Redeploys build a fresh verified image first. If a new artifact fails verification, AgentCloud preserves and rolls back to your previous healthy runtime.",
    icon: RotateCcw,
    href: "/projects",
    cta: "View Live Projects",
  },
];

export default function DeveloperDocsPage() {
  return (
    <AppShell>
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 space-y-10">
        <nav aria-label="Platform pages" className="flex gap-4 text-xs">
          <Link href="/services" className="text-indigo-300 underline underline-offset-4">Service map</Link>
          <Link href="/status" className="text-indigo-300 underline underline-offset-4">System status</Link>
        </nav>
        <header className="border-b border-zinc-800 pb-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-blue-500/30 bg-blue-500/10 px-3 py-1 text-[11px] font-mono text-blue-300 mb-3">
            <BookOpen className="h-3.5 w-3.5" />
            <span>Developer Documentation</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
            Deploying Applications on AgentCloud
          </h1>
          <p className="mt-2 text-sm text-zinc-400">
            Step-by-step guides for launching projects, adding environment variables, fixing build errors, and understanding sandbox isolation.
          </p>
        </header>

        {/* Task-based "I want to..." Quick Index */}
        <section aria-label="Task guides" className="space-y-4">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-wider text-indigo-300">
              Quick Task Index
            </p>
            <h2 className="mt-1 text-lg font-semibold text-zinc-100">
              I want to&hellip;
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {QUICK_TASKS.map((task) => {
              const Icon = task.icon;
              return (
                <div
                  key={task.id}
                  id={task.id}
                  className="flex flex-col justify-between rounded-xl border border-line bg-surface p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] scroll-mt-16"
                >
                  <div>
                    <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                      <Icon className="h-4 w-4 text-indigo-400 shrink-0" />
                      <span>{task.title}</span>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                      {task.summary}
                    </p>
                  </div>
                  <Link
                    href={task.href}
                    className="mt-3 inline-flex items-center font-mono text-[11px] font-medium text-indigo-300 hover:text-indigo-200"
                  >
                    {task.cta} &rarr;
                  </Link>
                </div>
              );
            })}
          </div>
        </section>

        <section className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <div className="rounded-lg border border-zinc-800 bg-surface p-5 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <Cpu className="h-4 w-4 text-blue-400" />
              <span>1. Supported Stacks & Detectors</span>
            </h2>
            <ul className="space-y-2 text-xs text-zinc-400 leading-relaxed">
              <li><strong className="text-zinc-200">Python:</strong> FastAPI, Flask, Django, Starlette, Litestar (`requirements.txt`, `pyproject.toml`, `Pipfile`)</li>
              <li><strong className="text-zinc-200">Node.js:</strong> Next.js, React, Express, Fastify, NestJS, Koa (`package.json`)</li>
              <li><strong className="text-zinc-200">Go:</strong> Gin, Fiber, Echo, Chi (`go.mod`)</li>
              <li><strong className="text-zinc-200">Rust:</strong> Actix Web, Axum, Rocket, Warp (`Cargo.toml`)</li>
              <li><strong className="text-zinc-200">Java:</strong> Spring Boot, Quarkus, Micronaut (`pom.xml`, `build.gradle`)</li>
            </ul>
          </div>

          <div className="rounded-lg border border-zinc-800 bg-surface p-5 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <Shield className="h-4 w-4 text-emerald-400" />
              <span>2. Sandbox & Code Safety</span>
            </h2>
            <ul className="space-y-2 text-xs text-zinc-400 leading-relaxed">
              <li>Repositories are cloned using short-lived GitHub App tokens inside isolated ephemeral sandboxes.</li>
              <li>Containers execute unprivileged (`10001:10001`, `cap_drop=ALL`, `no-new-privileges:true`) with strict CPU, RAM, and PID cgroup ceilings.</li>
              <li>Per-tenant Docker networks isolate your running application containers from other users.</li>
            </ul>
          </div>

          <div className="rounded-lg border border-zinc-800 bg-surface p-5 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <Database className="h-4 w-4 text-blue-300" />
              <span>3. Secrets & External Databases</span>
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Environment secrets (`DATABASE_URL`, API keys) are encrypted at rest with Fernet (AES-128-CBC + HMAC) and injected into container environments only at runtime. Values are never echoed in API responses or logs. Use the Settings tab to run a live TCP reachability probe on your DB URI before deploying.
            </p>
          </div>

          <div className="rounded-lg border border-zinc-800 bg-surface p-5 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <GitBranch className="h-4 w-4 text-indigo-400" />
              <span>4. Auto-Deploy Webhooks & Troubleshooting</span>
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Point GitHub App webhooks at <code className="font-mono text-zinc-200">POST /github/webhook</code> (signed with <code className="font-mono text-zinc-200">X-Hub-Signature-256</code>) to automatically re-scan and zero-downtime redeploy whenever commits hit your default branch. If builds fail, inspect AI diff proposals on the <strong className="text-zinc-200">Fixes</strong> tab or view live logs from your project cockpit.
            </p>
          </div>
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-zinc-800 pt-6 text-xs text-zinc-500">
          <div className="flex items-center gap-4">
            <Link href="/status" className="text-blue-400 hover:underline">Platform Status</Link>
            <Link href="/legal" className="hover:text-zinc-300">Privacy & Terms</Link>
          </div>
          <Link href="/projects" className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-zinc-200 transition-colors hover:bg-zinc-900">
            <Terminal className="h-3.5 w-3.5" />
            <span>Open Workspace</span>
          </Link>
        </footer>
      </div>
    </AppShell>
  );
}

