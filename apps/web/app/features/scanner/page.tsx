"use client";

import React from "react";
import { Terminal, Code2, Network } from "lucide-react";
import InteractiveFeatureWorkbench from "@/components/features/InteractiveFeatureWorkbench";
import AstScannerGraphic from "@/components/graphics/AstScannerGraphic";

export default function ScannerFeaturePage() {
  const steps = [
    {
      id: "manifest-discovery",
      number: "01",
      title: "Find the manifests",
      summary: "Locates package manifests and lockfiles for Python, Node.js, Go and Rust.",
      details: "Reads files like requirements.txt, pyproject.toml, package.json, go.mod and Cargo.toml to learn the language, dependencies and install command.",
      tags: ["requirements.txt", "package.json", "go.mod", "Cargo.toml"],
    },
    {
      id: "ast-traversal",
      number: "02",
      title: "Identify the framework and entrypoint",
      summary: "Recognises how your app starts, for example app = FastAPI() served by uvicorn main:app.",
      details: "Supports FastAPI, Django, Flask, Express, NestJS, Next.js, Koa, Gin, Fiber, Echo and Axum, and uses your Dockerfile when there is one.",
      tags: ["FastAPI", "Express", "Next.js", "Gin"],
    },
    {
      id: "port-extraction",
      number: "03",
      title: "Work out the port",
      summary: "Matches the port your server listens on with the one the container exposes.",
      details: "A port mismatch is one of the most common reasons a container builds but never answers. The scanner catches it before the build starts.",
      tags: ["EXPOSE 8000", "app.listen(3000)"],
    },
    {
      id: "secret-audit",
      number: "04",
      title: "List the secrets you need",
      summary: "Finds the environment variables your code reads, so you are only asked for those.",
      details: "Looks for os.getenv, os.environ and process.env lookups and flags any without a value, such as DATABASE_URL or JWT_SECRET.",
      tags: ["os.getenv", "process.env", "DATABASE_URL"],
    },
  ];

  const quickSpecs = [
    { label: "Languages", value: "Python, Node.js, Go, Rust" },
    { label: "Detects", value: "Framework, entrypoint, port" },
    { label: "Flags", value: "Missing secrets" },
  ];

  const tabs = [
    {
      id: "visual-radar",
      label: "Overview",
      icon: Network,
      content: (
        <div className="mx-auto w-full max-w-md py-4 font-sans">
          <div className="mb-5 flex items-center justify-between text-xs">
            <span className="text-zinc-300">Scanning main.py</span>
            <span className="text-zinc-500">28 nodes</span>
          </div>
          <AstScannerGraphic />
          <div className="mt-5 flex items-center justify-between border-t border-line-subtle pt-4 text-xs">
            <span className="font-mono text-zinc-500">Entry: main.py</span>
            <span className="text-success">Parsed</span>
          </div>
        </div>
      ),
    },
    {
      id: "ast-syntax-tree",
      label: "Report",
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
      label: "Scan log",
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
      title="Repository scanner"
      description="Before anything is built, AgentCloud reads your repository to work out what it is, how it starts and what it needs to run. You see the result as a short report before the build begins."
      steps={steps}
      tabs={tabs}
      quickSpecs={quickSpecs}
      nextLink={{ title: "Isolated sandboxes", href: "/features/sandbox" }}
    />
  );
}
