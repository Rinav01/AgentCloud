"use client";

import { Suspense, useEffect, useMemo, useState, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useParams } from "next/navigation";
import AppShell from "@/components/layout/AppShell";
import ProjectWorkspaceHeader from "@/components/deployment/ProjectWorkspaceHeader";
import DeploymentProgressHero from "@/components/deployment/DeploymentProgressHero";
import GatekeeperModal from "@/components/deployment/GatekeeperModal";
import { DeploymentSecretsGate } from "@/components/deployment/DeploymentSecretsGate";
import {
  ProjectLoadError,
  ProjectNotFound,
  SessionClosedBanner,
} from "@/components/deployment/overview/ProjectLoadStates";
import DatabaseFixPanel from "@/components/deployment/overview/DatabaseFixPanel";
import FailureNextSteps from "@/components/deployment/overview/FailureNextSteps";
import LocalhostUrlWarning from "@/components/deployment/overview/LocalhostUrlWarning";
import ScanSummary from "@/components/deployment/overview/ScanSummary";
import WorkspaceCockpitSkeleton from "@/components/skeletons/WorkspaceCockpitSkeleton";
import BrandedLoader from "@/components/ui/BrandedLoader";
import { useToast } from "@/components/ui/ToastProvider";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { useDeploymentStream } from "@/lib/hooks/useDeploymentStream";
import {
  deploymentKeys,
  useDeploymentSecretsQuery,
  useProjectRecord,
} from "@/lib/hooks/useDeploymentQueries";
import { useGuidedSecrets } from "@/lib/hooks/useGuidedSecrets";
import { deploymentFromProject } from "@/lib/deployment/projectRecord";
import { resolveEffectiveDeploymentState } from "@/lib/deployment/deploymentStateModel";
import { useElapsedSeconds } from "@/lib/deployment/useElapsedSeconds";
import { recordRecentProject } from "@/lib/recentProjects";
import { DeploymentRecord } from "@/lib/api/types";
import { deployedBranchLabel, deployedCommit } from "@/lib/deployment/revision";

