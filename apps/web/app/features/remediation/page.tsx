"use client";

import React from "react";
import { Sparkles, RefreshCw, Code2, Bot, GitCompare, GitPullRequest, FileDiff, CheckCircle2 } from "lucide-react";
import InteractiveFeatureWorkbench from "@/components/features/InteractiveFeatureWorkbench";
import RemediationLoopGraphic from "@/components/graphics/RemediationLoopGraphic";

export default function RemediationFeaturePage() {
  const steps = [
    {
      id: "traceback-localization",
      number: "01",
      title: "Traceback Triangulation & Fault Localization",
      summary: "Isolates the root-cause failure point from compiler logs and test runner tracebacks.",
      details:
        "Parses stderr, missing module exceptions, and container exit codes (e.g. exit 124, ModuleNotFoundError, or port collisions) to locate the exact source file and line requiring repair.",
      tags: ["Traceback", "Root-Cause", "AST Context"],
    },
    {
      id: "diff-synthesis",
      number: "02",
      title: "Context-Constrained Diff Synthesis",
      summary: "Synthesizes minimal code patches constrained to a strict 3-attempt budget.",
      details:
        "Feeds localized error tracebacks and relevant repository AST slices into the remediation agent to generate clean, minimal modifications without altering business logic.",
      tags: ["3-Iteration Budget", "Mini-SWE Loop", "Minimal Diffs"],
    },
    {
      id: "sandbox-verification",
      number: "03",
      title: "Closed-Loop Sandbox Re-Verification",
      summary: "Applies the patch in an ephemeral sandbox and executes smoke tests to prevent regressions.",
      details:
        "Every generated fix must pass the test runner and 8-second process watchdog before it is presented to developers, eliminating hallucinated or broken patches.",
      tags: ["Zero Hallucination", "Test Runner", "Regression Safe"],
    },
    {
      id: "git-patch-generation",
      number: "04",
      title: "Cryptographic Git Diff Output",
      summary: "Formats the verified fix as standard unified diffs ready for review or pull requests.",
      details:
        "Generates agent_repair.diff with SHA-256 integrity verification. Developers can inspect side-by-side split diffs, accept the repair, or export directly to GitHub.",
      tags: ["agent_repair.diff", "GitHub PR", "Unified Diff"],
    },
  ];

  const quickSpecs = [
    { label: "Repair Budget", value: "3 Attempts", icon: RefreshCw },
    { label: "Format", value: "Git Diff", icon: FileDiff },
    { label: "Hallucination", value: "0% (Verified)", icon: Bot },
  ];

  const tabs = [
    {
      id: "visual-loop",
      label: "Visual Repair Loop",
      icon: GitPullRequest,
      badge: "SWE-AGENT",
      content: (
        <div className="flex flex-col items-center justify-center py-6">
          <div className="w-full max-w-md rounded-lg border border-zinc-800 bg-[#09090c] p-6 shadow-inner">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-zinc-800/80 font-mono text-[11px]">
              <span className="text-indigo-400 font-semibold flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-indigo-400 animate-ping" />
                AUTONOMOUS_REPAIR_ENGINE
              </span>
              <span className="text-zinc-500">CYCLE: 1 OF 3</span>
            </div>
            <RemediationLoopGraphic />
            <div className="mt-4 pt-3 border-t border-zinc-800/80 flex items-center justify-between font-mono text-[10px] text-zinc-400">
              <span>TARGET: Dockerfile + main.py</span>
              <span className="text-emerald-400">STATUS: FIX_SYNTHESIZED</span>
            </div>
          </div>
        </div>
      ),
    },
    {
      id: "unified-diff",
      label: "Unified Git Diff",
      icon: GitCompare,
      badge: "PATCH",
      content: (
        <div className="space-y-1 font-mono text-xs">
          <p className="text-zinc-500">{"// Synthesized Patch: agent_repair.diff (SHA: 8f42e1)"}</p>
          <p className="text-zinc-400">diff --git a/Dockerfile b/Dockerfile</p>
          <p className="text-zinc-400">index 4b829ef..9102c4a 100644</p>
          <p className="text-zinc-500">--- a/Dockerfile</p>
          <p className="text-zinc-500">+++ b/Dockerfile</p>
          <p className="text-blue-400">@@ -12,7 +12,7 @@ WORKDIR /app</p>
          <p className="text-red-400 bg-red-950/30 px-1 rounded">- EXPOSE 3000</p>
          <p className="text-emerald-400 bg-emerald-950/30 px-1 rounded">+ EXPOSE 8000</p>
          <p className="text-zinc-400"> ENV PORT=8000</p>
          <p className="text-blue-400">@@ -18,4 +18,4 @@ USER appdev</p>
          <p className="text-red-400 bg-red-950/30 px-1 rounded">- CMD [&quot;python&quot;, &quot;server.py&quot;]</p>
          <p className="text-emerald-400 bg-emerald-950/30 px-1 rounded">+ CMD [&quot;uvicorn&quot;, &quot;app.main:app&quot;, &quot;--host&quot;, &quot;0.0.0.0&quot;, &quot;--port&quot;, &quot;8000&quot;]</p>
          <p className="text-zinc-500 pt-2">{"// Patch Verification Status: PASS (24/24 smoke tests passed)"}</p>
        </div>
      ),
    },
    {
      id: "traceback-diagnosis",
      label: "Failure Diagnosis Log",
      icon: Code2,
      content: (
        <div className="space-y-1 font-mono text-xs">
          <p className="text-zinc-500">{"// Root-Cause Error Localization Triangulation"}</p>
          <p className="text-red-400 font-semibold">
            ERROR: Application exited immediately (exit_code=1)
          </p>
          <p className="text-zinc-400">
            [FATAL] Error starting application: Address already in use or port binding failure.
          </p>
          <p className="text-zinc-400">
            [ANALYSIS] Discrepancy detected:
          </p>
          <p className="pl-4 text-zinc-300">
            • Dockerfile instruction declared: <span className="text-red-400">EXPOSE 3000</span>
          </p>
          <p className="pl-4 text-zinc-300">
            • FastAPI app instantiated with port: <span className="text-emerald-400">8000</span>
          </p>
          <p className="text-indigo-400 pt-1">
            [REMEDIATION] Synthesizing minimal unified patch to align container port binding...
          </p>
          <p className="text-emerald-400">
            [VERIFICATION] Sandbox rebuild with patch applied: PASS (Health endpoint returned HTTP 200).
          </p>
        </div>
      ),
    },
  ];

  return (
    <InteractiveFeatureWorkbench
      phaseNumber="03"
      phaseBadge="PHASE 03 • AUTONOMOUS REPAIR LOOP"
      accentColor="purple"
      title="Autonomous AI Remediation"
      description="When build or test failures occur in the sandbox, AgentCloud enters an iterative repair loop (up to 3 attempts). It analyzes compiler errors and test tracebacks, synthesizes a minimal patch diff, and automatically tests the fix before human sign-off."
      steps={steps}
      tabs={tabs}
      quickSpecs={quickSpecs}
      prevLink={{
        title: "02. Ephemeral Sandboxes",
        href: "/features/sandbox",
      }}
      nextLink={{
        title: "04. Gatekeeper",
        href: "/features/gatekeeper",
      }}
    />
  );
}
