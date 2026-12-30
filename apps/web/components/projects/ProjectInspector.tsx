"use client";

import { useState } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import { SpringCounter } from "@/components/motion";
import { BLUR_SWAP_TRANSITION, useMotionEngine } from "@/lib/motion-engine";
import {
  Activity,
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  GitBranch,
  KeyRound,
  Play,
  RotateCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
} from "lucide-react";
import Button from "@/components/ui/Button";
import StatusBadge from "@/components/ui/StatusBadge";
import DeploymentLivePreview, {
  validatePreviewUrl,
} from "@/components/deployment/DeploymentLivePreview";
import { StatusDot } from "@/components/projects/ProjectListRow";
import { describeDeploymentState } from "@/lib/deployment/stateCopy";
import { Project } from "@/lib/api/types";
import { useToast } from "@/components/ui/ToastProvider";

export function ProjectInspector({
  project,
  onStart,
  onRedeploy,
  onRequestDelete,
  isStarting,
  isRedeploying,
  isDeleting,
}: {
  project: Project;
  onStart: (project: Project) => void;
  onRedeploy: (project: Project) => void;
  onRequestDelete: (project: Project) => void;
  isStarting: boolean;
  isRedeploying: boolean;
  isDeleting: boolean;
}) {
  const { reducedMotion } = useMotionEngine();
  const { toast } = useToast();
  const [copiedUrl, setCopiedUrl] = useState(false);

  const stateDescriptor = describeDeploymentState(
    project.state ||
      (project.status === "Deployed"
        ? "LIVE"
        : project.status === "Stopped"
          ? "STOPPED"
          : project.status === "Failed"
            ? "FAILED"
            : "BUILDING")
  );
  const targetId = project.deployment_id || project.id;
  const workspaceHref = `/projects/${targetId}`;
  const isLive = project.status === "Deployed" && Boolean(project.url);

  const handleCopyUrl = async () => {
    if (!project.url) return;
    try {
      await navigator.clipboard.writeText(project.url);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      toast({ tone: "error", title: "Couldn't copy the link", description: "Your browser blocked clipboard access. Select the text and copy it manually." });
    }
  };

  return (
    <aside
      aria-label={`Inspector for ${project.name}`}
      data-testid="project-inspector"
      className="overflow-hidden rounded-xl border border-line bg-surface shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
    >
      <motion.div
        key={project.id}
        initial={
          reducedMotion
            ? false
            : { opacity: 0.4, y: 4, filter: "blur(2px)" }
        }
        animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
        transition={BLUR_SWAP_TRANSITION}
      >
      {/* Inspector Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line-subtle bg-raised p-4 sm:p-5">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2">
            <StatusDot status={project.status} state={project.state} />
            <h2 className="truncate font-heading text-base font-semibold text-zinc-100">
              {project.name}
            </h2>
          </div>
          {project.repo && (
            <p className="flex items-center gap-1.5 truncate font-mono text-xs text-zinc-400">
              <GitBranch className="h-3 w-3 shrink-0 text-zinc-400" />
              <span className="truncate">{project.repo}</span>
            </p>
          )}
          {project.owner && !project.owner.isMe && (
            <p className="text-xs text-amber-300">This is {project.owner.name}&apos;s app, not yours.</p>
          )}
        </div>

        <Link
          href={workspaceHref}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-indigo-400/30 bg-indigo-500 px-3 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition-colors hover:bg-indigo-400 active:scale-[0.97]"
        >
          <span>Open Workspace</span>
          <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {/* Live Homepage Preview */}
      <div className="border-b border-line-subtle bg-sunken p-4">
        <DeploymentLivePreview
          projectId={project.id}
          deploymentId={targetId}
          projectName={project.name}
          url={project.url}
          status={project.status}
          state={project.state}
          updated={project.updated}
        />
      </div>

      {/* Pipeline Status & Progress */}
      <div className="space-y-3 border-b border-line-subtle p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <StatusBadge
            state={
              project.state ||
              (project.status === "Deployed"
                ? "LIVE"
                : project.status === "Stopped"
                  ? "STOPPED"
                  : project.status === "Failed"
                    ? "FAILED"
                    : "BUILDING")
            }
          />
          <span className="font-mono text-xs text-zinc-400 tabular-nums">
            <SpringCounter value={stateDescriptor.progressPct} suffix="% complete" />
          </span>
        </div>

        <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
          <motion.div
            className={`h-full w-full rounded-full ${
              project.status === "Failed"
                ? "bg-rose-500"
                : project.status === "Deployed"
                  ? "bg-emerald-500"
                  : project.status === "Stopped"
                    ? "bg-zinc-500"
                    : "bg-indigo-500"
            }`}
            style={{ transformOrigin: "left" }}
            initial={false}
            animate={{ scaleX: stateDescriptor.progressPct / 100 }}
            transition={
              reducedMotion
                ? { duration: 0 }
                : { type: "spring", stiffness: 360, damping: 32 }
            }
          />
        </div>

        <div>
          <p className="text-xs font-semibold text-zinc-100">
            {stateDescriptor.headline}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            {stateDescriptor.explanation}
          </p>
        </div>

        {stateDescriptor.primaryAction && (
          <div className="pt-1">
            {(() => {
              const liveValidation =
                stateDescriptor.primaryAction.kind === "open-live"
                  ? validatePreviewUrl(project.url)
                  : null;
              if (
                stateDescriptor.primaryAction.kind === "open-live" &&
                liveValidation?.isValid
              ) {
                return (
                  <a
                    href={liveValidation.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-indigo-500/35 bg-indigo-500/15 px-3 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>{stateDescriptor.primaryAction.label}</span>
                  </a>
                );
              }
              return (
                <Link
                  href={
                    stateDescriptor.primaryAction.kind === "view-fixes"
                      ? `${workspaceHref}/fixes`
                      : stateDescriptor.primaryAction.kind === "view-logs"
                        ? `${workspaceHref}/deploy`
                        : stateDescriptor.primaryAction.kind === "open-live"
                          ? `${workspaceHref}/live`
                          : workspaceHref
                  }
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-indigo-500/35 bg-indigo-500/15 px-3 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25"
                >
                  {stateDescriptor.primaryAction.kind === "configure-secrets" ? (
                    <KeyRound className="h-3.5 w-3.5" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5" />
                  )}
                  <span>{stateDescriptor.primaryAction.label}</span>
                </Link>
              );
            })()}
          </div>
        )}
      </div>

      {/* Endpoint & Metadata Table */}
      <div className="divide-y divide-line-subtle text-xs">
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
          <span className="text-zinc-400">Live Endpoint</span>
          {isLive && project.url ? (
            <div className="flex min-w-0 items-center gap-1.5">
              <a
                href={project.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-w-0 items-center gap-1 font-mono text-emerald-300 hover:text-emerald-200"
              >
                <span className="max-w-[190px] truncate">
                  {project.url.replace(/^https?:\/\//, "")}
                </span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
              <button
                type="button"
                onClick={handleCopyUrl}
                aria-label="Copy live endpoint URL"
                className="rounded border border-line bg-elevated p-1 text-zinc-400 transition-colors hover:text-white cursor-pointer"
              >
                {copiedUrl ? (
                  <Check className="h-3 w-3 text-emerald-400" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
            </div>
          ) : (
            <span className="font-mono text-zinc-400">Not live yet</span>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
          <span className="text-zinc-400">Deployment ID</span>
          <span className="font-mono text-xs text-zinc-300 tabular-nums">
            {targetId.slice(0, 12)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
          <span className="text-zinc-400">Last Updated</span>
          <span className="font-mono text-xs text-zinc-300 tabular-nums">
            {project.updated}
          </span>
        </div>
      </div>

      {/* Quick Actions Footer */}
      <div className="space-y-2.5 border-t border-line-subtle bg-sunken p-4 sm:p-5">
        <div className="grid grid-cols-2 gap-2">
          <Link
            href={`${workspaceHref}/deploy`}
            aria-label={`Logs for ${project.name}`}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-line bg-elevated px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-line-hover hover:text-white"
          >
            <Terminal className="h-3.5 w-3.5 text-zinc-400" />
            <span>Pipeline &amp; Logs</span>
          </Link>

          <Link
            href={`${workspaceHref}/fixes`}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-line bg-elevated px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-line-hover hover:text-white"
          >
            <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
            <span>AI Fixes</span>
          </Link>

          <Link
            href={`${workspaceHref}/live`}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-line bg-elevated px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-line-hover hover:text-white"
          >
            <Activity className="h-3.5 w-3.5 text-emerald-400" />
            <span>Live &amp; Health</span>
          </Link>

          <Link
            href={`${workspaceHref}/settings`}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-line bg-elevated px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-line-hover hover:text-white"
          >
            <Settings className="h-3.5 w-3.5 text-zinc-400" />
            <span>Settings &amp; Env</span>
          </Link>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {project.status === "Stopped" && project.deployment_id && (
            <Button
              variant="primary"
              size="sm"
              loading={isStarting}
              onClick={() => onStart(project)}
              aria-label={`Start ${project.name}`}
              leftIcon={<Play className="h-3.5 w-3.5" />}
              className="flex-1"
            >
              {isStarting ? "Starting..." : "Start Container"}
            </Button>
          )}
          {project.deployment_id && (
            <Button
              variant="secondary"
              size="sm"
              loading={isRedeploying}
              onClick={() => onRedeploy(project)}
              aria-label={`Redeploy ${project.name}`}
              leftIcon={<RotateCw className="h-3.5 w-3.5" />}
              className="flex-1"
            >
              {isRedeploying ? "Queueing..." : "Redeploy"}
            </Button>
          )}
          <Button
            variant="danger"
            size="sm"
            loading={isDeleting}
            onClick={() => onRequestDelete(project)}
            aria-label={`Delete ${project.name}`}
            leftIcon={<Trash2 className="h-3.5 w-3.5" />}
          >
            {isDeleting ? "Deleting..." : "Delete"}
          </Button>
        </div>
      </div>
      </motion.div>
    </aside>
  );
}
