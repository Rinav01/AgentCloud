"use client";

import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  FolderGit2,
  Terminal,
  Sparkles,
  ShieldCheck,
  CheckCircle2,
  Activity,
} from "lucide-react";
import InteractiveConsolePreview from "@/components/deployment/InteractiveConsolePreview";
import AstScannerGraphic from "@/components/graphics/AstScannerGraphic";
import SandboxEnclaveGraphic from "@/components/graphics/SandboxEnclaveGraphic";
import RemediationLoopGraphic from "@/components/graphics/RemediationLoopGraphic";
import GatekeeperDigestGraphic from "@/components/graphics/GatekeeperDigestGraphic";

const capabilities = [
  {
    code: "01",
    icon: FolderGit2,
    title: "AST & Dependency Scanner",
    target: "/features/scanner",
    graphic: AstScannerGraphic,
    description:
      "Deep static inspection of Python, Node.js, and Docker configurations to detect port mismatches, missing Dockerfiles, and secrets.",
  },
  {
    code: "02",
    icon: Terminal,
    title: "Isolated Ephemeral Sandboxes",
    target: "/features/sandbox",
    graphic: SandboxEnclaveGraphic,
    description:
      "Every revision builds and executes smoke tests inside resource-capped Docker containers with live ANSI stdout/stderr streaming.",
  },
  {
    code: "03",
    icon: Sparkles,
    title: "Autonomous AI Remediation",
    target: "/features/remediation",
    graphic: RemediationLoopGraphic,
    description:
      "Iterative repair loop (up to 3 attempts) synthesizes minimal diffs and verifies fixes against the test runner before human sign-off.",
  },
  {
    code: "04",
    icon: ShieldCheck,
    title: "Cryptographic Gatekeeper",
    target: "/features/gatekeeper",
    graphic: GatekeeperDigestGraphic,
    description:
      "Pre-deployment authorization locks onto verified SHA-256 artifact digests to guarantee zero divergence between test and production.",
  },
];

export default function FeaturesOverviewPage() {
  return (
    <div className="space-y-8">
      {/* Hero Section */}
      <section className="grid items-center gap-8 border-b border-zinc-800 pb-8 lg:grid-cols-12 lg:pb-12">
        <div className="lg:col-span-6 space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-[#121215] px-3 py-1 font-mono text-[11px] text-zinc-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            <span>AUTONOMOUS CLOUD ORCHESTRATION ENGINE</span>
          </div>

          <h1 className="text-3xl font-semibold tracking-tight text-zinc-100 sm:text-4xl lg:text-[40px] lg:leading-[1.15] font-heading">
            Scan, sandbox-test, and remediate deployments in one console.
          </h1>

          <p className="max-w-xl text-sm leading-relaxed text-zinc-400">
            Connect any GitHub repository. AgentCloud provisions an isolated Docker sandbox, runs deep readiness inspections, generates verified patches for build defects, and deploys SHA-256 signed containers.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Link
              href="/signup"
              className="inline-flex h-9 items-center gap-2 rounded-md bg-zinc-100 px-4 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white"
            >
              <span>Get Started Free</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>

            <Link
              href="/login"
              className="inline-flex h-9 items-center gap-2 rounded-md border border-zinc-800 bg-[#121215] px-4 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-700 hover:bg-zinc-900"
            >
              <span>Sign In to Console</span>
            </Link>
          </div>

          {/* Clickable Spec Pills */}
          <div className="flex flex-wrap items-center gap-2.5 font-mono text-xs text-zinc-400 pt-2">
            <Link
              href="/features/scanner"
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-[#121215] px-2.5 py-1 text-[11px] text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              <span>16-State OCC Pipeline</span>
            </Link>
            <Link
              href="/features/sandbox"
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-[#121215] px-2.5 py-1 text-[11px] text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              <span>Real-Time SSE Logs</span>
            </Link>
            <Link
              href="/features/gatekeeper"
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-[#121215] px-2.5 py-1 text-[11px] text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              <span>SHA-256 Gatekeeper</span>
            </Link>
          </div>
        </div>

        {/* High-Density Interactive Console Preview */}
        <div className="lg:col-span-6">
          <InteractiveConsolePreview />
        </div>
      </section>

      {/* Core Platform Capabilities with Custom Animated SVG Architecture Visuals */}
      <section id="features" className="py-4">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
          <div>
            <h2 className="text-lg font-semibold text-zinc-100 font-heading">
              Production Engineering Architecture
            </h2>
            <p className="text-xs text-zinc-400">
              Built for deterministic builds, transparent code diffs, and strict container isolation.
            </p>
          </div>
          <Link
            href="/features/scanner"
            className="font-mono text-xs text-zinc-400 hover:text-zinc-100"
          >
            Read System Specs →
          </Link>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {capabilities.map((cap) => {
            const Icon = cap.icon;
            const Graphic = cap.graphic;

            return (
              <Link
                key={cap.code}
                href={cap.target}
                className="group flex flex-col justify-between rounded-lg border border-zinc-800 bg-[#121215] p-4 transition-all hover:border-zinc-700 hover:bg-[#151518]"
              >
                <div>
                  {/* Header with Icon, Code & Jump Arrow */}
                  <div className="flex items-center justify-between">
                    <span className="flex h-8 w-8 items-center justify-center rounded border border-zinc-700 bg-zinc-900 text-zinc-200 group-hover:border-zinc-600">
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="flex items-center gap-1.5 font-mono text-[11px] text-zinc-500">
                      <span>{cap.code}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-zinc-200" />
                    </div>
                  </div>

                  {/* Custom Animated Technical Vector Asset */}
                  <div className="mt-3.5 mb-3.5">
                    <Graphic />
                  </div>

                  <h3 className="text-sm font-semibold text-zinc-100 group-hover:text-white">
                    {cap.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                    {cap.description}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Footer */}
      <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-zinc-800 pt-6 pb-2 text-xs text-zinc-500">
        <div className="flex items-center gap-2 font-mono text-zinc-300">
          <Activity className="h-3.5 w-3.5 text-emerald-500" />
          <span>AgentCloud Control Plane v2.0</span>
        </div>
        <div className="flex items-center gap-4">
          <Link href="/projects" className="hover:text-zinc-200">
            Projects
          </Link>
          <Link href="/admin" className="hover:text-zinc-200">
            Admin Telemetry
          </Link>
          <Link href="/about" className="hover:text-zinc-200">
            Architecture
          </Link>
          <Link href="/login" className="hover:text-zinc-200">
            Sign In
          </Link>
        </div>
      </footer>
    </div>
  );
}

