"use client";

import { useState } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import {
  Layers,
  Terminal,
  Sparkles,
  Settings,
  Globe,
  ExternalLink,
  ChevronLeft,
  ChevronDown,
  Activity,
} from "lucide-react";
import StatusBadge from "@/components/ui/StatusBadge";
import { SystemTopologyMap } from "@/components/services/SystemTopologyMap";
import { DeploymentRecord, DeploymentState, Project } from "@/lib/api/types";
import {
  getDeploymentPhaseSummary,
  normalizeDeploymentState,
} from "@/lib/deployment/deploymentStateModel";
import { useMotionEngine } from "@/lib/motion-engine";
import { deployedBranchLabel, deployedCommit, shortCommit } from "@/lib/deployment/revision";

interface ProjectWorkspaceHeaderProps {
  projectId: string;
  activeTab: "overview" | "deploy" | "fixes" | "settings" | "live";
  project?: Project | null;
  deployment?: DeploymentRecord | null;
  overrideState?: DeploymentState;
}

export default function ProjectWorkspaceHeader({
  projectId,
  activeTab,
  project,
  deployment,
  overrideState,
}: ProjectWorkspaceHeaderProps) {
  const { reducedMotion } = useMotionEngine();
  const [showDetails, setShowDetails] = useState(false);
  const [showTopologyStrip, setShowTopologyStrip] = useState(false);

  const currentState: DeploymentState = normalizeDeploymentState(
    overrideState || deployment?.state || project?.state || "QUEUED"
  );

  const projectName =
    project?.name ||
    deployment?.repository?.name ||
    deployment?.repository?.full_name?.split("/")[1] ||
    deployment?.slug ||
    `Project ${projectId.slice(0, 8)}`;

  const commitSha = deployedCommit(deployment);
  const shortSha = shortCommit(commitSha) ?? "Commit pending";

  const rawRepo =
    deployment?.repository?.full_name ||
    project?.repo ||
    (deployment?.slug ? deployment.slug : "");

  const repoSlug = rawRepo
    ? rawRepo.startsWith("github.com/")
      ? rawRepo
      : `github.com/${rawRepo}`
    : "Repository unlinked";

  const branchName = deployedBranchLabel(deployment);

  const fixesCount =
    deployment?.remediation_timeline?.length ||
    deployment?.remediation_history?.length ||
    0;
  const phaseSummary = getDeploymentPhaseSummary(currentState, {
    remediationAttempts: fixesCount,
    liveContainerRunning: deployment?.live_container_running,
  });
  const isDeployed = phaseSummary.isLive;
  const appUrl = isDeployed
    ? deployment?.url || project?.url || ""
    : "";
  const prevLiveUrl =
    !isDeployed && deployment?.live_container_running
      ? deployment?.live_url || deployment?.url || ""
      : "";
  const needsSecrets = currentState === "AWAITING_SECRETS";
  const needsUser =
    needsSecrets || currentState === "AWAITING_APPROVAL" || currentState === "BLOCKED";
  const pulseCls = reducedMotion ? "" : " animate-pulse";

  // Only the tabs that have something to show right now.
  const showFixes =
    activeTab === "fixes" || fixesCount > 0 || phaseSummary.isRemediationWorking || phaseSummary.isFailed;
  const showMonitoring =
    activeTab === "live" || isDeployed || phaseSummary.isStopped || Boolean(deployment?.live_container_running);

  const tabs = [
    {
      key: "overview" as const,
      label: "Overview",
      href: `/projects/${projectId}`,
      icon: Layers,
      dotColor: needsUser ? `bg-amber-400${pulseCls}` : null,
    },
    {
      key: "deploy" as const,
      label: "Logs",
      href: `/projects/${projectId}/deploy`,
      icon: Terminal,
      dotColor: phaseSummary.isPipelineWorking ? `bg-blue-400${pulseCls}` : null,
    },
    ...(showFixes
      ? [
          {
            key: "fixes" as const,
            label: "AI fixes",
            href: `/projects/${projectId}/fixes`,
            icon: Sparkles,
            dotColor: phaseSummary.isRemediationWorking ? `bg-indigo-400${pulseCls}` : null,
          },
        ]
      : []),
    ...(showMonitoring
      ? [
          {
            key: "live" as const,
            label: "Monitoring",
            href: `/projects/${projectId}/live`,
            icon: Activity,
            dotColor: null,
          },
        ]
      : []),
    {
      key: "settings" as const,
      label: "Settings",
      href: `/projects/${projectId}/settings`,
      icon: Settings,
      dotColor: null,
    },
  ];

  return (
    <section className="border-b border-line pb-0 pt-4 sm:pt-5">
      <Link
        href="/projects"
        className="inline-flex items-center gap-1 text-xs text-zinc-400 transition-colors hover:text-zinc-100"
      >
        <ChevronLeft aria-hidden="true" className="h-3.5 w-3.5" />
        Projects
      </Link>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <h1 className="truncate font-heading text-lg font-bold tracking-tight text-zinc-50 sm:text-xl">
            {projectName}
          </h1>
          <StatusBadge state={currentState} />
          {prevLiveUrl && (
            <a
              href={prevLiveUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="prev-live-pill"
              className="inline-flex items-center gap-1 text-xs text-emerald-300 underline-offset-4 hover:underline"
            >
              <span>Previous version is still live</span>
              <ExternalLink aria-hidden="true" className="h-3 w-3" />
            </a>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-expanded={showDetails}
            onClick={() => setShowDetails((v) => !v)}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-zinc-400 transition-colors hover:text-zinc-100 cursor-pointer"
          >
            <span>Details</span>
            <ChevronDown aria-hidden="true" className={`h-3.5 w-3.5 ${showDetails ? "rotate-180" : ""}`} />
          </button>
          {isDeployed && appUrl && (
            <a
              href={appUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-400 px-3.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-300"
            >
              <span>Open app</span>
              <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      </div>

      {showDetails && (
        <div
          data-testid="project-details"
          className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-zinc-400"
        >
          <span>Repository: <span className="font-mono text-zinc-200">{repoSlug}</span></span>
          <span>Branch: <span className="font-mono text-zinc-200">{branchName}</span></span>
          <span>Commit: <span className="font-mono text-zinc-200">{shortSha}</span></span>
          <button
            type="button"
            onClick={() => setShowTopologyStrip((v) => !v)}
            className="text-zinc-300 underline underline-offset-4 hover:text-white cursor-pointer"
          >
            {showTopologyStrip ? "Hide service map" : "Show service map"}
          </button>
        </div>
      )}

      {showDetails && showTopologyStrip && (
        <div className="mt-3.5">
          <SystemTopologyMap variant="strip" />
        </div>
      )}

      <nav
        aria-label="Project workspace views"
        className="-mx-4 mt-4 flex items-center gap-1 overflow-x-auto px-4 sm:mx-0 sm:px-0"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.key;
          return (
            <Link
              key={tab.key}
              href={tab.href}
              aria-current={isActive ? "page" : undefined}
              className={`relative flex shrink-0 items-center gap-2 whitespace-nowrap px-3.5 py-2.5 text-xs font-medium transition-colors ${
                isActive
                  ? "text-zinc-50"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
              {tab.dotColor && (
                <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${tab.dotColor}`} />
              )}
              {isActive && (
                <motion.span
                  layoutId="project-workspace-active-tab"
                  className="absolute inset-x-0 bottom-0 h-0.5 bg-zinc-100"
                  transition={{ duration: 0.16, ease: "easeOut" }}
                />
              )}
            </Link>
          );
        })}
      </nav>
    </section>
  );
}
