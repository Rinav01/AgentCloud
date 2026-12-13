"use client";

import { DeploymentState } from "@/lib/api/types";

interface StatusBadgeProps {
  state: DeploymentState | string;
  size?: "sm" | "md";
  className?: string;
}

interface StateStyleConfig {
  label: string;
  badgeClass: string;
  dotClass: string;
  pulsing: boolean;
}

const STATE_CONFIG: Record<string, StateStyleConfig> = {
  // Healthy / Success (Emerald)
  RUNNING: {
    label: "RUNNING",
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
    dotClass: "bg-emerald-500",
    pulsing: false,
  },
  PASSED: {
    label: "PASSED",
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
    dotClass: "bg-emerald-500",
    pulsing: false,
  },
  SCAN_COMPLETED: {
    label: "SCAN COMPLETED",
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
    dotClass: "bg-emerald-500",
    pulsing: false,
  },
  Deployed: {
    label: "DEPLOYED",
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
    dotClass: "bg-emerald-500",
    pulsing: false,
  },

  // Active Processing (Blue)
  QUEUED: {
    label: "QUEUED",
    badgeClass: "border-zinc-700 bg-zinc-800/80 text-zinc-300",
    dotClass: "bg-zinc-400",
    pulsing: true,
  },
  CLONING: {
    label: "CLONING",
    badgeClass: "border-blue-500/30 bg-blue-500/10 text-blue-400",
    dotClass: "bg-blue-500",
    pulsing: true,
  },
  SCANNING: {
    label: "SCANNING",
    badgeClass: "border-blue-500/30 bg-blue-500/10 text-blue-400",
    dotClass: "bg-blue-500",
    pulsing: true,
  },
  SANDBOX_PROVISIONING: {
    label: "PROVISIONING",
    badgeClass: "border-blue-500/30 bg-blue-500/10 text-blue-400",
    dotClass: "bg-blue-500",
    pulsing: true,
  },
  TESTING: {
    label: "TESTING",
    badgeClass: "border-blue-500/30 bg-blue-500/10 text-blue-400",
    dotClass: "bg-blue-500",
    pulsing: true,
  },
  RE_TESTING: {
    label: "RE-TESTING",
    badgeClass: "border-blue-500/30 bg-blue-500/10 text-blue-400",
    dotClass: "bg-blue-500",
    pulsing: true,
  },
  BUILDING: {
    label: "BUILDING",
    badgeClass: "border-blue-500/30 bg-blue-500/10 text-blue-400",
    dotClass: "bg-blue-500",
    pulsing: true,
  },
  DEPLOYING: {
    label: "DEPLOYING",
    badgeClass: "border-blue-500/30 bg-blue-500/10 text-blue-400",
    dotClass: "bg-blue-500",
    pulsing: true,
  },
  Processing: {
    label: "PROCESSING",
    badgeClass: "border-blue-500/30 bg-blue-500/10 text-blue-400",
    dotClass: "bg-blue-500",
    pulsing: true,
  },

  // AI Remediation (Indigo)
  REMEDIATION_REQUIRED: {
    label: "REMEDIATION REQ",
    badgeClass: "border-indigo-500/30 bg-indigo-500/10 text-indigo-400",
    dotClass: "bg-indigo-500",
    pulsing: false,
  },
  REMEDIATING: {
    label: "REMEDIATING",
    badgeClass: "border-indigo-500/30 bg-indigo-500/10 text-indigo-400",
    dotClass: "bg-indigo-500",
    pulsing: true,
  },

  // Gates & Warnings (Indigo / Blue)
  AWAITING_APPROVAL: {
    label: "AWAITING APPROVAL",
    badgeClass: "border-indigo-500/30 bg-indigo-500/10 text-indigo-400",
    dotClass: "bg-indigo-500",
    pulsing: false,
  },
  AWAITING_SECRETS: {
    label: "AWAITING SECRETS",
    badgeClass: "border-indigo-500/30 bg-indigo-500/10 text-indigo-400",
    dotClass: "bg-indigo-500",
    pulsing: false,
  },
  BLOCKED: {
    label: "BLOCKED",
    badgeClass: "border-indigo-500/30 bg-indigo-500/10 text-indigo-400",
    dotClass: "bg-indigo-500",
    pulsing: false,
  },
  Pending: {
    label: "PENDING",
    badgeClass: "border-zinc-700 bg-zinc-800/80 text-zinc-400",
    dotClass: "bg-zinc-500",
    pulsing: false,
  },

  // Failures & Errors (Red)
  FAILED: {
    label: "FAILED",
    badgeClass: "border-red-500/30 bg-red-500/10 text-red-400",
    dotClass: "bg-red-500",
    pulsing: false,
  },
  ERROR: {
    label: "ERROR",
    badgeClass: "border-red-500/30 bg-red-500/10 text-red-400",
    dotClass: "bg-red-500",
    pulsing: false,
  },
  Failed: {
    label: "FAILED",
    badgeClass: "border-red-500/30 bg-red-500/10 text-red-400",
    dotClass: "bg-red-500",
    pulsing: false,
  },

  // Cancellation (Muted Zinc)
  CANCELLING: {
    label: "CANCELLING",
    badgeClass: "border-zinc-700 bg-zinc-800/80 text-zinc-400",
    dotClass: "bg-zinc-400",
    pulsing: true,
  },
  CANCELLED: {
    label: "CANCELLED",
    badgeClass: "border-zinc-800 bg-zinc-900 text-zinc-500",
    dotClass: "bg-zinc-600",
    pulsing: false,
  },
};

export default function StatusBadge({
  state,
  size = "md",
  className = "",
}: StatusBadgeProps) {
  const config: StateStyleConfig = STATE_CONFIG[state] || {
    label: String(state).replace(/_/g, " "),
    badgeClass: "border-zinc-700 bg-zinc-800/80 text-zinc-300",
    dotClass: "bg-zinc-400",
    pulsing: false,
  };

  const sizeClasses =
    size === "sm"
      ? "h-5 px-2 text-[10px]"
      : "h-6 px-2.5 text-[11px]";

  return (
    <span
      data-testid="status-badge"
      className={`inline-flex items-center gap-1.5 rounded-full border font-mono font-medium tracking-wide uppercase ${sizeClasses} ${config.badgeClass} ${className}`}
    >
      <span className="relative flex h-1.5 w-1.5 shrink-0">
        {config.pulsing && (
          <span
            className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${config.dotClass}`}
          />
        )}
        <span
          className={`relative inline-flex h-1.5 w-1.5 rounded-full ${config.dotClass}`}
        />
      </span>
      <span>{config.label}</span>
    </span>
  );
}