function ProjectDetailContent() {
  const params = useParams<{ id: string }>();
  const id = params?.id || "";
  const { toast } = useToast();

  const queryClient = useQueryClient();
  // One shared record for every tab: the deployment, or a plain project row if there is none.
  // A load error is not "not found"; a failed refresh keeps the page and shows a toast.
  const record = useProjectRecord(id, { notifyRefreshErrors: true });
  const project = record.project;
  const deployment = useMemo(
    () => record.deployment ?? (record.project ? deploymentFromProject(record.project, id) : null),
    [record.deployment, record.project, id]
  );
  const notFound = record.kind === "missing";
  const loadError = record.loadError;
  const [retrying, setRetrying] = useState(false);
  const loading = record.isLoading || (retrying && !deployment);
  // Optimistic updates go to the shared cache, so every tab sees them.
  const patchDeployment = (patch: Partial<DeploymentRecord>) => {
    queryClient.setQueryData<DeploymentRecord>(deploymentKeys.detail(id), (prev) =>
      prev ? { ...prev, ...patch } : prev
    );
  };
  const secretsQuery = useDeploymentSecretsQuery(id, { enabled: Boolean(deployment) });
  const [gateModalOpen, setGateModalOpen] = useState(false);

  const terminalStates = ["LIVE", "RUNNING", "FAILED", "CANCELLED", "STOPPED", "ERROR"];
  const elapsedSeconds = useElapsedSeconds(deployment, terminalStates);
  const {
    state: streamState,
    connectionStatus: streamConnectionStatus,
    sessionClosed,
  } = useDeploymentStream(deployment && !notFound ? id : null, deployment?.state || "QUEUED");

  const effectiveState = resolveEffectiveDeploymentState({
    queryState: deployment?.state,
    streamState,
    streamConnected: streamConnectionStatus === "connected",
  });

  // Reload the record and its secrets after an action.
  const refresh = async () => {
    await Promise.all([
      record.refetch(),
      queryClient.invalidateQueries({ queryKey: deploymentKeys.secrets(id) }),
    ]);
  };

  // Retry is offered once per page (by the action bar or the state card), always doing the same thing.
  const handleRetry = async () => {
    try {
      await deploymentsApi.redeploy(id);
      await refresh();
    } catch (err) {
      toast({ tone: "error", title: "Couldn't restart the deployment", description: err instanceof Error ? err.message : "Please try again." });
    }
  };

  const guided = useGuidedSecrets({
    deploymentId: id,
    deployment,
    secretsData: secretsQuery.data,
    patchDeployment,
    refresh,
  });

  useEffect(() => {
    if (record.kind === "deployment" && project?.name) recordRecentProject(id, project.name);
  }, [id, record.kind, project?.name]);

  // Immediately refresh when SSE stream reports a new stage
  // (the stream only patches the state; a new stage can bring new fields such as the scan report)
  useEffect(() => {
    if (streamState && deployment) {
      void queryClient.invalidateQueries({ queryKey: deploymentKeys.detail(id) });
    }
  }, [streamState]);

  // Secrets (shared with Settings) are reloaded when the stage changes.
  const prevStateRef = useRef<string | null>(null);
  useEffect(() => {
    if (!id || !deployment) return;
    if (prevStateRef.current !== null && prevStateRef.current !== deployment.state) {
      void queryClient.invalidateQueries({ queryKey: deploymentKeys.secrets(id) });
    }
    prevStateRef.current = deployment.state;
  }, [id, deployment?.state]);

  const scanNeedsAttention = (d: DeploymentRecord) =>
    d.state === "BLOCKED" ||
    (d.scan_report?.blocking_count ?? 0) > 0 ||
    (d.scan_report?.warning_count ?? 0) > 0;
  const renderScan = (d: DeploymentRecord) => (
    <ScanSummary
      projectId={id}
      deployment={d}
      onRefresh={refresh}
      onOpenApprovalGate={() => setGateModalOpen(true)}
      missingSecrets={
        secretsQuery.data ? guided.visibleMissingSecrets.map((m) => m.key) : undefined
      }
    />
  );

  return (
    <AppShell>
      <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
        {loading ? (
          <WorkspaceCockpitSkeleton />
        ) : loadError && !deployment ? (
          <ProjectLoadError
            title={loadError.title}
            message={loadError.message}
            onRetry={async () => {
              setRetrying(true);
              try {
                await refresh();
              } finally {
                setRetrying(false);
              }
            }}
          />
        ) : notFound ? (
          <ProjectNotFound />
        ) : (
          <>
            <ProjectWorkspaceHeader
              projectId={id}
              activeTab="overview"
              project={project}
              deployment={deployment}
              overrideState={effectiveState}
            />

            <section className="space-y-6 py-6 pb-20">
              {sessionClosed && <SessionClosedBanner />}

              {/* The one card for this state: what is happening and the one thing to do */}
              {deployment && (
                <DeploymentProgressHero
                  projectId={id}
                  deployment={deployment}
                  overrideState={effectiveState}
                  elapsedSeconds={elapsedSeconds}
                  liveUrl={deployment.url || project?.url || null}
                  onOpenGateModal={() => setGateModalOpen(true)}
                  onConfigureSecretsClick={() => {
                    document
                      .getElementById("guided-secrets")
                      ?.scrollIntoView({ behavior: "smooth" });
                  }}
                  onRetry={handleRetry}
                  onCancel={async () => {
                    try {
                      await deploymentsApi.cancel(id);
                      await refresh();
                    } catch (err) {
                      toast({ tone: "error", title: "Couldn't cancel the deployment", description: err instanceof Error ? err.message : "Please try again." });
                    }
                  }}
                />
              )}

              <LocalhostUrlWarning warnings={guided.localhostWarnings} />

              {/* Guided Inline Configure Secrets Card when AWAITING_SECRETS */}
              {deployment?.state === "AWAITING_SECRETS" && (
                <DeploymentSecretsGate
                  deploymentId={id}
                  guidedEnvInputRef={guided.guidedEnvInputRef}
                  submittingSecrets={guided.submittingSecrets}
                  showEnvPaste={guided.showEnvPaste}
                  setShowEnvPaste={guided.setShowEnvPaste}
                  envPasteText={guided.envPasteText}
                  setEnvPasteText={guided.setEnvPasteText}
                  onGuidedEnvFile={guided.handleGuidedEnvFile}
                  onGuidedEnvImport={guided.handleGuidedEnvImport}
                  savedSecretItems={guided.savedSecretItems}
                  secretsError={guided.secretsError}
                  secretsNotice={guided.secretsNotice}
                  hasDetectedDatabase={guided.hasDetectedDatabase}
                  dbMode={guided.dbMode}
                  setDbMode={guided.setDbMode}
                  externalDbUrl={guided.externalDbUrl}
                  setExternalDbUrl={guided.setExternalDbUrl}
                  visibleMissingSecrets={guided.visibleMissingSecrets}
                  secretInputs={guided.secretInputs}
                  setSecretInputs={guided.setSecretInputs}
                  onSaveGuidedSecrets={guided.handleSaveGuidedSecrets}
                  onSkipDatabase={() => void guided.handleSkipDatabase()}
                />
              )}

              {/* Fix database modal/inline panel when triggered from What To Do Next */}
              {guided.showFixDbPanel && (
                <DatabaseFixPanel
                  externalDbUrl={guided.externalDbUrl}
                  setExternalDbUrl={guided.setExternalDbUrl}
                  submitting={guided.submittingSecrets}
                  onApply={(mode) => void guided.handleApplyDatabaseFix(mode)}
                  onClose={() => guided.setShowFixDbPanel(false)}
                />
              )}

              {/* After a failure: what else can help. The AI-fix workspace itself is on AI Fixes. */}
              {(deployment?.state === "FAILED" || deployment?.state === "ERROR") && (
                <FailureNextSteps
                  projectId={id}
                  failureClass={deployment.failure_class}
                  error={deployment.error}
                  onFixDatabase={
                    guided.isDatabaseRelatedFailure ? () => guided.setShowFixDbPanel(true) : undefined
                  }
                />
              )}

              {/* The code scan is shown only when it found something; otherwise it waits under Details. */}
              {deployment &&
                (scanNeedsAttention(deployment) ? (
                  renderScan(deployment)
                ) : (
                  <details>
                    <summary className="cursor-pointer text-xs text-zinc-400 hover:text-zinc-200">
                      Details
                    </summary>
                    <div className="pt-3">{renderScan(deployment)}</div>
                  </details>
                ))}
            </section>

            <GatekeeperModal
              isOpen={gateModalOpen}
              deploymentId={id}
              artifactHash={deployment?.approved_artifact_hash}
              commitSha={deployedCommit(deployment)}
              branch={deployedBranchLabel(deployment)}
              testsPassed={deployment?.last_test_result?.passed ?? null}
              blockingCount={deployment?.scan_report?.blocking_count ?? null}
              onClose={() => setGateModalOpen(false)}
              onApproved={refresh}
              onRejected={refresh}
            />
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function ProjectDetailPage() {
  return (
    <Suspense
      fallback={<BrandedLoader message="Loading workspace" hint="Fetching deployment status" />}
    >
      <ProjectDetailContent />
    </Suspense>
  );
}
