"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useParams } from "next/navigation";
import Link from "next/link";
import AppShell from "@/components/layout/AppShell";
import ProjectWorkspaceHeader from "@/components/deployment/ProjectWorkspaceHeader";
import SecretsVaultHero from "@/components/settings/SecretsVaultHero";
import DatabaseUrlPrompt from "@/components/settings/DatabaseUrlPrompt";
import SecretsSection, { type SecretsFeedback } from "@/components/settings/SecretsSection";
import DeploymentRulesSection from "@/components/settings/DeploymentRulesSection";
import GeneralSection from "@/components/settings/GeneralSection";
import IdleSleepSection from "@/components/settings/IdleSleepSection";
import DangerZone from "@/components/settings/DangerZone";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { buildSecretRows, isMissingRow } from "@/lib/settings/secretRows";
import {
  deploymentKeys,
  useDeploymentSecretsQuery,
  useProjectRecord,
} from "@/lib/hooks/useDeploymentQueries";
import { useDeploymentStream } from "@/lib/hooks/useDeploymentStream";
import { resolveEffectiveDeploymentState } from "@/lib/deployment/deploymentStateModel";
import BrandedLoader from "@/components/ui/BrandedLoader";
import { toFriendlyError } from "@/lib/errors/friendlyError";

function ProjectSettingsContent() {
  const params = useParams<{ id: string }>();
  const id = params?.id || "";

  const queryClient = useQueryClient();
  // The same shared record and secrets as the other tabs, so their counts can't disagree.
  const record = useProjectRecord(id);
  const { deployment, project } = record;
  const secretsQuery = useDeploymentSecretsQuery(id);
  // Only a real project row can be renamed (PATCH /api/projects/{id}); a
  // deployment's name comes from its repository and can't be saved.
  const hasProjectRow = record.kind === "project";
  const [secretsFeedback, setSecretsFeedback] = useState<SecretsFeedback | null>(null);
  const prevStateRef = useRef<string | null>(null);
  // Set when the app goes live while this page is open. Shown as a banner, not a redirect.
  const [wentLive, setWentLive] = useState(false);
  // Loading failures, shown instead of an empty page or an empty secrets list.
  const loadError = record.loadError ? `${record.loadError.title}: ${record.loadError.message}` : null;
  // A failed reload keeps the last list on screen and says it may be incomplete.
  const secretsLoadError = secretsQuery.error ? toFriendlyError(secretsQuery.error).message : null;

  // Rebuilt on every successful load, even an identical one: the table resets its rows
  // (e.g. brings back one it hid before a failed delete) when it gets a new list.
  const secretsFetchedAt = secretsQuery.dataUpdatedAt;
  const secretsList = useMemo(
    () => buildSecretRows(secretsQuery.data),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [secretsQuery.data, secretsFetchedAt]
  );

  // Reload the record and its secrets after an action.
  const refresh = async () => {
    await Promise.all([
      record.refetch(),
      queryClient.invalidateQueries({ queryKey: deploymentKeys.secrets(id) }),
    ]);
  };

  const stream = useDeploymentStream(id || null, deployment?.state || "QUEUED");
  const effectiveState = resolveEffectiveDeploymentState({
    queryState: deployment?.state,
    streamState: stream.state,
    streamConnected: stream.connectionStatus === "connected",
  });

  // Compare with the state the shared record had before.
  const currentState = deployment?.state;
  useEffect(() => {
    if (!currentState) return;
    const t = setTimeout(() => {
      const prev = prevStateRef.current;
      prevStateRef.current = currentState;
      if (
        prev &&
        prev !== "RUNNING" &&
        prev !== "LIVE" &&
        (currentState === "RUNNING" || currentState === "LIVE")
      ) {
        // Don't pull the user away mid-edit; offer the way there instead.
        setWentLive(true);
      }
    }, 0);
    return () => clearTimeout(t);
  }, [currentState]);

  const handleDeleteSecret = async (key: string) => {
    setSecretsFeedback(null);
    try {
      await deploymentsApi.deleteSecret(id, key);
      await refresh();
    } catch (err) {
      setSecretsFeedback({
        kind: "error",
        msg: `Couldn't delete ${key}: ${err instanceof Error ? err.message : "please try again."}`,
      });
      // The table hides the row optimistically; reload so it reappears.
      await refresh();
    }
  };

  const handleSaveSecrets = async (secretsMap: Record<string, string>) => {
    setSecretsFeedback(null);
    try {
      const res = await deploymentsApi.submitSecrets(id, secretsMap);
      await refresh();
      const updated = await deploymentsApi.getDeployment(id).catch(() => null);
      const isLive =
        res?.state === "RUNNING" || res?.state === "LIVE" || updated?.state === "RUNNING" || updated?.state === "LIVE";
      if (res?.missing && res.missing.length > 0) {
        setSecretsFeedback({
          kind: "missing",
          msg: `Secrets saved. The deployment is still waiting for: ${res.missing.join(", ")}`,
        });
      } else if (isLive) {
        setSecretsFeedback({
          kind: "ok",
          msg: "Secrets saved. Your app is live.",
          link: { href: `/projects/${id}/live`, label: "View your live app" },
        });
      } else {
        setSecretsFeedback({
          kind: "ok",
          msg: "All required secrets are set. The deployment is resuming.",
          link: { href: `/projects/${id}`, label: "Watch progress" },
        });
      }
    } catch (err) {
      console.error("Error submitting secrets:", err);
      setSecretsFeedback({
        kind: "error",
        msg: err instanceof Error ? err.message : "Failed to save secrets.",
      });
    }
  };

  // Navigation only. Approving a deployment must go through the sign-off
  // dialog (GatekeeperModal), which shows the build digest being approved.
  const missingDbSecret = secretsList.find(
    (s) =>
      isMissingRow(s) &&
      /^(DATABASE_URL|MONGO.*URI|POSTGRES.*URL|REDIS_URL)$/i.test(s.key)
  );

  return (
    <AppShell>
      <div className="mx-auto max-w-[1440px] px-4 sm:px-6">
        <ProjectWorkspaceHeader
          projectId={id}
          activeTab="settings"
          project={project}
          deployment={deployment}
          overrideState={effectiveState}
        />

        <section className="mx-auto max-w-5xl space-y-6 py-5 pb-20">
          {loadError && (
            <div
              role="alert"
              data-testid="settings-load-error"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-100"
            >
              <span>Couldn&apos;t load this project&apos;s settings. {loadError}</span>
              <button
                type="button"
                onClick={() => void refresh()}
                className="rounded-md border border-rose-400/40 px-3 py-1 text-xs font-medium hover:bg-rose-500/20 cursor-pointer"
              >
                Try again
              </button>
            </div>
          )}
          {wentLive && (
            <div
              role="status"
              data-testid="went-live-banner"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100"
            >
              <span>Your app is live.</span>
              <Link
                href={`/projects/${id}/live`}
                className="font-medium text-emerald-300 underline underline-offset-4 hover:text-emerald-200"
              >
                View it →
              </Link>
            </div>
          )}
          {secretsList.some(isMissingRow) && (
            <SecretsVaultHero
              state={deployment?.state}
              missingSecretsCount={secretsList.filter(isMissingRow).length}
            />
          )}

          {/* Guided Bring-Your-Own Database Onboarding Banner */}
          {missingDbSecret && (
            <DatabaseUrlPrompt deploymentId={id} secretKey={missingDbSecret.key} onSave={handleSaveSecrets} />
          )}

          <SecretsSection
            feedback={secretsFeedback}
            loadError={secretsLoadError}
            onRetry={() => void refresh()}
            rows={secretsList}
            onSaveSecrets={handleSaveSecrets}
            onDeleteSecret={handleDeleteSecret}
          />

          {(effectiveState === "LIVE" || effectiveState === "RUNNING") && <IdleSleepSection deploymentId={id} />}

          <details>
            <summary className="cursor-pointer text-sm text-zinc-400 hover:text-zinc-200">
              Deployment rules, name and delete
            </summary>
            <div className="mt-4 space-y-6">
              <DeploymentRulesSection requiresManualApproval={deployment?.requires_manual_approval} />
              <GeneralSection projectId={id} project={project} editable={hasProjectRow} />
              <DangerZone projectId={id} project={project} deployment={deployment} />
            </div>
          </details>
        </section>
      </div>
    </AppShell>
  );
}

export default function ProjectSettingsPage() {
  return (
    <Suspense
      fallback={<BrandedLoader message="Loading settings" />}
    >
      <ProjectSettingsContent />
    </Suspense>
  );
}
