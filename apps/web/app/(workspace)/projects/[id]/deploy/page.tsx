"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, RotateCw } from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import ProjectWorkspaceHeader from "@/components/deployment/ProjectWorkspaceHeader";
import DeploymentProgressHero from "@/components/deployment/DeploymentProgressHero";
import GatekeeperModal from "@/components/deployment/GatekeeperModal";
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

  const [gateModalOpen, setGateModalOpen] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [showSandboxPostDeploy, setShowSandboxPostDeploy] = useState(false);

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
  const activeSandboxId =
    deployment?.sandbox_id ||
    (deployment?.deployment_handle?.container_id
      ? `ctr-${deployment.deployment_handle.container_id}`
      : undefined);
  const detectedPort =
    deployment?.last_test_result?.port ||
    deployment?.deployment_handle?.port ||
    (
      deployment?.scan_report?.raw_analysis?.components as
        | Array<{ port?: number }>
        | undefined
    )?.[0]?.port ||
    null;

  const missingSecretsCount =
    deployment?.scan_report?.raw_analysis?.environment?.missing_secrets
      ?.length ||
    deployment?.scan_report?.raw_analysis?.environment?.missing_variables
      ?.length ||
    0;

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

  return (
    <AppShell>
      <div className="mx-auto max-w-[1440px] px-4 sm:px-6">
        <ProjectWorkspaceHeader
          projectId={id}
          activeTab="deploy"
          deployment={deployment}
          overrideState={currentState}
          onRefresh={loadDeployment}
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

          {/* Guided Progress Hero + State-Reactive Animated SVG Canvas */}
          <DeploymentProgressHero
            projectId={id}
            deployment={deployment}
            overrideState={currentState}
            elapsedSeconds={elapsedSeconds}
            missingSecretsCount={missingSecretsCount}
            onOpenGateModal={() => setGateModalOpen(true)}
            onRetry={handleRedeploy}
            onCancel={handleCancel}
            hideViewLogsAction={true}
          />

          {/* Progressive Disclosure for Low-Level SSE, Container & Port Telemetry */}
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
          />

          {isPostDeploy ? (
            <>
              <FinalDeploymentView
                deploymentId={id}
                deployment={deployment}
                onRefresh={loadDeployment}
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowSandboxPostDeploy((v) => !v)}
                  className="rounded-lg border border-zinc-800 bg-surface px-3 py-1.5 font-mono text-[11px] text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200 cursor-pointer"
                >
                  {showSandboxPostDeploy
                    ? "Hide Sandbox Verification Logs"
                    : "Inspect Sandbox Verification Logs"}
                </button>
              </div>
              {showSandboxPostDeploy && (
                <SandboxTesterView
                  deploymentId={id}
                  sandboxId={activeSandboxId}
                  detectedPort={detectedPort}
                  pipelineState={currentState}
                  testResult={deployment?.last_test_result}
                  logs={rawLogs}
                  onRerunTests={loadDeployment}
                />
              )}
            </>
          ) : (
            <SandboxTesterView
              deploymentId={id}
              sandboxId={activeSandboxId}
              detectedPort={detectedPort}
              pipelineState={currentState}
              testResult={deployment?.last_test_result}
              logs={rawLogs}
              onRerunTests={loadDeployment}
            />
          )}
        </section>
      </div>

      <GatekeeperModal
        isOpen={gateModalOpen}
        deploymentId={id}
        artifactHash={deployment?.approved_artifact_hash}
        commitSha={
          deployment?.initial_commit_sha ||
          deployment?.scan_report?.commit_sha ||
          "main"
        }
        branch={deployment?.repository?.default_branch || "main"}
        testsPassed={deployment?.last_test_result?.passed ?? null}
        blockingCount={deployment?.scan_report?.blocking_count ?? null}
        onClose={() => setGateModalOpen(false)}
        onApproved={loadDeployment}
        onRejected={loadDeployment}
      />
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
