"use client";

import { Suspense } from "react";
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

function RemediationFixesContent() {
  const params = useParams<{ id: string }>();
  const id = params?.id || "";
  const queryClient = useQueryClient();

  const { data: deployment = null } = useDeploymentQuery(id);
  const isTerminal = isTerminalDeploymentState(deployment?.state);
  const { statusQuery, changesQuery, resultQuery } =
    useDeploymentRemediationQueries(id, {
      enabled: Boolean(id),
      pollIntervalMs: isTerminal ? false : 4000,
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
          overrideState={deployment?.state || "AWAITING_APPROVAL"}
          onRefresh={loadData}
        />

        <section className="py-5 pb-20">
          <RemediationAgentView
            deploymentId={id}
            pipelineState={deployment?.state || "AWAITING_APPROVAL"}
            failureClass={deployment?.failure_class}
            errorMessage={deployment?.error}
            hasGoodImage={deployment?.has_good_image}
            remediationTimeline={deployment?.remediation_timeline}
            remediationStatus={remediationStatus}
            remediationChanges={remediationChanges}
            remediationResult={remediationResult}
            onActionComplete={loadData}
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
