"use client";

import { useState } from "react";
import Link from "next/link";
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
    overrideState || deployment?.state || project?.state || "RUNNING";

  const projectName =
    project?.name ||
    deployment?.repository?.name ||
    deployment?.repository?.full_name?.split("/")[1] ||
    deployment?.slug ||
    projectId;

  const appSlug =
    deployment?.slug ||
    project?.name?.toLowerCase().replace(/[^a-z0-9-]/g, "-") ||
    deployment?.repository?.name?.toLowerCase().replace(/_/g, "-") ||
    "ai-algo-backend";

  const appsDomain =
    process.env.NEXT_PUBLIC_APPS_DOMAIN || "agentcloud.kiitroboticsociety.in";

  const fallbackUrl =
    appsDomain === "localhost"
      ? `http://${appSlug}.apps.localhost:8080`
      : `https://${appsDomain}/apps/${appSlug}`;

  const appUrl = deployment?.url || project?.url || fallbackUrl;

  const commitSha =
    deployment?.initial_commit_sha ||
    deployment?.scan_report?.commit_sha ||
    "main";

  const rawRepo =
    deployment?.repository?.full_name ||
    project?.repo ||
    (deployment?.slug ? `agentcloud/${deployment.slug}` : "");

  const repoSlug = rawRepo
    ? rawRepo.startsWith("github.com/")
      ? rawRepo
      : `github.com/${rawRepo}`
    : "github.com/agentcloud/fastapi-service";

  const isDeployed = currentState === "RUNNING" || currentState === "LIVE";

  const tabs = [
    {
      key: "overview" as const,
      label: isDeployed ? "1. Observability & Overview" : "1. Repository Scan",
      href: `/projects/${projectId}`,
      icon: isDeployed ? Activity : Layers,
    },
    {
      key: "deploy" as const,
      label: "2. Sandbox & Pipeline",
      href: `/projects/${projectId}/deploy`,
      icon: Terminal,
    },
    {
      key: "fixes" as const,
      label: "3. AI Fixes & Diff",
      href: `/projects/${projectId}/fixes`,
      icon: Sparkles,
    },
    {
      key: "settings" as const,
      label: "4. Settings & Secrets",
      href: `/projects/${projectId}/settings`,
      icon: Settings,
    },
    {
      key: "live" as const,
      label: "5. Live Confirmation",
      href: `/projects/${projectId}/live`,
      icon: Globe,
    },
  ];

  return (
    <section className="border-b border-zinc-800 pb-0 pt-6">
      {/* Top Row: Title, Metadata & Action Controls */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-1.5 font-mono text-xs text-zinc-400">
            <Link href="/projects" className="hover:text-zinc-100">
              Projects
            </Link>
            <ChevronRight className="h-3.5 w-3.5 text-zinc-600" />
            <span className="text-zinc-200">{projectName}</span>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
              {projectName}
            </h1>
            <StatusBadge state={currentState} />
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-3 font-mono text-xs text-zinc-400">
            <span>{repoSlug}</span>
            <span className="text-zinc-700">•</span>
            <span className="inline-flex items-center gap-1">
              <GitBranch className="h-3 w-3 text-zinc-500" />
              <span>main</span>
            </span>
            <span className="text-zinc-700">•</span>
            <span className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[11px] text-zinc-300">
              <GitCommit className="h-3 w-3 text-zinc-500" />
              <span>{commitSha}</span>
            </span>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowTopologyStrip((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-800 bg-[#121215] px-3 text-xs font-mono text-zinc-300 transition-colors hover:border-zinc-700 hover:bg-zinc-900"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span>{showTopologyStrip ? "Hide Service Map" : "Live Service Map"}</span>
          </button>

          {["AWAITING_APPROVAL", "BLOCKED", "REMEDIATING", "REMEDIATION_REQUIRED", "PASSED"].includes(currentState) && (
            <button
              type="button"
              onClick={() => setGateModalOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-3 text-xs font-medium text-indigo-300 transition-colors hover:bg-indigo-500/20"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Sign-Off Gate</span>
            </button>
          )}

          <Link
            href={`/projects/${projectId}/deploy`}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-800 hover:text-white"
          >
            <Terminal className="h-3.5 w-3.5" />
            <span>Console</span>
          </Link>

          {isDeployed && (
            <a
              href={appUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-zinc-100 px-3 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white"
            >
              <span>Open Live App</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      </div>

      {/* 4-Stage Pipeline Stepper */}
      <div className="mt-5">
        <PipelineStageStepper
          currentState={currentState}
          onOpenGateModal={() => setGateModalOpen(true)}
        />
      </div>

      {/* Collapsible Live Service Packet Topology Strip */}
      {showTopologyStrip && (
        <div className="mt-4">
          <SystemTopologyMap variant="strip" />
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="mt-5 flex flex-wrap items-center gap-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.key;
          return (
            <Link
              key={tab.key}
              href={tab.href}
              className={`flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-xs font-medium transition-colors ${
                isActive
                  ? "border-zinc-100 text-zinc-100"
                  : "border-transparent text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </div>

      {/* Pre-Deployment Gatekeeper Modal */}
      <GatekeeperModal
        isOpen={gateModalOpen}
        deploymentId={projectId}
        artifactHash={deployment?.approved_artifact_hash}
        commitSha={commitSha}
        onClose={() => setGateModalOpen(false)}
        onApproved={onRefresh}
        onRejected={onRefresh}
      />
    </section>
  );
}

