"use client";

import React from "react";
import { ShieldCheck, KeyRound, Globe, Award, Lock, FileCheck, CheckCircle2, Server } from "lucide-react";
import InteractiveFeatureWorkbench from "@/components/features/InteractiveFeatureWorkbench";
import GatekeeperDigestGraphic from "@/components/graphics/GatekeeperDigestGraphic";

export default function GatekeeperFeaturePage() {
  const steps = [
    {
      id: "digest-lock",
      number: "01",
      title: "Immutable SHA-256 Artifact Lock",
      summary: "Computes a cryptographic digest over the verified container image.",
      details:
        "Calculates an immutable SHA-256 hash over the verified sandbox image layer stack. Once sealed, no subsequent alterations or builds can change the production container payload.",
      tags: ["SHA-256", "Immutable", "Bit-for-Bit Parity"],
    },
    {
      id: "zero-divergence",
      number: "02",
      title: "Zero-Divergence Promotion Guarantee",
      summary: "Guarantees production environment runs the exact bitstream that passed all sandbox tests.",
      details:
        "Completely eliminates 'works in sandbox, breaks in production' drift by directly tagging and promoting the tested image artifact rather than rebuilding from Git in production.",
      tags: ["Hermetic", "Zero-Drift", "PostgreSQL Persisted"],
    },
    {
      id: "human-signoff",
      number: "03",
      title: "Human-in-the-Loop Approval Sign-Off",
      summary: "Enforces cryptographic signature and role-based developer consent before live traffic promotion.",
      details:
        "Displays the exact Git diff, sandbox test reports, and verified port bindings. A developer signs off before the orchestration engine promotes ingress routing rules.",
      tags: ["RBAC", "Audit Log", "Developer Approval"],
    },
    {
      id: "traefik-ingress",
      number: "04",
      title: "Zero-Downtime Traefik Ingress Hot-Reload",
      summary: "Dynamically reloads reverse proxy routing rules without restarting services or dropping connections.",
      details:
        "Generates dynamic Traefik v3 HTTP router definitions and TLS certificates on the fly. In-flight HTTP requests and active WebSocket connections are seamlessly preserved.",
      tags: ["Traefik v3", "Zero-Downtime", "TLS / HTTPS"],
    },
  ];

  const quickSpecs = [
    { label: "Integrity", value: "SHA-256 Lock", icon: KeyRound },
    { label: "Divergence", value: "0% Bit-for-Bit", icon: Lock },
    { label: "Downtime", value: "0ms (Hot)", icon: Globe },
  ];

  const tabs = [
    {
      id: "visual-gate",
      label: "Visual Security Gate",
      icon: ShieldCheck,
      badge: "LOCKED",
      content: (
        <div className="flex flex-col items-center justify-center py-6">
          <div className="w-full max-w-md rounded-lg border border-zinc-800 bg-[#09090c] p-6 shadow-inner">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-zinc-800/80 font-mono text-[11px]">
              <span className="text-emerald-400 font-semibold flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-400 animate-ping" />
                GATEKEEPER_DIGEST_ENCLAVE
              </span>
              <span className="text-zinc-500">INGRESS: PROMOTED</span>
            </div>
            <GatekeeperDigestGraphic />
            <div className="mt-4 pt-3 border-t border-zinc-800/80 flex items-center justify-between font-mono text-[10px] text-zinc-400">
              <span>SHA256: 7f8a91c0e2...</span>
              <span className="text-emerald-400">STATUS: PRODUCTION_SEALED</span>
            </div>
          </div>
        </div>
      ),
    },
    {
      id: "audit-certificate",
      label: "Cryptographic Certificate",
      icon: FileCheck,
      badge: "SEALED",
      content: (
        <div className="space-y-1 font-mono text-xs">
          <p className="text-zinc-500">{"// AgentCloud Cryptographic Artifact Audit Manifest"}</p>
          <p className="text-emerald-400">&#123;</p>
          <p className="pl-4 text-zinc-300">
            &quot;artifact_id&quot;: <span className="text-blue-300">&quot;ac-art-9821bf84&quot;</span>,
          </p>
          <p className="pl-4 text-zinc-300">
            &quot;sha256_digest&quot;: <span className="text-emerald-300">&quot;sha256:7f8a91c0e283ab45c61234890efba1283749281a98234bc&quot;</span>,
          </p>
          <p className="pl-4 text-zinc-300">
            &quot;commit_sha&quot;: <span className="text-zinc-400">&quot;7002703014c1d3960acc803adc4209ae1b16420b&quot;</span>,
          </p>
          <p className="pl-4 text-zinc-300">
            &quot;sandbox_verification&quot;: &#123;
          </p>
          <p className="pl-8 text-zinc-300">
            &quot;status&quot;: <span className="text-emerald-300">&quot;PASSED&quot;</span>,
          </p>
          <p className="pl-8 text-zinc-300">
            &quot;watchdog_duration&quot;: <span className="text-blue-300">&quot;8000ms&quot;</span>,
          </p>
          <p className="pl-8 text-zinc-300">
            &quot;tests_passed&quot;: <span className="text-emerald-300">24</span>
          </p>
          <p className="pl-4 text-zinc-300">&#125;,</p>
          <p className="pl-4 text-zinc-300">
            &quot;authorization&quot;: &#123;
          </p>
          <p className="pl-8 text-zinc-300">
            &quot;approved_by&quot;: <span className="text-zinc-200">&quot;lead-dev@krs.org&quot;</span>,
          </p>
          <p className="pl-8 text-zinc-300">
            &quot;timestamp&quot;: <span className="text-zinc-400">&quot;2026-11-04T17:28:10Z&quot;</span>
          </p>
          <p className="pl-4 text-zinc-300">&#125;</p>
          <p className="text-emerald-400">&#125;</p>
        </div>
      ),
    },
    {
      id: "traefik-yaml",
      label: "Traefik Dynamic YAML",
      icon: Server,
      content: (
        <div className="space-y-1 font-mono text-xs">
          <p className="text-zinc-500"># Traefik v3 Dynamic HTTP Ingress Route Specification</p>
          <p className="text-blue-400">http:</p>
          <p className="pl-2 text-blue-400">routers:</p>
          <p className="pl-4 text-zinc-300">fastapi-app-router:</p>
          <p className="pl-6 text-zinc-400">rule: &quot;Host(`api.agentcloud.local`)&quot;</p>
          <p className="pl-6 text-zinc-400">service: &quot;fastapi-app-service&quot;</p>
          <p className="pl-6 text-zinc-400">entryPoints: [&quot;websecure&quot;]</p>
          <p className="pl-6 text-emerald-400">tls: &#123; certResolver: &quot;letsencrypt&quot; &#125;</p>
          <p className="pl-2 text-blue-400">services:</p>
          <p className="pl-4 text-zinc-300">fastapi-app-service:</p>
          <p className="pl-6 text-zinc-400">loadBalancer:</p>
          <p className="pl-8 text-zinc-400">servers:</p>
          <p className="pl-10 text-emerald-300">- url: &quot;http://10.0.4.12:8000&quot;</p>
          <p className="pl-8 text-zinc-400">healthCheck:</p>
          <p className="pl-10 text-zinc-300">path: &quot;/healthz&quot;</p>
          <p className="pl-10 text-zinc-300">interval: &quot;5s&quot;</p>
        </div>
      ),
    },
  ];

  return (
    <InteractiveFeatureWorkbench
      phaseNumber="04"
      phaseBadge="PHASE 04 • CRYPTOGRAPHIC SIGN-OFF & INGRESS"
      accentColor="emerald"
      title="Cryptographic Gatekeeper"
      description="Zero divergence between sandbox testing and live production. AgentCloud seals the verified container artifact under an immutable SHA-256 digest, enforcing human-in-the-loop sign-off before hot-reloading Traefik dynamic reverse proxy ingress routes."
      steps={steps}
      tabs={tabs}
      quickSpecs={quickSpecs}
      prevLink={{
        title: "03. AI Remediation",
        href: "/features/remediation",
      }}
    />
  );
}
