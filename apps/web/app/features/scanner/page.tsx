"use client";

import React from "react";
import { FolderGit2, Cpu, ShieldAlert, Layers, Terminal, Code2, Network, FileCode } from "lucide-react";
import InteractiveFeatureWorkbench from "@/components/features/InteractiveFeatureWorkbench";
import AstScannerGraphic from "@/components/graphics/AstScannerGraphic";

export default function ScannerFeaturePage() {
  const steps = [
    {
      id: "manifest-discovery",
      number: "01",
      title: "Dependency Manifest Discovery",
      summary: "Automatically detects project manifests across Python, Node.js, and Golang.",
      details:
        "Parses pyproject.toml, package.json, requirements.txt, and go.mod to extract exact package versions, lockfiles, and required system C-bindings without invoking user scripts.",
      tags: ["pyproject.toml", "package.json", "lockfile", "AST"],
    },
    {
      id: "ast-traversal",
      number: "02",
      title: "AST Syntax Tree Traversal",
      summary: "Walks the abstract syntax tree to identify framework instantiations and entrypoints.",
      details:
        "Uses Python AST visitors and TypeScript tree-sitter parsers to locate FastAPI() / Express() instantiations, server routes, app listeners, and CLI entrypoint commands (e.g. uvicorn main:app).",
      tags: ["FastAPI", "Next.js", "Express", "Flask"],
    },
    {
      id: "port-extraction",
      number: "03",
      title: "Port & Protocol Extraction",
      summary: "Resolves container port discrepancies between Dockerfile EXPOSE and server bindings.",
      details:
        "Detects port arguments in app.listen(3000) or uvicorn.run(port=8000), cross-referencing with Dockerfile EXPOSE instructions to eliminate unreachable container port mismatches.",
      tags: ["EXPOSE 8000", "PORT 3000", "TCP/HTTP"],
    },
    {
      id: "secret-audit",
      number: "04",
      title: "Secret & Environment Audit",
      summary: "Audits os.environ lookups against declared environment keys to prevent runtime crash-loops.",
      details:
        "Scans for mandatory process.env and os.getenv() invocations to flag missing database URIs, API keys, and JWT secrets before any compute or container build starts.",
      tags: ["os.environ", "JWT_SECRET", "DATABASE_URL"],
    },
  ];

  const quickSpecs = [
    { label: "Scan Time", value: "<240ms", icon: Cpu },
    { label: "Supported", value: "6+ Stacks", icon: Layers },
    { label: "Exec Risk", value: "0% (Static)", icon: ShieldAlert },
  ];

  const tabs = [
    {
      id: "visual-radar",
      label: "Visual AST Radar",
      icon: Network,
      badge: "LIVE",
      content: (
        <div className="flex flex-col items-center justify-center py-6">
          <div className="w-full max-w-md rounded-lg border border-zinc-800 bg-[#09090c] p-6 shadow-inner">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-zinc-800/80 font-mono text-[11px]">
              <span className="text-blue-400 font-semibold flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-blue-400 animate-ping" />
                AST_SYNTAX_SCAN_STREAM
              </span>
              <span className="text-zinc-500">NODES: 28</span>
            </div>
            <AstScannerGraphic />
            <div className="mt-4 pt-3 border-t border-zinc-800/80 flex items-center justify-between font-mono text-[10px] text-zinc-400">
              <span>ROOT: module(main.py)</span>
              <span className="text-emerald-400">STATUS: PARSED_CLEAN</span>
            </div>
          </div>
        </div>
      ),
    },
    {
      id: "ast-syntax-tree",
      label: "Parsed AST Syntax JSON",
      icon: Code2,
      content: (
        <div className="space-y-1 font-mono text-xs">
          <p className="text-zinc-500">{"// Abstract Syntax Tree Inspection Dump"}</p>
          <p className="text-blue-400">&#123;</p>
          <p className="pl-4 text-zinc-300">
            &quot;entrypoint&quot;: <span className="text-emerald-300">&quot;main.py&quot;</span>,
          </p>
          <p className="pl-4 text-zinc-300">
            &quot;framework&quot;: &#123;
          </p>
          <p className="pl-8 text-zinc-300">
            &quot;type&quot;: <span className="text-emerald-300">&quot;FastAPI&quot;</span>,
          </p>
          <p className="pl-8 text-zinc-300">
            &quot;version_constraint&quot;: <span className="text-emerald-300">&quot;&gt;=0.115.0&quot;</span>,
          </p>
          <p className="pl-8 text-zinc-300">
            &quot;app_instance&quot;: <span className="text-emerald-300">&quot;app = FastAPI()&quot;</span>
          </p>
          <p className="pl-4 text-zinc-300">&#125;,</p>
          <p className="pl-4 text-zinc-300">
            &quot;ports&quot;: &#123;
          </p>
          <p className="pl-8 text-zinc-300">
            &quot;detected&quot;: <span className="text-blue-300">[8000]</span>,
          </p>
          <p className="pl-8 text-zinc-300">
            &quot;bind_address&quot;: <span className="text-emerald-300">&quot;0.0.0.0&quot;</span>,
          </p>
          <p className="pl-8 text-zinc-300">
            &quot;dockerfile_mismatch&quot;: <span className="text-indigo-400">false</span>
          </p>
          <p className="pl-4 text-zinc-300">&#125;,</p>
          <p className="pl-4 text-zinc-300">
            &quot;secrets_detected&quot;: [
          </p>
          <p className="pl-8 text-zinc-300">
            &#123; &quot;key&quot;: <span className="text-emerald-300">&quot;DATABASE_URL&quot;</span>, &quot;required&quot;: true, &quot;provided&quot;: true &#125;,
          </p>
          <p className="pl-8 text-zinc-300">
            &#123; &quot;key&quot;: <span className="text-emerald-300">&quot;JWT_SECRET&quot;</span>, &quot;required&quot;: true, &quot;provided&quot;: true &#125;
          </p>
          <p className="pl-4 text-zinc-300">]</p>
          <p className="text-blue-400">&#125;</p>
        </div>
      ),
    },
    {
      id: "telemetry-log",
      label: "Live Telemetry Log",
      icon: Terminal,
      content: (
        <div className="space-y-1 font-mono text-xs">
          <p className="text-zinc-500">{"// AgentCloud Static Analyzer Telemetry Stream"}</p>
          <p className="text-zinc-400">
            <span className="text-zinc-600">[00:00.012]</span> [SCANNER] Cloning revision SHA-7002703 (shallow depth=1)...
          </p>
          <p className="text-zinc-400">
            <span className="text-zinc-600">[00:00.064]</span> [SCANNER] Found &apos;requirements.txt&apos; and &apos;Dockerfile&apos;.
          </p>
          <p className="text-blue-400">
            <span className="text-zinc-600">[00:00.098]</span> [AST] Initializing Python AST visitor on 14 source files...
          </p>
          <p className="text-emerald-400">
            <span className="text-zinc-600">[00:00.142]</span> [AST] Framework identified: FastAPI (imported in app/main.py:12)
          </p>
          <p className="text-emerald-400">
            <span className="text-zinc-600">[00:00.180]</span> [AST] Found entrypoint: uvicorn.run(&apos;main:app&apos;, host=&apos;0.0.0.0&apos;, port=8000)
          </p>
          <p className="text-zinc-300">
            <span className="text-zinc-600">[00:00.210]</span> [AUDIT] Checking environment variables against os.environ: 3 required, 3 provided.
          </p>
          <p className="text-blue-400">
            <span className="text-zinc-600">[00:00.238]</span> [VERDICT] AST Static Readiness: PASSED (ready for ephemeral sandbox).
          </p>
        </div>
      ),
    },
  ];

  return (
    <InteractiveFeatureWorkbench
      phaseNumber="01"
      phaseBadge="PHASE 01 • INGESTION & STATIC ANALYSIS"
      accentColor="cyan"
      title="AST & Dependency Scanner"
      description="AgentCloud performs deep static analysis of your repository's Abstract Syntax Tree (AST), parsing framework configs, exposed service ports, database connection requirements, and secret tokens before provisioning any compute."
      steps={steps}
      tabs={tabs}
      quickSpecs={quickSpecs}
      nextLink={{
        title: "02. Ephemeral Sandboxes",
        href: "/features/sandbox",
      }}
    />
  );
}
