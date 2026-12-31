"use client";

import React from "react";
import { Terminal, Server, HardDrive } from "lucide-react";
import InteractiveFeatureWorkbench from "@/components/features/InteractiveFeatureWorkbench";
import SandboxEnclaveGraphic from "@/components/graphics/SandboxEnclaveGraphic";

export default function SandboxFeaturePage() {
  const steps = [
    {
      id: "ephemeral-container",
      number: "01",
      title: "A fresh container for every build",
      summary: "Each build starts from a clean container on its own Docker network.",
      details: "Containers run unprivileged and are removed when the run ends, so nothing carries over from one build to the next.",
      tags: ["Docker", "Unprivileged", "Automatic cleanup"],
    },
    {
      id: "cgroup-quotas",
      number: "02",
      title: "Hard resource limits",
      summary: "1 CPU, 512 MB of memory and 100 processes per build by default.",
      details: "The container runtime enforces the limits, so a runaway build stops at its own ceiling instead of slowing down other apps.",
      tags: ["1 CPU", "512 MB", "100 processes"],
    },
    {
      id: "health-check",
      number: "03",
      title: "A real health check",
      summary: "Your app has to start and answer HTTP requests, not just compile.",
      details: "AgentCloud waits for the server to listen on its port and then probes it. A build that compiles but never responds counts as a failure.",
      tags: ["HTTP probe", "30 s command timeout"],
    },
    {
      id: "log-streaming",
      number: "04",
      title: "Live logs",
      summary: "Build and runtime output streams to your browser as it happens.",
      details: "Logs arrive over Server-Sent Events with ANSI colours preserved, so you see the same output you would in a terminal.",
      tags: ["Server-Sent Events", "ANSI colours"],
    },
  ];

  const quickSpecs = [
    { label: "CPU (default)", value: "1 core" },
    { label: "Memory (default)", value: "512 MB" },
    { label: "Processes (default)", value: "100" },
  ];

  const tabs = [
    {
      id: "visual-enclave",
      label: "Overview",
      icon: Server,
      content: (
        <div className="mx-auto w-full max-w-md py-4 font-sans">
          <div className="mb-5 flex items-center justify-between text-xs">
            <span className="text-zinc-300">Container sbx-8f4b1e2a</span>
            <span className="text-zinc-500">512 MB limit</span>
          </div>
          <SandboxEnclaveGraphic />
          <div className="mt-5 flex items-center justify-between border-t border-line-subtle pt-4 text-xs">
            <span className="font-mono text-zinc-500">Image: python:3.11-slim</span>
            <span className="text-info">Running health check</span>
          </div>
        </div>
      ),
    },
    {
      id: "live-ansi-telemetry",
      label: "Build log",
      icon: Terminal,
      content: (
        <div className="space-y-1 font-mono text-xs">
          <p className="text-zinc-500">{"// Real-Time Container stdout/stderr Stream"}</p>
          <p className="text-zinc-400">
            <span className="text-zinc-600">[17:21:04.112]</span> $ pytest -v --maxfail=1
          </p>
          <p className="text-zinc-400">
            <span className="text-zinc-600">[17:21:04.150]</span> ============================= test session starts ==============================
          </p>
          <p className="text-zinc-400">
            <span className="text-zinc-600">[17:21:04.152]</span> platform linux -- Python 3.11.9, pytest-8.3.4, pluggy-1.5.0
          </p>
          <p className="text-zinc-400">
            <span className="text-zinc-600">[17:21:04.155]</span> rootdir: /workspace, configfile: pyproject.toml
          </p>
          <p className="text-zinc-400">
            <span className="text-zinc-600">[17:21:04.220]</span> collected 24 items
          </p>
          <p className="text-zinc-300">
            <span className="text-zinc-600">[17:21:04.301]</span> tests/test_api_health.py::test_health_status <span className="text-emerald-400 font-bold">PASSED [  4%]</span>
          </p>
          <p className="text-zinc-300">
            <span className="text-zinc-600">[17:21:04.340]</span> tests/test_api_health.py::test_database_ping <span className="text-emerald-400 font-bold">PASSED [  8%]</span>
          </p>
          <p className="text-zinc-300">
            <span className="text-zinc-600">[17:21:04.380]</span> tests/test_projects.py::test_project_crud <span className="text-emerald-400 font-bold">PASSED [ 12%]</span>
          </p>
          <p className="text-zinc-300">
            <span className="text-zinc-600">[17:21:04.440]</span> tests/test_scanner.py::test_ast_parsing <span className="text-emerald-400 font-bold">PASSED [ 16%]</span>
          </p>
          <p className="text-blue-400 font-semibold pt-1">
            <span className="text-zinc-600">[17:21:04.620]</span> ========================= 24 passed in 0.42s =========================
          </p>
        </div>
      ),
    },
    {
      id: "cgroup-stats",
      label: "Resource limits",
      icon: HardDrive,
      content: (
        <div className="space-y-3 font-mono text-xs">
          <p className="text-zinc-500">{"// Kernel Cgroup Enclave Statistics"}</p>
          <div className="rounded-lg border border-zinc-800 bg-canvas p-3 space-y-2">
            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-zinc-400">RAM Allocation (cgroup.memory)</span>
                <span className="text-blue-400">142 MB / 512 MB (27%)</span>
              </div>
              <div className="h-1.5 w-full bg-zinc-800 rounded-full overflow-hidden">
                <div className="h-full bg-blue-500 rounded-full w-[27%]" />
              </div>
            </div>

            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-zinc-400">CPU Throttling (cpu.cfs_quota_us)</span>
                <span className="text-emerald-400">1.0 vCPU (0 throttle events)</span>
              </div>
              <div className="h-1.5 w-full bg-zinc-800 rounded-full overflow-hidden">
                <div className="h-full bg-emerald-500 rounded-full w-[18%]" />
              </div>
            </div>

            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-zinc-400">Process Count (pids.current)</span>
                <span className="text-zinc-300">18 / 100 PIDs</span>
              </div>
              <div className="h-1.5 w-full bg-zinc-800 rounded-full overflow-hidden">
                <div className="h-full bg-zinc-400 rounded-full w-[18%]" />
              </div>
            </div>
          </div>
          <p className="text-[11px] text-zinc-400">
            Network Egress: <span className="text-emerald-400">HOST-ISOLATED</span> | Root FS: <span className="text-emerald-400">READ-ONLY</span>
          </p>
        </div>
      ),
    },
  ];

  return (
    <InteractiveFeatureWorkbench
      phaseNumber="02"
      title="Isolated sandboxes"
      description="Every build runs in its own container with fixed resource limits, and has to pass a real HTTP health check before it gets anywhere near production."
      steps={steps}
      tabs={tabs}
      quickSpecs={quickSpecs}
      prevLink={{ title: "Repository scanner", href: "/features/scanner" }}
      nextLink={{ title: "AI repair", href: "/features/remediation" }}
    />
  );
}
