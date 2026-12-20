"use client";

import React from "react";
import { Code2, GitCompare, GitPullRequest } from "lucide-react";
import InteractiveFeatureWorkbench from "@/components/features/InteractiveFeatureWorkbench";
import RemediationLoopGraphic from "@/components/graphics/RemediationLoopGraphic";

export default function RemediationFeaturePage() {
  const steps = [
    {
      id: "fault-localization",
      number: "01",
      title: "Find the root cause",
      summary: "Reads build logs and tracebacks to pinpoint where things went wrong.",
      details: "The agent can open files and inspect logs through tool calls, so its diagnosis is grounded in your actual code rather than a guess.",
      tags: ["Logs", "Tracebacks", "File inspection"],
    },
    {
      id: "diff-synthesis",
      number: "02",
      title: "Propose a minimal fix",
      summary: "Writes the smallest change that addresses the cause.",
      details: "Fixes are kept small on purpose so they are easy to review. The agent gets up to three attempts per failure.",
      tags: ["Minimal diff", "Up to 3 attempts"],
    },
    {
      id: "sandbox-reverification",
      number: "03",
      title: "Re-test in the sandbox",
      summary: "Every proposed fix is rebuilt and health-checked before it counts.",
      details: "If a fix doesn't pass, the agent uses the new failure output for its next attempt. After three attempts it stops and hands the problem back to you with the last error.",
      tags: ["Rebuild", "Health check"],
    },
    {
      id: "diff-output",
      number: "04",
      title: "Review the change",
      summary: "The verified fix is shown as a standard unified diff.",
      details: "You can see exactly what changed in each file before you approve the deploy.",
      tags: ["Unified diff"],
    },
  ];

  const quickSpecs = [
    { label: "Attempts", value: "Up to 3 per failure" },
    { label: "Output", value: "Unified diff" },
    { label: "Verified by", value: "Sandbox re-test" },
  ];

  const tabs = [
    {
      id: "visual-loop",
      label: "Overview",
      icon: GitPullRequest,
      content: (
        <div className="mx-auto w-full max-w-md py-4 font-sans">
          <div className="mb-5 flex items-center justify-between text-xs">
            <span className="text-zinc-300">Repair agent</span>
            <span className="text-zinc-500">Attempt 1 of 3</span>
          </div>
          <RemediationLoopGraphic />
          <div className="mt-5 flex items-center justify-between border-t border-line-subtle pt-4 text-xs">
            <span className="font-mono text-zinc-500">Files: Dockerfile, main.py</span>
            <span className="text-ai">Fix proposed</span>
          </div>
        </div>
      ),
    },
    {
      id: "unified-diff",
      label: "Diff",
      icon: GitCompare,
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
      label: "Diagnosis",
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
      title="AI repair"
      description="When a build or health check fails, an AI agent diagnoses the problem from the logs and your code, proposes a minimal fix, and proves it works in the sandbox before you see it."
      steps={steps}
      tabs={tabs}
      quickSpecs={quickSpecs}
      prevLink={{ title: "Isolated sandboxes", href: "/features/sandbox" }}
      nextLink={{ title: "Sign-off and release", href: "/features/gatekeeper" }}
    />
  );
}
