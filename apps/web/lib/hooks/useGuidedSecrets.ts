"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { parseDotEnvText } from "@/components/settings/SecretsTable";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import type { DeploymentRecord } from "@/lib/api/types";
import { isDatabaseFailure } from "@/lib/deployment/failureKind";

export type DbMode = "provisioned" | "external" | "none";

type SecretsData = Awaited<ReturnType<typeof deploymentsApi.getSecrets>>;
type LocalhostWarning = NonNullable<SecretsData["warnings"]>[number];

/**
 * Overview's guided secrets and database setup: what's missing, the form's
 * values, .env import, and saving. Saving patches the shared record and then
 * reloads it (refresh).
 */
export function useGuidedSecrets({
  deploymentId: id,
  deployment,
  secretsData,
  patchDeployment,
  refresh,
}: {
  deploymentId: string;
  deployment: DeploymentRecord | null;
  secretsData: SecretsData | undefined;
  patchDeployment: (patch: Partial<DeploymentRecord>) => void;
  refresh: () => Promise<void>;
}) {
  const [secretInputs, setSecretInputs] = useState<Record<string, string>>({});
  const [submittingSecrets, setSubmittingSecrets] = useState(false);
  const [secretsNotice, setSecretsNotice] = useState<string | null>(null);
  const [secretsError, setSecretsError] = useState<string | null>(null);
  const [localhostWarnings, setLocalhostWarnings] = useState<LocalhostWarning[]>([]);
  const [showEnvPaste, setShowEnvPaste] = useState(false);
  const [envPasteText, setEnvPasteText] = useState("");
  const guidedEnvInputRef = useRef<HTMLInputElement>(null);
  const [dbMode, setDbMode] = useState<DbMode>("provisioned");
  const [externalDbUrl, setExternalDbUrl] = useState("");
  const [showFixDbPanel, setShowFixDbPanel] = useState(false);

  // Secret requirements & masked saved items (shared with Settings).
  const savedSecretItems = useMemo(() => secretsData?.items || [], [secretsData]);
  const missingSecretDetails = useMemo(() => {
    const res = secretsData;
    if (!res) return [];
    return res.missing_details && res.missing_details.length > 0
      ? res.missing_details
      : (res.missing || []).map((k) => ({
          key: k,
          description: `Application environment secret required by this repository (${k}).`,
          where_to_get: "Copy this value from your third-party provider dashboard.",
        }));
  }, [secretsData]);

  // Warnings and the database choice start from the server's answer and can then change on this page.
  useEffect(() => {
    const res = secretsData;
    if (!res) return;
    const t = setTimeout(() => {
      setLocalhostWarnings(res.warnings || []);
      if (res.db_mode === "external" || res.db_mode === "provisioned" || res.db_mode === "none") {
        setDbMode(res.db_mode);
      }
    }, 0);
    return () => clearTimeout(t);
  }, [secretsData]);

  const submitSecretMap = async (payload: Record<string, string>) => {
    if (Object.keys(payload).length === 0) {
      setSecretsError("Please enter or import a value for at least one secret.");
      return;
    }
    setSubmittingSecrets(true);
    setSecretsError(null);
    setSecretsNotice(null);
    try {
      const res = await deploymentsApi.submitSecrets(id, payload);
      setSecretInputs({});
      if (res.warnings) {
        setLocalhostWarnings(res.warnings);
      }
      if (res.state && res.state !== "AWAITING_SECRETS") {
        patchDeployment({ state: res.state as DeploymentRecord["state"] });
      }
      setSecretsNotice(
        res.missing && res.missing.length === 0
          ? "Secrets saved securely. The deployment is resuming."
          : `Saved ${Object.keys(payload).length} key(s). Still missing: ${res.missing.join(", ")}`
      );
      await refresh();
    } catch (err: unknown) {
      setSecretsError(
        err instanceof Error ? err.message : "Failed to encrypt and save secrets."
      );
    } finally {
      setSubmittingSecrets(false);
    }
  };

  const hasDetectedDatabase = Boolean(
    deployment?.scan_report?.raw_analysis?.database?.detected ||
      missingSecretDetails.some((m) => m.key === "DATABASE_URL") ||
      localhostWarnings.length > 0
  );

  const isDatabaseRelatedFailure = isDatabaseFailure({
    failureClass: deployment?.failure_class,
    error: deployment?.error,
    hasDetectedDatabase,
  });

  const visibleMissingSecrets = missingSecretDetails.filter(
    (item) =>
      !(
        (dbMode === "provisioned" || dbMode === "none") &&
        (item.key === "DATABASE_URL" || item.key === "DB_URL")
      )
  );

  const handleSkipDatabase = async () => {
    setSubmittingSecrets(true);
    setSecretsError(null);
    setSecretsNotice(null);
    try {
      setDbMode("none");
      const dbRes = await deploymentsApi.configureDatabase(id, "none");
      if (dbRes.scan_report) {
        patchDeployment({ scan_report: dbRes.scan_report });
      }
      if (dbRes.state && dbRes.state !== "AWAITING_SECRETS") {
        patchDeployment({ state: dbRes.state as DeploymentRecord["state"] });
      }
      setSecretsNotice("Database skipped — continuing deployment without a database.");
      await refresh();
    } catch (err: unknown) {
      setSecretsError(
        err instanceof Error ? err.message : "Failed to skip database configuration."
      );
    } finally {
      setSubmittingSecrets(false);
    }
  };

  const handleSaveGuidedSecrets = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: Record<string, string> = {};
    for (const [k, v] of Object.entries(secretInputs)) {
      if (v.trim()) payload[k.trim()] = v.trim();
    }
    if (hasDetectedDatabase && dbMode === "external" && externalDbUrl.trim() && !payload.DATABASE_URL) {
      payload.DATABASE_URL = externalDbUrl.trim();
    }

    setSubmittingSecrets(true);
    setSecretsError(null);
    setSecretsNotice(null);
    try {
      if (Object.keys(payload).length > 0) {
        const secRes = await deploymentsApi.submitSecrets(id, payload);
        if (secRes.scan_report) {
          patchDeployment({ scan_report: secRes.scan_report });
        }
        if (secRes.warnings) setLocalhostWarnings(secRes.warnings);
      }
      if (hasDetectedDatabase) {
        const dbRes = await deploymentsApi.configureDatabase(
          id,
          dbMode,
          dbMode === "external" ? externalDbUrl.trim() || payload.DATABASE_URL : undefined
        );
        if (dbRes.state && dbRes.state !== "AWAITING_SECRETS") {
          patchDeployment({ state: dbRes.state as DeploymentRecord["state"] });
        }
        setSecretsNotice(
          dbMode === "provisioned"
            ? "Database provisioning enabled & pipeline resumed."
            : dbMode === "none"
            ? "Database skipped & pipeline resumed."
            : "Database configuration saved & pipeline resumed."
        );
      } else if (Object.keys(payload).length === 0) {
        setSecretsError("Please enter or import a value for at least one secret.");
        setSubmittingSecrets(false);
        return;
      }
      setSecretInputs({});
      await refresh();
    } catch (err: unknown) {
      setSecretsError(
        err instanceof Error ? err.message : "Failed to save database / secret configuration."
      );
    } finally {
      setSubmittingSecrets(false);
    }
  };

  const handleApplyDatabaseFix = async (mode: "provisioned" | "external") => {
    setSubmittingSecrets(true);
    setSecretsError(null);
    try {
      await deploymentsApi.configureDatabase(
        id,
        mode,
        mode === "external" ? externalDbUrl.trim() : undefined
      );
      if (deployment?.has_good_image && ["FAILED", "ERROR"].includes(deployment.state)) {
        await deploymentsApi.retryFromLastGoodImage(id);
      }
      setShowFixDbPanel(false);
      await refresh();
    } catch (err: unknown) {
      setSecretsError(
        err instanceof Error ? err.message : "Failed to apply database fix."
      );
    } finally {
      setSubmittingSecrets(false);
    }
  };

  const handleGuidedEnvImport = async (rawText: string) => {
    const parsed = parseDotEnvText(rawText);
    if (Object.keys(parsed).length === 0) {
      setSecretsError("No valid KEY=VALUE entries found in .env content.");
      return;
    }
    setShowEnvPaste(false);
    setEnvPasteText("");
    await submitSecretMap(parsed);
  };

  const handleGuidedEnvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const text = await file.text();
    await handleGuidedEnvImport(text);
  };

  return {
    secretInputs,
    setSecretInputs,
    submittingSecrets,
    secretsNotice,
    secretsError,
    localhostWarnings,
    showEnvPaste,
    setShowEnvPaste,
    envPasteText,
    setEnvPasteText,
    guidedEnvInputRef,
    dbMode,
    setDbMode,
    externalDbUrl,
    setExternalDbUrl,
    showFixDbPanel,
    setShowFixDbPanel,
    savedSecretItems,
    hasDetectedDatabase,
    isDatabaseRelatedFailure,
    visibleMissingSecrets,
    handleSkipDatabase,
    handleSaveGuidedSecrets,
    handleApplyDatabaseFix,
    handleGuidedEnvImport,
    handleGuidedEnvFile,
  };
}
