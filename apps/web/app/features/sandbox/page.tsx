"use client";

import React from "react";
import { Terminal, Cpu, Box, Activity, ShieldCheck, Gauge, Server, HardDrive } from "lucide-react";
import InteractiveFeatureWorkbench from "@/components/features/InteractiveFeatureWorkbench";
import SandboxEnclaveGraphic from "@/components/graphics/SandboxEnclaveGraphic";

export default function SandboxFeaturePage() {
  const steps = [
    {
      id: "ephemeral-provisioning",
      number: "01",
      title: "Ephemeral Container Enclave",
      summary: "Provisions an isolated Docker container with zero persistent host contamination.",
      details:
        "Spins up dedicated container runners (e.g. sbx-8f4b1e2a) configured with non-root security contexts, isolated network bridges, and automatic teardown upon test completion.",
      tags: ["Docker", "Non-Root", "Auto-Teardown"],
    },
    {
      id: "cgroup-limits",
      number: "02",
      title: "Cgroup Resource Caps & Quotas",
      summary: "Enforces hard memory limits (512MB) and 1.0 vCPU throttles via Linux cgroups.",
      details:
        "Prevents fork-bombs, runaway compile loops, and host resource starvation. If memory threshold is approached, the sandbox alerts the orchestration supervisor without crashing the node.",
      tags: ["512MB RAM", "1.0 vCPU", "pids_limit=100"],
    },
    {
      id: "readonly-root",
      number: "03",
      title: "Read-Only Root Filesystem",
      summary: "Guarantees test hermeticity using isolated tmpfs mountpoints.",
      details:
        "System directories (/usr, /etc, /bin) are mounted strictly read-only. Temporary build artifacts and cache directories are isolated in RAM-backed tmpfs mounts.",
      tags: ["read-only", "tmpfs", "hermetic"],
    },
    {
      id: "sse-multiplexing",
      number: "04",
      title: "Real-Time ANSI Log Streaming",
      summary: "Multiplexes live stdout/stderr streams into Redis Pub/Sub directly to the browser.",
      details:
        "Streams test runner output (pytest, npm test, vitest) with ANSI color codes intact over Server-Sent Events with sub-50ms latency.",
      tags: ["Server-Sent Events", "Redis", "sub-50ms"],
    },
  ];

  const quickSpecs = [
    { label: "Memory Cap", value: "512 MB", icon: Cpu },
    { label: "CPU Limit", value: "1.0 vCPU", icon: Gauge },
    { label: "Teardown", value: "100% Auto", icon: Box },
  ];

  const tabs = [
    {
      id: "visual-enclave",
      label: "Visual Enclave",
      icon: Server,
      badge: "ACTIVE",
      content: (
        <div className="flex flex-col items-center justify-center py-6">
          <div className="w-full max-w-md rounded-lg border border-zinc-800 bg-[#09090c] p-6 shadow-inner">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-zinc-800/80 font-mono text-[11px]">
              <span className="text-blue-400 font-semibold flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-blue-400 animate-ping" />
                CONTAINER // sbx-8f4b1e2a
              </span>
              <span className="text-zinc-500">CGROUP: 512MB</span>
            </div>
            <SandboxEnclaveGraphic />
            <div className="mt-4 pt-3 border-t border-zinc-800/80 flex items-center justify-between font-mono text-[10px] text-zinc-400">
              <span>IMAGE: python:3.11-slim</span>
              <span className="text-emerald-400">STATUS: TESTS_RUNNING</span>
            </div>
          </div>
        </div>
      ),
    },
    {
      id: "live-ansi-telemetry",
      label: "Live ANSI Telemetry",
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
      label: "Cgroup Hardware Quotas",
      icon: HardDrive,
      content: (
        <div className="space-y-3 font-mono text-xs">
          <p className="text-zinc-500">{"// Kernel Cgroup Enclave Statistics"}</p>
          <div className="rounded-lg border border-zinc-800 bg-[#09090b] p-3 space-y-2">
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
      phaseBadge="PHASE 02 • EPHEMERAL DOCKER RUNTIME"
      accentColor="blue"
      title="Isolated Ephemeral Sandboxes"
      description="Every Git revision is spun up in an isolated, resource-capped Docker container. AgentCloud runs automated unit and integration smoke tests while multiplexing live ANSI stdout and stderr streams over real-time Server-Sent Events."
      steps={steps}
      tabs={tabs}
      quickSpecs={quickSpecs}
      prevLink={{
        title: "01. AST Scanner",
        href: "/features/scanner",
      }}
      nextLink={{
        title: "03. AI Remediation",
        href: "/features/remediation",
      }}
    />
  );
}
