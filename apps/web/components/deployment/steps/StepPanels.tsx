"use client";

import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import RemediationAgentView from "@/components/remediation/RemediationAgentView";
import { deploymentKeys, useDeploymentRemediationQueries } from "@/lib/hooks/useDeploymentQueries";
import type { LogLine } from "@/lib/hooks/useDeploymentStream";
import type { DeploymentRecord, DeploymentState } from "@/lib/api/types";
import type { StepId } from "@/lib/deployment/deploymentSteps";
import { STEP_LABELS } from "@/lib/deployment/deploymentSteps";

const LINK = "text-xs text-indigo-300 underline-offset-2 hover:text-indigo-200 hover:underline";

/** The last few log lines, so a build visibly moves. The Logs tab has the rest. */
export function RecentLog({ projectId, logs }: { projectId: string; logs: LogLine[] }) {
  if (!logs.length) return null;
  return (
    <div data-testid="recent-log" className="rounded-xl border border-line bg-surface p-4">
      <pre className="space-y-1 overflow-x-auto font-mono text-xs leading-relaxed text-zinc-400">
        {logs.slice(-8).map((line) => (
          <div key={line.id} className={line.level === "ERROR" ? "text-rose-300" : undefined}>
            {line.message}
          </div>
        ))}
      </pre>
      <Link href={`/projects/${projectId}/deploy`} className={`mt-3 inline-block ${LINK}`}>
        All logs
      </Link>
    </div>
  );
}

/** The AI agent at work, fed the same data as the AI fixes tab. */
export function RepairPanel({
  projectId,
  deployment,
  state,
  logs,
  connectionStatus,
  onChanged,
}: {
  projectId: string;
  deployment: DeploymentRecord;
  state: DeploymentState;
  logs: LogLine[];
  connectionStatus: React.ComponentProps<typeof RemediationAgentView>["streamConnectionStatus"];
  onChanged: () => void;
}) {
  const queryClient = useQueryClient();
  const { statusQuery, changesQuery, resultQuery } = useDeploymentRemediationQueries(projectId, {
    enabled: true,
    pollIntervalMs: 2000,
  });
  const reload = () => {
    onChanged();
    void queryClient.invalidateQueries({ queryKey: deploymentKeys.remediationStatus(projectId) });
  };
  return (
    <RemediationAgentView
      deploymentId={projectId}
      pipelineState={state}
      failureClass={deployment.failure_class}
      errorMessage={deployment.error}
      hasGoodImage={deployment.has_good_image}
      artifactHash={deployment.approved_artifact_hash}
      remediationTimeline={deployment.remediation_timeline}
      remediationStatus={statusQuery.data ?? null}
      remediationChanges={changesQuery.data ?? null}
      remediationResult={resultQuery.data ?? null}
      liveLogs={logs}
      streamConnectionStatus={connectionStatus}
      onRemediationTriggered={reload}
      onRedeployTriggered={reload}
      onActionComplete={reload}
    />
  );
}

/** A finished step, looked back on. Read only. */
export function FinishedStep({ step, projectId }: { step: StepId; projectId: string }) {
  const base = `/projects/${projectId}`;
  const link =
    step === "secrets"
      ? { href: `${base}/settings`, label: "Edit in Settings" }
      : step === "build"
        ? { href: `${base}/deploy`, label: "View logs" }
        : step === "repair"
          ? { href: `${base}/fixes`, label: "See the AI changes" }
          : null;

  return (
    <div data-testid="finished-step" className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
        <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
        {STEP_LABELS[step]}: done
      </h2>
      {link && (
        <Link href={link.href} className={LINK}>
          {link.label}
        </Link>
      )}
    </div>
  );
}
