"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, RotateCw } from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import ProjectWorkspaceHeader from "@/components/deployment/ProjectWorkspaceHeader";
import PipelineStatusStrip from "@/components/deployment/PipelineStatusStrip";
import TechnicalDetailsDrawer from "@/components/ui/TechnicalDetailsDrawer";
import SandboxTesterView from "@/components/sandbox/SandboxTesterView";
import FinalDeploymentView from "@/components/deployment/FinalDeploymentView";
import WorkspaceCockpitSkeleton from "@/components/skeletons/WorkspaceCockpitSkeleton";
import { useDeploymentStream } from "@/lib/hooks/useDeploymentStream";
import {
  getActiveRunStartMs,
  resolveEffectiveDeploymentState,
} from "@/lib/deployment/deploymentStateModel";
import {
  deploymentKeys,
  isTerminalDeploymentState,
  useDeploymentQuery,
} from "@/lib/hooks/useDeploymentQueries";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { useToast } from "@/components/ui/ToastProvider";
import { detectedPort as portOf, sandboxIdFor } from "@/lib/deployment/projectRecord";

const POST_DEPLOY_STATES = new Set([
  "DEPLOYING",
  "HEALTH_CHECKING",
  "RUNNING",
  "LIVE",
  "STOPPED",
]);

function DeployPipelineContent() {
  const params = useParams<{ id: string }>();
  const id = params?.id || "";
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);

  const {
    data: deployment = null,
    isLoading: initialLoading,
    error: deploymentQueryError,
    refetch,
  } = useDeploymentQuery(id);

  const loadError = deploymentQueryError
    ? deploymentQueryError instanceof Error
      ? deploymentQueryError.message
      : "Deployment status unavailable."
    : null;

  const {
    connectionStatus,
    state: streamState,
    rawLogs,
    error: streamError,
    reconnect,
  } = useDeploymentStream(id, deployment?.state || "QUEUED");

  const loadDeployment = async () => {
    if (!id) return;
    await queryClient.invalidateQueries({ queryKey: deploymentKeys.detail(id) });
    await refetch();
  };

  const currentState = resolveEffectiveDeploymentState({
    queryState: deployment?.state,
    streamState,
    streamConnected: connectionStatus === "connected",
  });
  const isTerminal = isTerminalDeploymentState(currentState);
  const isPostDeploy = POST_DEPLOY_STATES.has(currentState);

  useEffect(() => {
    const startMs = getActiveRunStartMs(deployment);
    if (startMs === null || isTerminal) return;

    const tick = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      setElapsedSeconds(
        Math.max(0, Math.floor((Date.now() - startMs) / 1000))
      );
    };
    const initTimer = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(initTimer);
      clearInterval(timer);
    };
  }, [deployment, isTerminal]);
  const activeSandboxId = sandboxIdFor(deployment) ?? undefined;
  const detectedPort = portOf(deployment);

  const handleCancel = async () => {
    try {
      await deploymentsApi.cancel(id);
      await loadDeployment();
    } catch (err) {
      toast({ tone: "error", title: "Couldn't cancel the deployment", description: err instanceof Error ? err.message : "Please try again." });
    }
  };

  const handleRedeploy = async () => {
    try {
      await deploymentsApi.redeploy(id);
      await loadDeployment();
    } catch (err) {
      toast({ tone: "error", title: "Couldn't restart the deployment", description: err instanceof Error ? err.message : "Please try again." });
    }
  };

  const sandboxLogs = (
    <SandboxTesterView
      deploymentId={id}
      sandboxId={activeSandboxId}
      detectedPort={detectedPort}
      pipelineState={currentState}
      testResult={deployment?.last_test_result}
      logs={rawLogs}
      onRerunTests={loadDeployment}
    />
  );

  return (
    <AppShell>
      <div className="mx-auto max-w-[1440px] px-4 sm:px-6">
        <ProjectWorkspaceHeader
          projectId={id}
          activeTab="deploy"
          deployment={deployment}
          overrideState={currentState}
        />

        <section className="space-y-5 py-5 pb-20">
          {loadError && !deployment && !initialLoading && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-950/20 px-4 py-3 text-xs text-rose-200">
              <span className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                <span>{loadError}</span>
              </span>
              <button
                type="button"
                onClick={() => void loadDeployment()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-medium text-rose-200 hover:bg-rose-500/20 cursor-pointer"
              >
                <RotateCw className="h-3.5 w-3.5" />
                <span>Retry</span>
              </button>
            </div>
          )}

          {/* One line of status. The full status and next step are on Overview; this tab is for logs. */}
          <PipelineStatusStrip
            projectId={id}
            state={currentState}
            elapsedSeconds={elapsedSeconds}
            onRetry={handleRedeploy}
            onCancel={handleCancel}
          />

          {isPostDeploy ? (
            <FinalDeploymentView
              deploymentId={id}
              deployment={deployment}
              onRefresh={loadDeployment}
              variant="logs"
            />
          ) : (
            sandboxLogs
          )}

          {/* For people who look for them: stage history, test logs, IDs and the live connection. */}
          <TechnicalDetailsDrawer
            streamStatus={connectionStatus}
            streamError={streamError}
            onReconnectStream={reconnect}
            items={[
              { label: "Deployment ID", value: id },
              { label: "Pipeline State", value: currentState },
              {
                label: "Sandbox / Container",
                value: activeSandboxId || "Allocating...",
              },
              {
                label: "Target Port",
                value: detectedPort ? `:${detectedPort}` : "Auto-detect",
              },
            ]}
          >
            {isPostDeploy && (
              <>
                <FinalDeploymentView
                  deploymentId={id}
                  deployment={deployment}
                  onRefresh={loadDeployment}
                  variant="history"
                />
                {sandboxLogs}
              </>
            )}
          </TechnicalDetailsDrawer>
        </section>
      </div>

    </AppShell>
  );
}

export default function DeployPipelinePage() {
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
      <DeployPipelineContent />
    </Suspense>
  );
}
