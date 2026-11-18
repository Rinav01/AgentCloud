"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Navbar from "@/components/layout/Navbar";
import ProjectWorkspaceHeader from "@/components/deployment/ProjectWorkspaceHeader";
import RemediationAgentView from "@/components/remediation/RemediationAgentView";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import {
  DeploymentRecord,
  RemediationChangesResponse,
  RemediationJobResult,
  RemediationJobStatus,
} from "@/lib/api/types";

function RemediationFixesContent() {
  const params = useParams<{ id: string }>();
  const id = params?.id || "";

  const [deployment, setDeployment] = useState<DeploymentRecord | null>(null);
  const [remediationStatus, setRemediationStatus] =
    useState<RemediationJobStatus | null>(null);
  const [remediationChanges, setRemediationChanges] =
    useState<RemediationChangesResponse | null>(null);
  const [remediationResult, setRemediationResult] =
    useState<RemediationJobResult | null>(null);

  const loadData = async () => {
    await Promise.all([
      deploymentsApi.getDeployment(id).then(setDeployment).catch(() => null),
      deploymentsApi.getRemediationStatus(id).then(setRemediationStatus).catch(() => null),
      deploymentsApi.getRemediationChanges(id).then(setRemediationChanges).catch(() => null),
      deploymentsApi.getRemediationResult(id).then(setRemediationResult).catch(() => null),
    ]);
  };

  useEffect(() => {
    loadData();
  }, [id]);

  return (
    <main className="min-h-screen bg-[#09090b] text-zinc-100">
      <Navbar />

      <div className="mx-auto max-w-[1440px] px-4 sm:px-6">
        <ProjectWorkspaceHeader
          projectId={id}
          activeTab="fixes"
          deployment={deployment}
          overrideState={deployment?.state || "AWAITING_APPROVAL"}
          onRefresh={loadData}
        />

        <section className="py-6 pb-20">
          <RemediationAgentView
            deploymentId={id}
            pipelineState={deployment?.state || "AWAITING_APPROVAL"}
            remediationStatus={remediationStatus}
            remediationChanges={remediationChanges}
            remediationResult={remediationResult}
            onActionComplete={loadData}
          />
        </section>
      </div>
    </main>
  );
}

export default function RemediationFixesPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#09090b] p-8 text-xs text-zinc-400">
          Loading remediation studio...
        </div>
      }
    >
      <RemediationFixesContent />
    </Suspense>
  );
}
