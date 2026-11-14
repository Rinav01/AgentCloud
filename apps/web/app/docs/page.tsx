import Link from "next/link";
import { BookOpen, Shield, Terminal, Cpu, GitBranch, Database } from "lucide-react";
import Navbar from "@/components/layout/Navbar";

export default function DeveloperDocsPage() {
  return (
    <main className="min-h-screen bg-[#09090b] text-zinc-100">
      <Navbar />

      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 space-y-10">
        <header className="border-b border-zinc-800 pb-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-blue-500/30 bg-blue-500/10 px-3 py-1 text-[11px] font-mono text-blue-300 mb-3">
            <BookOpen className="h-3.5 w-3.5" />
            <span>Developer Documentation</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
            Deploying Applications on AgentCloud
          </h1>
          <p className="mt-2 text-sm text-zinc-400">
            Supported runtimes, security isolation guarantees, database configuration, and webhook automation.
          </p>
        </header>

        <section className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <div className="rounded-lg border border-zinc-800 bg-[#121215] p-5 space-y-3">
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

          <div className="rounded-lg border border-zinc-800 bg-[#121215] p-5 space-y-3">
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

          <div className="rounded-lg border border-zinc-800 bg-[#121215] p-5 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <Database className="h-4 w-4 text-blue-300" />
              <span>3. Secrets & External Databases</span>
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Environment secrets (`DATABASE_URL`, API keys) are encrypted at rest with Fernet (AES-128-CBC + HMAC) and injected into container environments only at runtime. Values are never echoed in API responses or logs. Use the Settings tab to run a live TCP reachability probe on your DB URI before deploying.
            </p>
          </div>

          <div className="rounded-lg border border-zinc-800 bg-[#121215] p-5 space-y-3">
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
          <Link href="/projects" className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-[#121215] px-3 py-1.5 text-zinc-200 hover:bg-zinc-900">
            <Terminal className="h-3.5 w-3.5" />
            <span>Open Workspace</span>
          </Link>
        </footer>
      </div>
    </main>
  );
}

