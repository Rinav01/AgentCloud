import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import Navbar from "@/components/layout/Navbar";

export default function LegalCompliancePage() {
  return (
    <main className="min-h-screen bg-[#09090b] text-zinc-100">
      <Navbar />

      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 space-y-8">
        <header className="border-b border-zinc-800 pb-5">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-[#121215] px-3 py-1 text-[11px] font-mono text-zinc-300 mb-3">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            <span>Trust, Privacy & Terms</span>
          </div>
          <h1 className="text-2xl font-semibold text-zinc-100">
            Terms of Service & Data Retention Policy
          </h1>
        </header>

        <section className="space-y-4 text-xs text-zinc-400 leading-relaxed">
          <div className="rounded-lg border border-zinc-800 bg-[#121215] p-5 space-y-2">
            <h2 className="text-sm font-semibold text-zinc-100">1. Repository & Code Handling</h2>
            <p>
              Source repositories are cloned ephemerally inside sandboxed workspaces strictly for static readiness analysis, container image builds, and pre-deployment verification. Sandboxes are deleted upon pipeline completion or cancellation.
            </p>
          </div>

          <div className="rounded-lg border border-zinc-800 bg-[#121215] p-5 space-y-2">
            <h2 className="text-sm font-semibold text-zinc-100">2. Secrets & Credential Protection</h2>
            <p>
              User-provided environment variables and connection strings are encrypted using Fernet symmetric encryption before persistence in PostgreSQL. Secret values are redacted before passing diffs or logs to AI remediation models or API responses.
            </p>
          </div>

          <div className="rounded-lg border border-zinc-800 bg-[#121215] p-5 space-y-2">
            <h2 className="text-sm font-semibold text-zinc-100">3. Telemetry & Log Retention</h2>
            <p>
              Per-project CPU, memory, health probe metrics, and alert audit records are retained for 7 days by default to support deployment diagnostics. Deleting a deployment removes its containers, images, secrets, and associated metadata.
            </p>
          </div>
        </section>

        <footer className="flex items-center gap-4 border-t border-zinc-800 pt-5 text-xs text-zinc-500">
          <Link href="/docs" className="text-blue-400 hover:underline">Developer Docs</Link>
          <Link href="/status" className="hover:text-zinc-300">Platform Status</Link>
        </footer>
      </div>
    </main>
  );
}

