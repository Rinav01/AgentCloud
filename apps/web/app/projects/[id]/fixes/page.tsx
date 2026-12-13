"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Navbar from "@/components/layout/Navbar";
import ProjectWorkspaceHeader from "@/components/deployment/ProjectWorkspaceHeader";
import RemediationAgentView from "@/components/remediation/RemediationAgentView";
import WorkspaceCockpitSkeleton from "@/components/skeletons/WorkspaceCockpitSkeleton";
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
    if (!id) return;
    await Promise.all([
      deploymentsApi
        .getDeployment(id)
        .then(setDeployment)
        .catch(() => null),
      deploymentsApi
        .getRemediationStatus(id)
        .then(setRemediationStatus)
        .catch(() => null),
      deploymentsApi
        .getRemediationChanges(id)
        .then(setRemediationChanges)
        .catch(() => null),
      deploymentsApi
        .getRemediationResult(id)
        .then(setRemediationResult)
        .catch(() => null),
    ]);
  };

  useEffect(() => {
    const init = setTimeout(() => {
      void loadData();
    }, 0);
    const interval = setInterval(() => {
      void loadData();
    }, 4000);
    return () => {
      clearTimeout(init);
      clearInterval(interval);
    };
  }, [id]);

  return (
    <main id="main-content" className="min-h-screen bg-[#09090b] text-zinc-100">
      <Navbar />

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
    </main>
  );
}

export default function RemediationFixesPage() {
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
      <RemediationFixesContent />
    </Suspense>
  );
}
