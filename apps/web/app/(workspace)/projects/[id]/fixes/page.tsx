"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import AppShell from "@/components/layout/AppShell";
import ProjectWorkspaceHeader from "@/components/deployment/ProjectWorkspaceHeader";
import RemediationAgentView from "@/components/remediation/RemediationAgentView";
import WorkspaceCockpitSkeleton from "@/components/skeletons/WorkspaceCockpitSkeleton";
import {
  deploymentKeys,
  isTerminalDeploymentState,
  useDeploymentQuery,
  useDeploymentRemediationQueries,
} from "@/lib/hooks/useDeploymentQueries";
import { useDeploymentStream } from "@/lib/hooks/useDeploymentStream";
import { resolveEffectiveDeploymentState } from "@/lib/deployment/deploymentStateModel";

import type { DeploymentState } from "@/lib/api/types";

function RemediationFixesContent() {
  const params = useParams<{ id: string }>();
  const id = params?.id || "";
  const queryClient = useQueryClient();
  const [triggeredFromState, setTriggeredFromState] =
    useState<DeploymentState | null>(null);

  const { data: deployment = null } = useDeploymentQuery(id, {
    pollIntervalMs: triggeredFromState ? 2000 : 4000,
    forcePoll: Boolean(triggeredFromState),
  });
  const stream = useDeploymentStream(
    id || null,
    deployment?.state || "QUEUED"
  );
  const effectiveState = resolveEffectiveDeploymentState({
    queryState: deployment?.state,
    streamState: stream.state,
    streamConnected: stream.connectionStatus === "connected",
    fallback: "AWAITING_APPROVAL",
  });
  const isTerminal = isTerminalDeploymentState(effectiveState);
  const isAwaitingStart =
    triggeredFromState !== null && effectiveState === triggeredFromState;

  useEffect(() => {
    if (
      triggeredFromState !== null &&
      effectiveState !== triggeredFromState &&
      isTerminal
    ) {
      const t = setTimeout(() => setTriggeredFromState(null), 0);
      return () => clearTimeout(t);
    }
  }, [triggeredFromState, effectiveState, isTerminal]);
  const { statusQuery, changesQuery, resultQuery } =
    useDeploymentRemediationQueries(id, {
      enabled: Boolean(id),
      pollIntervalMs: !isTerminal || isAwaitingStart ? 2000 : false,
    });

  const loadData = async () => {
    if (!id) return;
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: deploymentKeys.detail(id) }),
      queryClient.invalidateQueries({ queryKey: deploymentKeys.remediationStatus(id) }),
      queryClient.invalidateQueries({ queryKey: deploymentKeys.remediationChanges(id) }),
      queryClient.invalidateQueries({ queryKey: deploymentKeys.remediationResult(id) }),
    ]);
  };

  const remediationStatus = statusQuery.data ?? null;
  const remediationChanges = changesQuery.data ?? null;
  const remediationResult = resultQuery.data ?? null;

  return (
    <AppShell>
      <div className="mx-auto max-w-[1440px] px-4 sm:px-6">
        <ProjectWorkspaceHeader
          projectId={id}
          activeTab="fixes"
          deployment={deployment}
          overrideState={effectiveState}
          onRefresh={loadData}
        />

        <section className="py-5 pb-20">
          <RemediationAgentView
            deploymentId={id}
            pipelineState={effectiveState}
            failureClass={deployment?.failure_class}
            errorMessage={deployment?.error}
            hasGoodImage={deployment?.has_good_image}
            artifactHash={deployment?.approved_artifact_hash}
            remediationTimeline={deployment?.remediation_timeline}
            remediationStatus={remediationStatus}
            remediationChanges={remediationChanges}
            remediationResult={remediationResult}
            liveLogs={stream.logs}
            streamConnectionStatus={stream.connectionStatus}
            onRemediationTriggered={() => {
              setTriggeredFromState(effectiveState);
              stream.reconnect();
              void loadData();
            }}
            onRedeployTriggered={() => {
              setTriggeredFromState(effectiveState);
              stream.reconnect();
              void loadData();
            }}
            onActionComplete={() => {
              void loadData();
            }}
          />
        </section>
      </div>
    </AppShell>
  );
}

export default function RemediationFixesPage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
            <WorkspaceCockpitSkeleton />
          </div>
        </AppShell>
      }
    >
      <RemediationFixesContent />
    </Suspense>
  );
}
