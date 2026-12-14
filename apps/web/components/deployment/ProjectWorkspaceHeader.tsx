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
  ChevronRight,
  GitBranch,
  GitCommit,
  ShieldCheck,
  Activity,
  Network,
} from "lucide-react";
import StatusBadge from "@/components/ui/StatusBadge";
import PipelineStageStepper from "@/components/deployment/PipelineStageStepper";
import GatekeeperModal from "@/components/deployment/GatekeeperModal";
import { SystemTopologyMap } from "@/components/services/SystemTopologyMap";
import { DeploymentRecord, DeploymentState, Project } from "@/lib/api/types";

interface ProjectWorkspaceHeaderProps {
  projectId: string;
  activeTab: "overview" | "deploy" | "fixes" | "settings" | "live";
  project?: Project | null;
  deployment?: DeploymentRecord | null;
  overrideState?: DeploymentState;
  onRefresh?: () => void;
}

export default function ProjectWorkspaceHeader({
  projectId,
  activeTab,
  project,
  deployment,
  overrideState,
  onRefresh,
}: ProjectWorkspaceHeaderProps) {
  const [gateModalOpen, setGateModalOpen] = useState(false);
  const [showTopologyStrip, setShowTopologyStrip] = useState(false);

  const currentState: DeploymentState =
    overrideState || deployment?.state || project?.state || "QUEUED";

  const projectName =
    project?.name ||
    deployment?.repository?.name ||
    deployment?.repository?.full_name?.split("/")[1] ||
    deployment?.slug ||
    `Project ${projectId.slice(0, 8)}`;

  const isDeployed = currentState === "RUNNING" || currentState === "LIVE";
  const appUrl = isDeployed ? deployment?.url || project?.url || "" : "";

  const commitSha =
    deployment?.initial_commit_sha ||
    deployment?.scan_report?.commit_sha ||
    "main";
  const shortSha = commitSha.length > 10 ? commitSha.slice(0, 8) : commitSha;

  const rawRepo =
    deployment?.repository?.full_name ||
    project?.repo ||
    (deployment?.slug ? deployment.slug : "");

  const repoSlug = rawRepo
    ? rawRepo.startsWith("github.com/")
      ? rawRepo
      : `github.com/${rawRepo}`
    : "Repository unlinked";

  const branchName = deployment?.repository?.default_branch || "main";

  const fixesCount =
    deployment?.remediation_timeline?.length ||
    deployment?.remediation_history?.length ||
    0;
  const needsSecrets = currentState === "AWAITING_SECRETS";
  const isRemediating = [
    "REMEDIATION_REQUIRED",
    "REMEDIATING",
    "RE_TESTING",
  ].includes(currentState);
  const isBuilding = [
    "SANDBOX_PROVISIONING",
    "BUILDING",
    "TESTING",
    "DEPLOYING",
    "HEALTH_CHECKING",
  ].includes(currentState);

  const tabs = [
    {
      key: "overview" as const,
      label: "Overview",
      href: `/projects/${projectId}`,
      icon: isDeployed ? Activity : Layers,
      badge: needsSecrets ? "Action" : null,
      dotColor: needsSecrets ? "bg-indigo-400 animate-pulse" : null,
    },
    {
      key: "deploy" as const,
      label: "Pipeline & Logs",
      href: `/projects/${projectId}/deploy`,
      icon: Terminal,
      badge: null,
      dotColor: isBuilding ? "bg-blue-400 animate-pulse" : null,
    },
    {
      key: "fixes" as const,
      label: "AI Fixes",
      href: `/projects/${projectId}/fixes`,
      icon: Sparkles,
      badge: fixesCount > 0 ? String(fixesCount) : null,
      dotColor: isRemediating ? "bg-indigo-400 animate-pulse" : null,
    },
    {
      key: "settings" as const,
      label: "Secrets & Settings",
      href: `/projects/${projectId}/settings`,
      icon: Settings,
      badge: needsSecrets ? "Required" : null,
      dotColor: needsSecrets ? "bg-indigo-400 animate-pulse" : null,
    },
    {
      key: "live" as const,
      label: "Live App",
      href: `/projects/${projectId}/live`,
      icon: Globe,
      badge: null,
      dotColor: isDeployed ? "bg-emerald-400" : null,
    },
  ];

  return (
    <section className="border-b border-[#24262f] pb-0 pt-4 sm:pt-5">
      {/* Top Row: Title, Metadata & Context Actions */}
      <div className="flex flex-col gap-3.5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 font-mono text-xs text-zinc-400">
            <Link
              href="/projects"
              className="transition-colors hover:text-zinc-100"
            >
              Projects
            </Link>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-600" />
            <span className="truncate text-zinc-200">{projectName}</span>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2.5">
            <h1 className="truncate font-heading text-lg font-bold tracking-tight text-zinc-50 sm:text-xl">
              {projectName}
            </h1>
            <StatusBadge state={currentState} />
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-xs text-zinc-400">
            <span className="max-w-[240px] truncate sm:max-w-none">
              {repoSlug}
            </span>
            <span className="text-zinc-700">•</span>
            <span className="inline-flex items-center gap-1">
              <GitBranch className="h-3 w-3 text-zinc-500" />
              <span>{branchName}</span>
            </span>
            <span className="text-zinc-700">•</span>
            <span className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[11px] text-zinc-300">
              <GitCommit className="h-3 w-3 text-zinc-500" />
              <span>{shortSha}</span>
            </span>
          </div>
        </div>

        {/* Context Action Cluster */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowTopologyStrip((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#24262f] bg-[#111216] px-3 font-mono text-xs text-zinc-300 transition-colors hover:border-[#3b3e4c] hover:bg-[#181920] cursor-pointer"
          >
            <Network className="h-3.5 w-3.5 text-emerald-400" />
            <span>
              {showTopologyStrip ? "Hide Service Map" : "Service Map"}
            </span>
          </button>

          {[
            "AWAITING_APPROVAL",
            "BLOCKED",
            "REMEDIATING",
            "REMEDIATION_REQUIRED",
            "PASSED",
          ].includes(currentState) && (
            <button
              type="button"
              onClick={() => setGateModalOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-indigo-500/35 bg-indigo-500/12 px-3 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/20 cursor-pointer"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Sign-Off Gate</span>
            </button>
          )}

          {isDeployed && appUrl && (
            <a
              href={appUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-400 px-3.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-300"
            >
              <span>Open Live App</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      </div>

      {/* Interactive 4-Stage Pipeline Stepper (Click any stage to jump to its view) */}
      <div className="mt-4">
        <PipelineStageStepper
          currentState={currentState}
          projectId={projectId}
          activeTab={activeTab}
          remediationAttempt={Math.max(1, fixesCount)}
          onOpenGateModal={() => setGateModalOpen(true)}
        />
      </div>

      {/* Collapsible Live Service Packet Topology Strip */}
      {showTopologyStrip && (
        <div className="mt-3.5">
          <SystemTopologyMap variant="strip" />
        </div>
      )}

      {/* Touch-Scrollable Workspace Navigation Tabs */}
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
              {tab.dotColor && !tab.badge && (
                <span className={`h-1.5 w-1.5 rounded-full ${tab.dotColor}`} />
              )}
              {tab.badge && (
                <span className="rounded-full border border-indigo-500/35 bg-indigo-500/15 px-1.5 py-0.2 font-mono text-[10px] font-semibold text-indigo-300">
                  {tab.badge}
                </span>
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

      {/* Pre-Deployment Gatekeeper Modal */}
      <GatekeeperModal
        isOpen={gateModalOpen}
        deploymentId={projectId}
        artifactHash={deployment?.approved_artifact_hash}
        commitSha={commitSha}
        branch={branchName}
        filesModifiedCount={fixesCount || 2}
        onClose={() => setGateModalOpen(false)}
        onApproved={onRefresh}
        onRejected={onRefresh}
      />
    </section>
  );
}
