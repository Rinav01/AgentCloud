"use client";

import { Activity, Cpu, HardDrive, Layers, Server } from "lucide-react";
import type { HostMetricPoint } from "@/lib/api/types";

export interface HostVitalsSectionProps {
  latestHost: Partial<HostMetricPoint>;
  activeComponentCount: number;
}

export function HostVitalsSection({
  latestHost,
  activeComponentCount,
}: HostVitalsSectionProps) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
      {/* Host CPU */}
      <div className="rounded-lg border border-zinc-800 bg-surface p-3.5 transition-colors hover:border-zinc-700">
        <div className="flex items-center justify-between text-xs text-zinc-400">
          <span className="font-medium">Host CPU Usage</span>
          <Cpu className="h-3.5 w-3.5 text-blue-400" />
        </div>
        <div className="mt-2 flex items-baseline gap-2">
          <span className="font-mono text-xl font-bold tracking-tight text-zinc-100">
            {latestHost.cpu_percent != null
              ? `${latestHost.cpu_percent.toFixed(1)}%`
              : "--"}
          </span>
          <span className="font-mono text-[10px] text-zinc-500">
            {latestHost.cpu_cores ? `${latestHost.cpu_cores} Cores` : ""}
          </span>
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
          <div
            className="h-full rounded-full bg-blue-400 transition-[color,background-color,border-color,opacity,transform,box-shadow] duration-500"
            style={{ width: `${Math.min(latestHost.cpu_percent || 0, 100)}%` }}
          />
        </div>
      </div>

      {/* Host RAM */}
      <div className="rounded-lg border border-zinc-800 bg-surface p-3.5 transition-colors hover:border-zinc-700">
        <div className="flex items-center justify-between text-xs text-zinc-400">
          <span className="font-medium">Host Memory (RAM)</span>
          <Layers className="h-3.5 w-3.5 text-indigo-400" />
        </div>
        <div className="mt-2 flex items-baseline gap-2">
          <span className="font-mono text-xl font-bold tracking-tight text-zinc-100">
            {latestHost.memory_percent != null
              ? `${latestHost.memory_percent.toFixed(1)}%`
              : "--"}
          </span>
          <span className="font-mono text-[10px] text-zinc-500">
            {latestHost.memory_used_mb != null
              ? `${Math.round(latestHost.memory_used_mb)} / ${Math.round(
                  latestHost.memory_total_mb || 0
                )} MB`
              : ""}
          </span>
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
          <div
            className="h-full rounded-full bg-indigo-400 transition-[color,background-color,border-color,opacity,transform,box-shadow] duration-500"
            style={{ width: `${Math.min(latestHost.memory_percent || 0, 100)}%` }}
          />
        </div>
      </div>

      {/* Host Disk */}
      <div className="rounded-lg border border-zinc-800 bg-surface p-3.5 transition-colors hover:border-zinc-700">
        <div className="flex items-center justify-between text-xs text-zinc-400">
          <span className="font-medium">Host Disk Usage</span>
          <HardDrive className="h-3.5 w-3.5 text-blue-300" />
        </div>
        <div className="mt-2 flex items-baseline gap-2">
          <span className="font-mono text-xl font-bold tracking-tight text-zinc-100">
            {latestHost.disk_percent != null
              ? `${latestHost.disk_percent.toFixed(1)}%`
              : "--"}
          </span>
          <span className="font-mono text-[10px] text-zinc-500">
            {latestHost.disk_used_gb != null
              ? `${latestHost.disk_used_gb.toFixed(0)} / ${latestHost.disk_total_gb?.toFixed(
                  0
                )} GB`
              : ""}
          </span>
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
          <div
            className="h-full rounded-full bg-blue-300 transition-[color,background-color,border-color,opacity,transform,box-shadow] duration-500"
            style={{ width: `${Math.min(latestHost.disk_percent || 0, 100)}%` }}
          />
        </div>
      </div>

      {/* Load Average */}
      <div className="rounded-lg border border-zinc-800 bg-surface p-3.5 transition-colors hover:border-zinc-700">
        <div className="flex items-center justify-between text-xs text-zinc-400">
          <span className="font-medium">Load Average</span>
          <Activity className="h-3.5 w-3.5 text-emerald-400" />
        </div>
        <div className="mt-2 flex items-baseline gap-2">
          <span className="font-mono text-xl font-bold tracking-tight text-zinc-100">
            {latestHost.load_1m != null ? latestHost.load_1m.toFixed(2) : "--"}
          </span>
          <span className="font-mono text-[10px] text-zinc-500">
            5m: {latestHost.load_5m?.toFixed(2) ?? "--"} • 15m:{" "}
            {latestHost.load_15m?.toFixed(2) ?? "--"}
          </span>
        </div>
        <div className="mt-2 text-[10px] text-zinc-500 font-mono">
          System run queue load
        </div>
      </div>

      {/* Monitored Containers */}
      <div className="rounded-lg border border-zinc-800 bg-surface p-3.5 transition-colors hover:border-zinc-700">
        <div className="flex items-center justify-between text-xs text-zinc-400">
          <span className="font-medium">Active Components</span>
          <Server className="h-3.5 w-3.5 text-blue-400" />
        </div>
        <div className="mt-2 flex items-baseline gap-2">
          <span className="font-mono text-xl font-bold tracking-tight text-blue-400">
            {activeComponentCount}
          </span>
          <span className="font-mono text-[10px] text-emerald-400">
            Containers Live
          </span>
        </div>
        <div className="mt-2 flex items-center gap-1.5 text-[10px] text-zinc-400">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
          <span>All Health Probes Passing</span>
        </div>
      </div>
    </div>
  );
}
