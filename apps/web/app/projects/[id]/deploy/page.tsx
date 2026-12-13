"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { AlertCircle, RotateCw } from "lucide-react";
import Navbar from "@/components/layout/Navbar";
import ProjectWorkspaceHeader from "@/components/deployment/ProjectWorkspaceHeader";
import DeploymentProgressHero from "@/components/deployment/DeploymentProgressHero";
import GatekeeperModal from "@/components/deployment/GatekeeperModal";
import TechnicalDetailsDrawer from "@/components/ui/TechnicalDetailsDrawer";
import SandboxTesterView from "@/components/sandbox/SandboxTesterView";
import FinalDeploymentView from "@/components/deployment/FinalDeploymentView";
import WorkspaceCockpitSkeleton from "@/components/skeletons/WorkspaceCockpitSkeleton";
import { useDeploymentStream } from "@/lib/hooks/useDeploymentStream";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { DeploymentRecord } from "@/lib/api/types";

function DeployPipelineContent() {
  const params = useParams<{ id: string }>();
  const id = params?.id || "";

  const [deployment, setDeployment] = useState<DeploymentRecord | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [gateModalOpen, setGateModalOpen] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);

  const {
    connectionStatus,
    state: streamState,
    rawLogs,
    error: streamError,
    reconnect,
  } = useDeploymentStream(id, "QUEUED");

  const loadDeployment = async () => {
    if (!id) return;
    try {
      const d = await deploymentsApi.getDeployment(id);
      setDeployment(d);
      setLoadError(null);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Deployment status unavailable."
      );
    } finally {
      setInitialLoading(false);
    }
  };

  useEffect(() => {
    const initTimer = setTimeout(() => {
      void loadDeployment();
    }, 0);
    const interval = setInterval(loadDeployment, 4000);
    return () => {
      clearTimeout(initTimer);
      clearInterval(interval);
    };
  }, [id]);

  useEffect(() => {
    if (!deployment?.created_at) return;
    const startMs = new Date(deployment.created_at).getTime();
    if (Number.isNaN(startMs)) return;

    const tick = () => {
      setElapsedSeconds(
        Math.max(0, Math.floor((Date.now() - startMs) / 1000))
      );
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [deployment?.created_at]);

  const currentState = deployment?.state || streamState;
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
    } catch {
      // Fallback
    }
  };

  const handleRedeploy = async () => {
    try {
      await deploymentsApi.redeploy(id);
      await loadDeployment();
    } catch {
      // Fallback
    }
  };

  return (
    <main id="main-content" className="min-h-screen bg-[#09090b] text-zinc-100">
      <Navbar />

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

          <SandboxTesterView
            deploymentId={id}
            sandboxId={activeSandboxId}
            detectedPort={detectedPort}
            pipelineState={currentState}
            testResult={deployment?.last_test_result}
            logs={rawLogs}
            onRerunTests={loadDeployment}
          />

          <FinalDeploymentView
            deploymentId={id}
            deployment={deployment}
            onRefresh={loadDeployment}
          />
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
        onClose={() => setGateModalOpen(false)}
        onApproved={loadDeployment}
        onRejected={loadDeployment}
      />
    </main>
  );
}

export default function DeployPipelinePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#09090b]">
          <Navbar />
          <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
            <WorkspaceCockpitSkeleton />
          </div>
        </div>
      }
    >
      <DeployPipelineContent />
    </Suspense>
  );
}
