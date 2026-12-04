"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { RotateCw, XCircle, Radio } from "lucide-react";
import Navbar from "@/components/layout/Navbar";
import ProjectWorkspaceHeader from "@/components/deployment/ProjectWorkspaceHeader";
import SandboxTesterView from "@/components/sandbox/SandboxTesterView";
import FinalDeploymentView from "@/components/deployment/FinalDeploymentView";
import { useDeploymentStream } from "@/lib/hooks/useDeploymentStream";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { DeploymentRecord } from "@/lib/api/types";

function DeployPipelineContent() {
  const params = useParams<{ id: string }>();
  const id = params?.id || "";

  const [deployment, setDeployment] = useState<DeploymentRecord | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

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

  const handleCancel = async () => {
    try {
      await deploymentsApi.cancel(id);
      loadDeployment();
    } catch {
      // Fallback
    }
  };

  return (
    <main className="min-h-screen bg-[#09090b] text-zinc-100">
      <Navbar />

      <div className="mx-auto max-w-[1440px] px-4 sm:px-6">
        <ProjectWorkspaceHeader
          projectId={id}
          activeTab="deploy"
          deployment={deployment}
          overrideState={currentState}
          onRefresh={loadDeployment}
        />

        {/* Live SSE Connection Bar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-[#121215] px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2.5">
            <Radio
              className={`h-3.5 w-3.5 ${
                connectionStatus === "connected"
                  ? "text-emerald-400"
                  : "text-indigo-400"
              }`}
            />
            <span className="font-mono text-zinc-300">
              SSE Stream: {connectionStatus.toUpperCase()}
            </span>
            {streamError && (
              <span className="font-mono text-red-400">({streamError})</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={reconnect}
              className="inline-flex h-7 items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2.5 text-xs text-zinc-300 hover:border-zinc-700 hover:text-white"
            >
              <RotateCw className="h-3 w-3" />
              <span>Reconnect SSE</span>
            </button>
            <button
              type="button"
              onClick={handleCancel}
              className="inline-flex h-7 items-center gap-1 rounded border border-red-500/30 bg-red-500/10 px-2.5 text-xs text-red-300 hover:bg-red-500/20"
            >
              <XCircle className="h-3 w-3" />
              <span>Abort Pipeline</span>
            </button>
          </div>
        </div>

        <section className="space-y-6 py-5 pb-20">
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
    </main>
  );
}

export default function DeployPipelinePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#09090b] p-8 text-xs text-zinc-400">
          Loading pipeline console...
        </div>
      }
    >
      <DeployPipelineContent />
    </Suspense>
  );
}
