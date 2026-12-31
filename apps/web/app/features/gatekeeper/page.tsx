"use client";

import React from "react";
import { ShieldCheck, FileCheck, Server } from "lucide-react";
import InteractiveFeatureWorkbench from "@/components/features/InteractiveFeatureWorkbench";
import GatekeeperDigestGraphic from "@/components/graphics/GatekeeperDigestGraphic";

export default function GatekeeperFeaturePage() {
  const steps = [
    {
      id: "artifact-lock",
      number: "01",
      title: "Hash what was tested",
      summary: "A SHA-256 hash is computed over the workspace that passed the sandbox.",
      details: "The hash identifies the exact code that was built and health-checked, so any later change produces a different hash.",
      tags: ["SHA-256"],
    },
    {
      id: "human-approval",
      number: "02",
      title: "Approve, or ship automatically",
      summary: "Sign-off is optional.",
      details: "When it is on, the deploy pauses until someone approves it. The approval is stored with the hash and written to the audit log.",
      tags: ["Optional", "Audit log"],
    },
    {
      id: "promotion",
      number: "03",
      title: "Release what was approved",
      summary: "The release references the approved hash.",
      details: "You can always trace a live app back to the exact code that was tested and approved.",
      tags: ["Traceable releases"],
    },
    {
      id: "ingress",
      number: "04",
      title: "Route it on HTTPS",
      summary: "Your app gets its own HTTPS subdomain once it is live.",
      details: "Routing is updated automatically through the platform's reverse proxy, and health monitoring starts as soon as traffic is routed.",
      tags: ["HTTPS", "Subdomain", "Health monitoring"],
    },
  ];

  const quickSpecs = [
    { label: "Integrity", value: "SHA-256 code hash" },
    { label: "Approval", value: "Optional" },
    { label: "Routing", value: "HTTPS subdomain" },
  ];

  const tabs = [
    {
      id: "visual-gate",
      label: "Overview",
      icon: ShieldCheck,
      content: (
        <div className="mx-auto w-full max-w-md py-4 font-sans">
          <div className="mb-5 flex items-center justify-between text-xs">
            <span className="text-zinc-300">Release sign-off</span>
            <span className="text-zinc-500">Routed</span>
          </div>
          <GatekeeperDigestGraphic />
          <div className="mt-5 flex items-center justify-between border-t border-line-subtle pt-4 text-xs">
            <span className="font-mono text-zinc-500">sha256:7f8a91c0e2…</span>
            <span className="text-success">Approved</span>
          </div>
        </div>
      ),
    },
    {
      id: "audit-certificate",
      label: "Approval record",
      icon: FileCheck,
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
      label: "Routing config",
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
      title="Sign-off and release"
      description="Before an app goes live you can review and approve it. The approval is tied to a hash of the exact code that passed testing, and every release can be traced back to it."
      steps={steps}
      tabs={tabs}
      quickSpecs={quickSpecs}
      prevLink={{ title: "AI repair", href: "/features/remediation" }}
    />
  );
}
