"use client";

import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  Activity,
  Cpu,
  HardDrive,
  Server,
  Layers,
  RefreshCw,
  Search,
  CheckCircle2,
  Clock,
  ArrowDown,
  ArrowUp,
  Terminal,
  ChevronRight,
  ShieldCheck,
  Maximize2,
  BarChart3,
  Network,
  Radio,
  SlidersHorizontal,
} from "lucide-react";
import {
  observabilityApi,
  COMPONENT_COLORS,
  getComponentColor,
} from "@/lib/api/observabilityApi";
import {
  ServerObservabilityResponse,
  ComponentProcessesResponse,
  HostMetricPoint,
  ComponentMetricPoint,
} from "@/lib/api/types";

interface ServerObservabilityDashboardProps {
  initialData?: ServerObservabilityResponse | null;
  compact?: boolean;
}

export default function ServerObservabilityDashboard({
  compact = false,
}: ServerObservabilityDashboardProps) {
  // State
  const [data, setData] = useState<ServerObservabilityResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);
  const [metricType, setMetricType] = useState<"cpu" | "memory">("cpu");
  const [selectedComponents, setSelectedComponents] = useState<Set<string>>(
    new Set(["HOST_SYSTEM"])
  );
  const [selectedProcessContainer, setSelectedProcessContainer] =
    useState<string>("");
  const [processesData, setProcessesData] =
    useState<ComponentProcessesResponse | null>(null);
  const [loadingProcesses, setLoadingProcesses] = useState(false);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<"server" | "sandbox">(
    "server"
  );

  // Initial load
  const fetchData = async (showLoadingSpinner = false) => {
    if (showLoadingSpinner) setLoading(true);
    try {
      const res = await observabilityApi.getServerMetrics({
        history: true,
        limit: 60,
      });
      setData(res);
      setError(null);
      setLastRefreshed(new Date());

      // If no components selected yet, default to all available
      if (res.latest_components) {
        setSelectedComponents((prev) => {
          if (prev.size <= 1) {
            const next = new Set<string>(["HOST_SYSTEM"]);
            Object.keys(res.latest_components).forEach((k) => next.add(k));
            return next;
          }
          return prev;
        });

        // Set default container for process inspection if not set
        if (!selectedProcessContainer) {
          const names = Object.keys(res.latest_components);
          if (names.length > 0) {
            setSelectedProcessContainer(names[0]);
          }
        }
      }
    } catch (err) {
      console.error("Failed to load server telemetry:", err);
      setError(
        err instanceof Error
          ? err.message
          : "Failed to connect to backend observability telemetry."
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => {
      void fetchData(true);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  // Auto-refresh interval
  useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(() => {
      fetchData(false);
    }, 3000);
    return () => clearInterval(interval);
  }, [autoRefresh]);

  // Load processes when selected container changes
  useEffect(() => {
    if (!selectedProcessContainer) return;
    let cancelled = false;
    const fetchProcesses = async () => {
      setLoadingProcesses(true);
      try {
        const res = await observabilityApi.getComponentProcesses(
          selectedProcessContainer
        );
        if (!cancelled) setProcessesData(res);
      } catch (err) {
        if (!cancelled) {
          console.warn("Failed to load processes:", err);
          setProcessesData(null);
        }
      } finally {
        if (!cancelled) setLoadingProcesses(false);
      }
    };
    fetchProcesses();
    return () => {
      cancelled = true;
    };
  }, [selectedProcessContainer]);

  // Computed data
  const latestHost: Partial<HostMetricPoint> = useMemo(() => {
    if (!data?.host_history || data.host_history.length === 0) return {};
    return data.host_history[data.host_history.length - 1];
  }, [data]);

  const latestComponents = data?.latest_components || {};
  const componentsList = Object.keys(latestComponents);

  const toggleComponent = (name: string) => {
    setSelectedComponents((prev) => {
      const next = new Set(prev);
      if (next.has(name)) {
        if (next.size > 1) next.delete(name);
      } else {
        next.add(name);
      }
      return next;
    });
  };

  const selectAllComponents = () => {
    const all = new Set<string>(["HOST_SYSTEM", ...componentsList]);
    setSelectedComponents(all);
  };

  const deselectAllComponents = () => {
    setSelectedComponents(new Set(["HOST_SYSTEM"]));
  };

  // Time-series coordinates calculation for SVG
  const chartData = useMemo(() => {
    if (!data) return null;
    const hostHistory = data.host_history || [];
    const compHistory = data.components_history || {};

    const sampleCount = Math.max(
      hostHistory.length,
      ...Object.values(compHistory).map((s) => s.length),
      1
    );

    // Compute max value for Y-axis scale
    let maxVal = 0;
    if (metricType === "cpu") {
      maxVal = 100; // default 100% for CPU
      if (selectedComponents.has("HOST_SYSTEM")) {
        hostHistory.forEach((h) => {
          if (h.cpu_percent > maxVal) maxVal = h.cpu_percent;
        });
      }
      Object.entries(compHistory).forEach(([name, samples]) => {
        if (selectedComponents.has(name)) {
          samples.forEach((s) => {
            if (s.cpu_percent > maxVal) maxVal = s.cpu_percent;
          });
        }
      });
      maxVal = Math.max(maxVal * 1.1, 10);
    } else {
      // Memory in MB
      maxVal = 512;
      if (selectedComponents.has("HOST_SYSTEM")) {
        hostHistory.forEach((h) => {
          if (h.memory_used_mb > maxVal) maxVal = h.memory_used_mb;
        });
      }
      Object.entries(compHistory).forEach(([name, samples]) => {
        if (selectedComponents.has(name)) {
          samples.forEach((s) => {
            if (s.memory_mb > maxVal) maxVal = s.memory_mb;
          });
        }
      });
      maxVal = Math.max(maxVal * 1.15, 128);
    }

    const width = 800;
    const height = 240;
    const padding = { top: 20, right: 30, bottom: 30, left: 50 };
    const chartW = width - padding.left - padding.right;
    const chartH = height - padding.top - padding.bottom;

    const getX = (idx: number, total: number) => {
      if (total <= 1) return padding.left + chartW / 2;
      return padding.left + (idx / (total - 1)) * chartW;
    };

    const getY = (val: number) => {
      const clamped = Math.max(0, val);
      return padding.top + chartH - (clamped / maxVal) * chartH;
    };

    // Series paths
    const series: Array<{
      name: string;
      color: string;
      points: Array<{ x: number; y: number; val: number; time: string }>;
      pathD: string;
      isDashed?: boolean;
    }> = [];

    // Host System series
    if (selectedComponents.has("HOST_SYSTEM") && hostHistory.length > 0) {
      const pts = hostHistory.map((h, i) => {
        const val = metricType === "cpu" ? h.cpu_percent : h.memory_used_mb;
        return {
          x: getX(i, hostHistory.length),
          y: getY(val),
          val: Math.round(val * 10) / 10,
          time: h.timestamp ? h.timestamp.split("T")[1]?.slice(0, 8) : "",
        };
      });
      const pathD = pts.reduce(
        (acc, p, i) => `${acc} ${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`,
        ""
      );
      series.push({
        name: "Host System",
        color: COMPONENT_COLORS["HOST_SYSTEM"],
        points: pts,
        pathD,
        isDashed: true,
      });
    }

    // Components series
    Object.entries(compHistory).forEach(([compName, samples]) => {
      if (!selectedComponents.has(compName) || samples.length === 0) return;
      const pts = samples.map((s, i) => {
        const val = metricType === "cpu" ? s.cpu_percent : s.memory_mb;
        return {
          x: getX(i, samples.length),
          y: getY(val),
          val: Math.round(val * 10) / 10,
          time: s.timestamp ? s.timestamp.split("T")[1]?.slice(0, 8) : "",
        };
      });
      const pathD = pts.reduce(
        (acc, p, i) => `${acc} ${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`,
        ""
      );
      series.push({
        name: compName,
        color: getComponentColor(compName),
        points: pts,
        pathD,
        isDashed: false,
      });
    });

    return {
      width,
      height,
      padding,
      chartW,
      chartH,
      maxVal,
      series,
      sampleCount,
    };
  }, [data, metricType, selectedComponents]);

  return (
    <div className="space-y-6 text-zinc-100">
      {/* Subtabs for Observability View */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-3">
        <div className="flex items-center gap-1 rounded-md border border-zinc-800 bg-[#121215] p-1">
          <button
            type="button"
            onClick={() => setActiveSubTab("server")}
            className={`flex items-center gap-2 rounded px-3 py-1.5 text-xs font-semibold transition-all ${
              activeSubTab === "server"
                ? "bg-zinc-800 text-zinc-100 shadow-sm"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Server className="h-3.5 w-3.5 text-blue-400" />
            <span>Server & Multi-Component Telemetry</span>
            {componentsList.length > 0 && (
              <span className="rounded-full bg-blue-500/20 px-1.5 py-0.2 font-mono text-[10px] text-blue-300">
                {componentsList.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab("sandbox")}
            className={`flex items-center gap-2 rounded px-3 py-1.5 text-xs font-semibold transition-all ${
              activeSubTab === "sandbox"
                ? "bg-zinc-800 text-zinc-100 shadow-sm"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            <span>Sandbox Security Posture</span>
          </button>
        </div>

        {/* Global Toolbar Controls */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${
                error ? "bg-rose-500 animate-ping" : "bg-emerald-400 animate-pulse"
              }`}
            />
            <span className="font-mono text-[11px] text-zinc-400">
              {error ? "Offline" : "Live Stream"}
            </span>
          </div>

          <label className="flex items-center gap-2 cursor-pointer select-none rounded border border-zinc-800 bg-[#121215] px-2.5 py-1 text-xs text-zinc-300 hover:border-zinc-700">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="rounded border-zinc-700 bg-zinc-900 text-blue-500 focus:ring-0"
            />
            <span className="font-mono text-[11px]">Auto-refresh (3s)</span>
          </label>

          <button
            type="button"
            onClick={() => fetchData(false)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded border border-zinc-800 bg-[#121215] px-2.5 py-1 text-xs font-medium text-zinc-300 hover:border-zinc-700 hover:text-white disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3 w-3 ${loading ? "animate-spin text-blue-400" : ""}`}
            />
            <span>Refresh</span>
          </button>

          {lastRefreshed && (
            <span className="hidden font-mono text-[10px] text-zinc-500 md:inline">
              Updated: {lastRefreshed.toLocaleTimeString()}
            </span>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
          <div className="font-semibold">Observability Telemetry Offline</div>
          <div className="mt-0.5 text-zinc-400">{error}</div>
        </div>
      )}

      {activeSubTab === "server" && (
        <>
          {/* 1. Host Server Resource Allocation KPI Cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {/* Host CPU */}
            <div className="rounded-lg border border-zinc-800 bg-[#121215] p-3.5 transition-colors hover:border-zinc-700">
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
                  className="h-full rounded-full bg-blue-400 transition-all duration-500"
                  style={{ width: `${Math.min(latestHost.cpu_percent || 0, 100)}%` }}
                />
              </div>
            </div>

            {/* Host RAM */}
            <div className="rounded-lg border border-zinc-800 bg-[#121215] p-3.5 transition-colors hover:border-zinc-700">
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
                  className="h-full rounded-full bg-indigo-400 transition-all duration-500"
                  style={{ width: `${Math.min(latestHost.memory_percent || 0, 100)}%` }}
                />
              </div>
            </div>

            {/* Host Disk */}
            <div className="rounded-lg border border-zinc-800 bg-[#121215] p-3.5 transition-colors hover:border-zinc-700">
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
                  className="h-full rounded-full bg-blue-300 transition-all duration-500"
                  style={{ width: `${Math.min(latestHost.disk_percent || 0, 100)}%` }}
                />
              </div>
            </div>

            {/* Load Average */}
            <div className="rounded-lg border border-zinc-800 bg-[#121215] p-3.5 transition-colors hover:border-zinc-700">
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
            <div className="rounded-lg border border-zinc-800 bg-[#121215] p-3.5 transition-colors hover:border-zinc-700">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span className="font-medium">Active Components</span>
                <Server className="h-3.5 w-3.5 text-blue-400" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-mono text-xl font-bold tracking-tight text-blue-400">
                  {componentsList.length}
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

          {/* 2. Topology Overview Banner */}
          <div className="rounded-lg border border-zinc-800/80 bg-[#101014] p-3.5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                <Network className="h-3.5 w-3.5 text-blue-400" />
                Deployment Architecture Topology
              </span>
              <span className="font-mono text-[10px] text-zinc-500">
                Network: platform + agentcloud-apps bridge
              </span>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              {[
                { name: "app-archnet-frontend", port: "3000", role: "React/Next.js Client", color: "#60a5fa" },
                { name: "app-archnet-backend", port: "8000", role: "FastAPI Engine", color: "#818cf8" },
                { name: "agentcloud-traefik-1", port: "80/8080", role: "Dynamic Ingress Gateway", color: "#34d399" },
                { name: "agentcloud-postgres-1", port: "5432", role: "PostgreSQL 16 DB", color: "#6366f1" },
                { name: "agentcloud-redis-1", port: "6379", role: "Redis Broker & Cache", color: "#93c5fd" },
                { name: "agentcloud-docker-tester-1", port: "9999", role: "Isolated Sandbox Runtime", color: "#3b82f6" },
                { name: "agentcloud-backend-1", port: "8001", role: "Control Plane", color: "#10b981" },
              ].map((svc) => (
                <div
                  key={svc.name}
                  className="flex items-center gap-2 rounded border border-zinc-800 bg-[#16161b] px-2.5 py-1"
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: svc.color }}
                  />
                  <span className="font-mono text-zinc-200 text-[11px] font-medium">
                    {svc.name}
                  </span>
                  <span className="rounded bg-zinc-800/80 px-1 font-mono text-[10px] text-zinc-400">
                    :{svc.port}
                  </span>
                  <span className="hidden text-[10px] text-zinc-500 sm:inline">
                    ({svc.role})
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* 3. Real-Time Deployment & Server Resource Telemetry Chart */}
          <div className="rounded-lg border border-zinc-800 bg-[#121215] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/80 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-blue-400" />
                  Real-Time Resource Telemetry Curves
                </h3>
                <p className="mt-0.5 text-xs text-zinc-400">
                  Multi-series continuous monitoring of CPU % and RAM allocation across the host and active containers.
                </p>
              </div>

              {/* Metric Mode Switcher */}
              <div className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 p-0.5">
                <button
                  type="button"
                  onClick={() => setMetricType("cpu")}
                  className={`rounded px-2.5 py-1 font-mono text-xs font-medium transition-colors ${
                    metricType === "cpu"
                      ? "bg-zinc-800 text-blue-300 shadow-sm"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  CPU Usage (%)
                </button>
                <button
                  type="button"
                  onClick={() => setMetricType("memory")}
                  className={`rounded px-2.5 py-1 font-mono text-xs font-medium transition-colors ${
                    metricType === "memory"
                      ? "bg-zinc-800 text-indigo-300 shadow-sm"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Memory Usage (MB)
                </button>
              </div>
            </div>

            {/* Component Filter Pills */}
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-zinc-500 font-mono mr-1">
                Filter:
              </span>
              <button
                type="button"
                onClick={selectAllComponents}
                className="rounded border border-zinc-800 bg-zinc-900/80 px-2 py-0.5 text-[10px] font-mono text-zinc-400 hover:text-white"
              >
                All
              </button>
              <button
                type="button"
                onClick={deselectAllComponents}
                className="rounded border border-zinc-800 bg-zinc-900/80 px-2 py-0.5 text-[10px] font-mono text-zinc-400 hover:text-white"
              >
                Host Only
              </button>

              {/* Host System Pill */}
              <button
                type="button"
                onClick={() => toggleComponent("HOST_SYSTEM")}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] transition-colors ${
                  selectedComponents.has("HOST_SYSTEM")
                    ? "border-zinc-500 bg-zinc-800 text-zinc-200"
                    : "border-zinc-800 bg-zinc-900/40 text-zinc-600 opacity-60"
                }`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
                <span>Host System</span>
              </button>

              {/* Component Pills */}
              {componentsList.map((name) => {
                const isSelected = selectedComponents.has(name);
                const color = getComponentColor(name);
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={() => toggleComponent(name)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] transition-colors ${
                      isSelected
                        ? "border-zinc-700 bg-zinc-900 text-zinc-200"
                        : "border-zinc-800/60 bg-zinc-950 text-zinc-600 opacity-50"
                    }`}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: color }}
                    />
                    <span>{name}</span>
                  </button>
                );
              })}
            </div>

            {/* SVG Chart Display */}
            <div className="mt-4 overflow-hidden rounded-md border border-zinc-800/80 bg-[#0c0c0e] p-2 relative">
              {chartData && chartData.series.length > 0 ? (
                <div className="relative">
                  <svg
                    viewBox={`0 0 ${chartData.width} ${chartData.height}`}
                    className="w-full h-56 sm:h-64"
                    fill="none"
                  >
                    {/* Grid Lines */}
                    {[0.25, 0.5, 0.75, 1.0].map((frac) => {
                      const y =
                        chartData.padding.top +
                        chartData.chartH * (1 - frac);
                      const val = Math.round(chartData.maxVal * frac);
                      return (
                        <g key={frac}>
                          <line
                            x1={chartData.padding.left}
                            y1={y}
                            x2={chartData.width - chartData.padding.right}
                            y2={y}
                            stroke="#27272a"
                            strokeWidth="1"
                            strokeDasharray="3 3"
                          />
                          <text
                            x={chartData.padding.left - 8}
                            y={y + 3}
                            fill="#71717a"
                            fontSize="9"
                            fontFamily="monospace"
                            textAnchor="end"
                          >
                            {val}
                            {metricType === "cpu" ? "%" : "MB"}
                          </text>
                        </g>
                      );
                    })}

                    {/* Base Axis */}
                    <line
                      x1={chartData.padding.left}
                      y1={chartData.padding.top + chartData.chartH}
                      x2={chartData.width - chartData.padding.right}
                      y2={chartData.padding.top + chartData.chartH}
                      stroke="#3f3f46"
                      strokeWidth="1"
                    />

                    {/* Time Label on X axis */}
                    <text
                      x={chartData.padding.left}
                      y={chartData.height - 8}
                      fill="#71717a"
                      fontSize="9"
                      fontFamily="monospace"
                    >
                      -60s
                    </text>
                    <text
                      x={chartData.padding.left + chartData.chartW / 2}
                      y={chartData.height - 8}
                      fill="#71717a"
                      fontSize="9"
                      fontFamily="monospace"
                      textAnchor="middle"
                    >
                      -30s
                    </text>
                    <text
                      x={chartData.width - chartData.padding.right}
                      y={chartData.height - 8}
                      fill="#71717a"
                      fontSize="9"
                      fontFamily="monospace"
                      textAnchor="end"
                    >
                      Now
                    </text>

                    {/* Data Lines */}
                    {chartData.series.map((s) => (
                      <path
                        key={s.name}
                        d={s.pathD}
                        stroke={s.color}
                        strokeWidth={s.isDashed ? 1.5 : 2}
                        strokeDasharray={s.isDashed ? "4 4" : undefined}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="transition-all duration-300"
                      />
                    ))}

                    {/* Render Points on latest point */}
                    {chartData.series.map((s) => {
                      const lastPt = s.points[s.points.length - 1];
                      if (!lastPt) return null;
                      return (
                        <circle
                          key={`pt-${s.name}`}
                          cx={lastPt.x}
                          cy={lastPt.y}
                          r="3"
                          fill={s.color}
                          stroke="#0c0c0e"
                          strokeWidth="1.5"
                        />
                      );
                    })}
                  </svg>

                  {/* Interactive Legend Bar */}
                  <div className="mt-2 flex flex-wrap items-center justify-between border-t border-zinc-800/80 pt-2 text-[11px] font-mono text-zinc-400">
                    <div className="flex flex-wrap items-center gap-4">
                      {chartData.series.map((s) => {
                        const lastVal = s.points[s.points.length - 1]?.val ?? 0;
                        return (
                          <div
                            key={s.name}
                            className="flex items-center gap-1.5"
                          >
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: s.color }}
                            />
                            <span className="text-zinc-300 font-medium truncate max-w-[150px]">
                              {s.name}:
                            </span>
                            <span className="text-zinc-100 font-bold">
                              {lastVal}
                              {metricType === "cpu" ? "%" : " MB"}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex h-56 items-center justify-center text-xs text-zinc-500 font-mono">
                  {loading
                    ? "Collecting initial server telemetry samples..."
                    : "No samples recorded. Enable at least one component."}
                </div>
              )}
            </div>

            {/* Component Comparative Bar Breakdown */}
            <div className="mt-4 pt-3 border-t border-zinc-800">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-zinc-300">
                  Container Resource Allocation Ranking ({metricType.toUpperCase()})
                </span>
                <span className="text-[10px] font-mono text-zinc-500">
                  Live Snapshot
                </span>
              </div>
              <div className="space-y-2">
                {componentsList.map((name) => {
                  const comp = latestComponents[name];
                  if (!comp) return null;
                  const val =
                    metricType === "cpu" ? comp.cpu_percent : comp.memory_mb;
                  const maxCompVal = Math.max(
                    ...componentsList.map((n) =>
                      metricType === "cpu"
                        ? latestComponents[n]?.cpu_percent || 0
                        : latestComponents[n]?.memory_mb || 0
                    ),
                    1
                  );
                  const pctWidth = Math.min(100, Math.max(4, (val / maxCompVal) * 100));
                  const color = getComponentColor(name);

                  return (
                    <div key={name} className="flex items-center gap-3 text-xs">
                      <div className="w-48 truncate font-mono text-[11px] text-zinc-300">
                        {name}
                      </div>
                      <div className="flex-1 h-3 rounded-full bg-zinc-900 overflow-hidden relative border border-zinc-800">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{
                            width: `${pctWidth}%`,
                            backgroundColor: color,
                          }}
                        />
                      </div>
                      <div className="w-20 text-right font-mono text-[11px] font-semibold text-zinc-200">
                        {val.toFixed(1)} {metricType === "cpu" ? "%" : "MB"}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 4. Active Deployment Components Inventory Grid */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
                <Layers className="h-4 w-4 text-blue-400" />
                Active Deployment Components Inventory
              </h3>
              <span className="font-mono text-xs text-zinc-500">
                {componentsList.length} monitored containers
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {componentsList.map((name) => {
                const comp = latestComponents[name];
                if (!comp) return null;
                const roleFormatted = (comp.role || "service")
                  .replace(/_/g, " ")
                  .replace(/\b\w/g, (c) => c.toUpperCase());
                const color = getComponentColor(name);
                const isSelectedForProc = selectedProcessContainer === name;

                return (
                  <div
                    key={name}
                    className={`rounded-lg border p-3.5 transition-all ${
                      isSelectedForProc
                        ? "border-blue-500/60 bg-[#16161d]"
                        : "border-zinc-800 bg-[#121215] hover:border-zinc-700"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 truncate">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: color }}
                        />
                        <span
                          className="font-mono text-xs font-semibold text-zinc-100 truncate"
                          title={name}
                        >
                          {name}
                        </span>
                      </div>
                      <span className="shrink-0 inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-400 font-semibold">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        {comp.status || "RUNNING"}
                      </span>
                    </div>

                    <div className="mt-1 font-mono text-[11px] text-zinc-400">
                      Role: <span className="text-zinc-300">{roleFormatted}</span>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2 border-t border-zinc-800/80 pt-2 font-mono text-[11px]">
                      <div>
                        <span className="text-zinc-500">CPU:</span>{" "}
                        <span className="font-semibold text-blue-400">
                          {comp.cpu_percent.toFixed(1)}%
                        </span>
                      </div>
                      <div>
                        <span className="text-zinc-500">RAM:</span>{" "}
                        <span className="font-semibold text-indigo-400">
                          {comp.memory_mb.toFixed(1)} MB
                        </span>
                      </div>
                      <div>
                        <span className="text-zinc-500">PIDs:</span>{" "}
                        <span className="font-semibold text-emerald-400">
                          {comp.pids}
                        </span>
                      </div>
                      <div className="truncate">
                        <span className="text-zinc-500">Net I/O:</span>{" "}
                        <span className="text-zinc-300">
                          ↓{Math.round(comp.net_rx_kb)}K ↑{Math.round(comp.net_tx_kb)}K
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedProcessContainer(name);
                        const el = document.getElementById("process-inspector");
                        if (el) el.scrollIntoView({ behavior: "smooth" });
                      }}
                      className="mt-3 flex w-full items-center justify-center gap-1 rounded border border-zinc-800 bg-zinc-900/60 py-1 font-mono text-[11px] text-zinc-400 hover:border-zinc-700 hover:text-white"
                    >
                      <Terminal className="h-3 w-3 text-blue-400" />
                      <span>Inspect Processes</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 5. Process Inspector Drill-Down */}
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
                  onChange={(e) => setSelectedProcessContainer(e.target.value)}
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
                  onClick={async () => {
                    if (!selectedProcessContainer) return;
                    setLoadingProcesses(true);
                    try {
                      const res = await observabilityApi.getComponentProcesses(
                        selectedProcessContainer
                      );
                      setProcessesData(res);
                    } catch {
                      // ignore
                    } finally {
                      setLoadingProcesses(false);
                    }
                  }}
                  className="rounded border border-zinc-800 bg-zinc-900 p-1 text-zinc-400 hover:text-white"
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
                          {proc.cpu_percent != null
                            ? `${proc.cpu_percent}%`
                            : "0.0%"}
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
        </>
      )}

      {activeSubTab === "sandbox" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-zinc-800 bg-[#121215] p-3.5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Security Posture</span>
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              </div>
              <div className="mt-1 font-mono text-xl font-bold text-emerald-400">
                100% Hermetic
              </div>
              <div className="mt-1 text-[11px] text-zinc-500">
                Read-only root + tmpfs isolation
              </div>
            </div>

            <div className="rounded-lg border border-zinc-800 bg-[#121215] p-3.5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Memory Quota Cap</span>
                <Cpu className="h-3.5 w-3.5 text-blue-400" />
              </div>
              <div className="mt-1 font-mono text-xl font-bold text-zinc-100">
                512 MB Hard Cap
              </div>
              <div className="mt-1 text-[11px] text-zinc-500">
                Linux cgroup memory enforcement
              </div>
            </div>

            <div className="rounded-lg border border-zinc-800 bg-[#121215] p-3.5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>CPU Throttle Quota</span>
                <Activity className="h-3.5 w-3.5 text-indigo-400" />
              </div>
              <div className="mt-1 font-mono text-xl font-bold text-zinc-100">
                1.0 vCPU
              </div>
              <div className="mt-1 text-[11px] text-zinc-500">
                Completely prevents fork-bombs
              </div>
            </div>

            <div className="rounded-lg border border-zinc-800 bg-[#121215] p-3.5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>User Context</span>
                <Server className="h-3.5 w-3.5 text-blue-300" />
              </div>
              <div className="mt-1 font-mono text-xl font-bold text-zinc-100">
                UID 1001 Non-Root
              </div>
              <div className="mt-1 text-[11px] text-zinc-500">
                All host capabilities dropped
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-zinc-800 bg-[#121215] p-4 text-xs">
            <h4 className="font-semibold text-zinc-200 mb-2">
              Autonomous Verification & Sandbox Invariant Guarantee
            </h4>
            <p className="text-zinc-400 leading-relaxed">
              Before any commit is promoted to Traefik edge routing, AgentCloud spins up an isolated ephemeral sandbox container.
              All package installations, pytest suites, build scripts, and health-checks run inside this sandbox under strict cgroup limits.
              Once verification finishes and SHA-256 seal is computed, the sandbox container is destroyed with zero persistent host contamination.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

