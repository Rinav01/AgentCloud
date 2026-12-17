"use client";

import { RefreshCw, Terminal } from "lucide-react";
import type { ComponentProcessesResponse } from "@/lib/api/types";

export interface ContainerProcessesSectionProps {
  componentsList: string[];
  selectedProcessContainer: string;
  onSelectContainer: (name: string) => void;
  loadingProcesses: boolean;
  processesData: ComponentProcessesResponse | null;
  onRefresh: () => void;
}

export function ContainerProcessesSection({
  componentsList,
  selectedProcessContainer,
  onSelectContainer,
  loadingProcesses,
  processesData,
  onRefresh,
}: ContainerProcessesSectionProps) {
  return (
    <div
      id="process-inspector"
      className="rounded-lg border border-zinc-800 bg-[#121215] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-3">
        <div>
          <h3 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
            <Terminal className="h-4 w-4 text-blue-400" />
            Component Process Telemetry Drill-Down
          </h3>
          <p className="mt-0.5 text-xs text-zinc-400">
            Inspect child process execution tables inside specific deployment containers via isolated Docker top() probes.
          </p>
        </div>

        {/* Container Selector */}
        <div className="flex items-center gap-2">
          <label className="text-xs text-zinc-400 font-mono">
            Container:
          </label>
          <select
            value={selectedProcessContainer}
            onChange={(e) => onSelectContainer(e.target.value)}
            className="rounded border border-zinc-800 bg-zinc-900 px-3 py-1 font-mono text-xs text-zinc-100 focus:outline-none focus:border-zinc-700"
          >
            {componentsList.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onRefresh}
            className="rounded border border-zinc-800 bg-zinc-900 p-1 text-zinc-400 hover:text-white cursor-pointer"
            title="Refresh process list"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${
                loadingProcesses ? "animate-spin text-blue-400" : ""
              }`}
            />
          </button>
        </div>
      </div>

      {/* Processes Table */}
      <div className="mt-3 overflow-x-auto rounded border border-zinc-800/80 bg-[#0c0c0e]">
        <table className="w-full text-left text-xs tabular-nums">
          <thead>
            <tr className="border-b border-zinc-800 bg-[#141418] font-mono text-[11px] text-zinc-400 uppercase">
              <th className="px-4 py-2.5">PID</th>
              <th className="px-4 py-2.5">Command Line</th>
              <th className="px-4 py-2.5">CPU %</th>
              <th className="px-4 py-2.5">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/60 font-mono">
            {loadingProcesses ? (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-zinc-500">
                  <div className="flex items-center justify-center gap-2">
                    <RefreshCw className="h-4 w-4 animate-spin text-blue-400" />
                    <span>Scanning container process table...</span>
                  </div>
                </td>
              </tr>
            ) : processesData?.processes &&
              processesData.processes.length > 0 ? (
              processesData.processes.map((proc, idx) => (
                <tr
                  key={`${proc.pid}-${idx}`}
                  className="hover:bg-[#18181f] transition-colors"
                >
                  <td className="px-4 py-2.5 text-blue-400 font-semibold">
                    {proc.pid}
                  </td>
                  <td
                    className="px-4 py-2.5 text-zinc-200 max-w-lg truncate"
                    title={proc.command}
                  >
                    {proc.command}
                  </td>
                  <td className="px-4 py-2.5 text-zinc-400">
                    {proc.cpu_percent != null ? `${proc.cpu_percent}%` : "0.0%"}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="rounded bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 text-[10px] text-emerald-400 font-medium">
                      {proc.status || "Running"}
                    </span>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-zinc-500">
                  No active child processes listed for {selectedProcessContainer} or container restricts top() inspection.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
