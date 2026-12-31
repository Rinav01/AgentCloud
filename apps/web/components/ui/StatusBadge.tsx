"use client";

import { DeploymentState } from "@/lib/api/types";
import { useMotionEngine } from "@/lib/motion-engine";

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
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    dotClass: "bg-emerald-400",
    pulsing: false,
  },
  LIVE: {
    label: "LIVE",
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    dotClass: "bg-emerald-400",
    pulsing: false,
  },
  ACTIVE: {
    label: "ACTIVE",
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    dotClass: "bg-emerald-400",
    pulsing: false,
  },
  PASSED: {
    label: "TEST PASSED, STILL DEPLOYING",
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    dotClass: "bg-emerald-400",
    pulsing: false,
  },
  SCAN_COMPLETED: {
    label: "SCAN COMPLETED",
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    dotClass: "bg-emerald-400",
    pulsing: false,
  },
  Deployed: {
    label: "DEPLOYED",
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    dotClass: "bg-emerald-400",
    pulsing: false,
  },

  // Active Processing (Blue)
  QUEUED: {
    label: "QUEUED",
    badgeClass: "border-zinc-700 bg-zinc-800/80 text-zinc-300",
    dotClass: "bg-zinc-400",
    pulsing: true,
  },
  PROJECT_CREATED: {
    label: "QUEUED",
    badgeClass: "border-zinc-700 bg-zinc-800/80 text-zinc-300",
    dotClass: "bg-zinc-400",
    pulsing: true,
  },
  REPOSITORIES_UPLOADED: {
    label: "UPLOADED",
    badgeClass: "border-blue-500/30 bg-blue-500/10 text-blue-400",
    dotClass: "bg-blue-500",
    pulsing: true,
  },
  INSTALLING: {
    label: "INSTALLING",
    badgeClass: "border-blue-500/30 bg-blue-500/10 text-blue-400",
    dotClass: "bg-blue-500",
    pulsing: true,
  },
  CONFIGURATION_READY: {
    label: "READY",
    badgeClass: "border-blue-500/30 bg-blue-500/10 text-blue-400",
    dotClass: "bg-blue-500",
    pulsing: true,
  },
  HEALTH_CHECKING: {
    label: "CHECKING",
    badgeClass: "border-blue-500/30 bg-blue-500/10 text-blue-400",
    dotClass: "bg-blue-500",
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

  // Gates & Warnings (Amber)
  AWAITING_APPROVAL: {
    label: "AWAITING APPROVAL",
    badgeClass: "border-amber-500/35 bg-amber-500/10 text-amber-300",
    dotClass: "bg-amber-400",
    pulsing: true,
  },
  AWAITING_SECRETS: {
    label: "AWAITING SECRETS",
    badgeClass: "border-amber-500/35 bg-amber-500/10 text-amber-300",
    dotClass: "bg-amber-400",
    pulsing: true,
  },
  BLOCKED: {
    label: "BLOCKED",
    badgeClass: "border-amber-500/35 bg-amber-500/10 text-amber-300",
    dotClass: "bg-amber-400",
    pulsing: false,
  },
  FAILED_ROLLED_BACK: {
    label: "ROLLED BACK",
    badgeClass: "border-amber-500/35 bg-amber-500/10 text-amber-300",
    dotClass: "bg-amber-400",
    pulsing: false,
  },
  Pending: {
    label: "PENDING",
    badgeClass: "border-zinc-700 bg-zinc-800/80 text-zinc-400",
    dotClass: "bg-zinc-500",
    pulsing: false,
  },

  // Failures & Errors (Rose)
  FAILED: {
    label: "FAILED",
    badgeClass: "border-rose-500/35 bg-rose-500/10 text-rose-300",
    dotClass: "bg-rose-400",
    pulsing: false,
  },
  ERROR: {
    label: "ERROR",
    badgeClass: "border-rose-500/35 bg-rose-500/10 text-rose-300",
    dotClass: "bg-rose-400",
    pulsing: false,
  },
  Failed: {
    label: "FAILED",
    badgeClass: "border-rose-500/35 bg-rose-500/10 text-rose-300",
    dotClass: "bg-rose-400",
    pulsing: false,
  },

  // Cancellation & Stopped (Muted Zinc)
  STOPPED: {
    label: "STOPPED",
    badgeClass: "border-zinc-700 bg-zinc-900 text-zinc-400",
    dotClass: "bg-zinc-500",
    pulsing: false,
  },
  CANCELLING: {
    label: "CANCELLING",
    badgeClass: "border-zinc-700 bg-zinc-800/80 text-zinc-400",
    dotClass: "bg-zinc-400",
    pulsing: true,
  },
  CANCELLED: {
    label: "CANCELLED",
    badgeClass: "border-zinc-800 bg-zinc-900 text-zinc-400",
    dotClass: "bg-zinc-600",
    pulsing: false,
  },
};

export default function StatusBadge({
  state,
  size = "md",
  className = "",
}: StatusBadgeProps) {
  const { reducedMotion } = useMotionEngine();
  const rawKey = String(state || "").trim();
  const config: StateStyleConfig =
    STATE_CONFIG[rawKey] ||
    STATE_CONFIG[rawKey.toUpperCase()] || {
      label: rawKey.replace(/_/g, " ") || "QUEUED",
      badgeClass: "border-zinc-700 bg-zinc-800/80 text-zinc-300",
      dotClass: "bg-zinc-400",
      pulsing: false,
    };

  const sizeClasses =
    size === "sm"
      ? "h-5 px-2 text-xs"
      : "h-6 px-2.5 text-xs";

  return (
    <span
      data-testid="status-badge"
      title={config.label}
      className={`inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border font-mono font-medium tracking-wide uppercase ${sizeClasses} ${config.badgeClass} ${className}`}
    >
      <span className="relative flex h-1.5 w-1.5 shrink-0">
        {config.pulsing && !reducedMotion && (
          <span
            className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${config.dotClass}`}
          />
        )}
        <span aria-hidden="true"
          className={`relative inline-flex h-1.5 w-1.5 rounded-full ${config.dotClass}`}
        />
      </span>
      <span className="truncate">{config.label}</span>
    </span>
  );
}

