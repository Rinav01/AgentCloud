"use client";

import { type ChangeEvent, type FormEvent, type RefObject } from "react";
import Link from "next/link";
import {
  Database,
  FileText,
  KeyRound,
  Rocket,
  ShieldCheck,
  Upload,
} from "lucide-react";
import type { SecretItemMeta } from "@/lib/api/types";

export interface DeploymentSecretsGateProps {
  deploymentId: string;
  guidedEnvInputRef: RefObject<HTMLInputElement | null>;
  submittingSecrets: boolean;
  showEnvPaste: boolean;
  setShowEnvPaste: (updater: (prev: boolean) => boolean) => void;
  envPasteText: string;
  setEnvPasteText: (value: string) => void;
  onGuidedEnvFile: (e: ChangeEvent<HTMLInputElement>) => void;
  onGuidedEnvImport: (text: string) => void;
  savedSecretItems: SecretItemMeta[];
  secretsError: string | null;
  secretsNotice: string | null;
  hasDetectedDatabase: boolean;
  dbMode: "provisioned" | "external" | "none";
  setDbMode: (mode: "provisioned" | "external" | "none") => void;
  externalDbUrl: string;
  setExternalDbUrl: (url: string) => void;
  visibleMissingSecrets: Array<{
    key: string;
    description: string;
    where_to_get: string;
  }>;
  secretInputs: Record<string, string>;
  setSecretInputs: (
    updater: (prev: Record<string, string>) => Record<string, string>
  ) => void;
  onSaveGuidedSecrets: (e: FormEvent) => void;
  onSkipDatabase: () => void;
}

export function DeploymentSecretsGate({
  deploymentId,
  guidedEnvInputRef,
  submittingSecrets,
  showEnvPaste,
  setShowEnvPaste,
  envPasteText,
  setEnvPasteText,
  onGuidedEnvFile,
  onGuidedEnvImport,
  savedSecretItems,
  secretsError,
  secretsNotice,
  hasDetectedDatabase,
  dbMode,
  setDbMode,
  externalDbUrl,
  setExternalDbUrl,
  visibleMissingSecrets,
  secretInputs,
  setSecretInputs,
  onSaveGuidedSecrets,
  onSkipDatabase,
}: DeploymentSecretsGateProps) {
  return (
    <div
      id="guided-secrets"
      data-testid="guided-secrets-card"
      className="rounded-2xl border border-indigo-500/35 bg-surface p-4 sm:p-6 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-0.5 text-xs font-mono text-indigo-300 mb-2">
            <KeyRound className="h-3 w-3" />
            Configure your app secrets
          </div>
          <h3 className="text-lg font-semibold text-zinc-100">
            Enter Required Application Secrets
          </h3>
          <p className="mt-1 text-xs text-zinc-400 max-w-2xl">
            Only application-owned secrets are requested here. Internal platform keys (session secrets, JWT keys, encryption keys) are automatically generated and never asked from you. Values are encrypted at rest with AES-256-GCM and masked after saving.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={guidedEnvInputRef}
            type="file"
            accept=".env,.env.*,text/plain"
            onChange={onGuidedEnvFile}
            className="hidden"
          />
          <button
            type="button"
            disabled={submittingSecrets}
            onClick={() => guidedEnvInputRef.current?.click()}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 hover:border-zinc-600 hover:bg-zinc-800 disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5 text-indigo-300" />
            <span>Upload .env</span>
          </button>
          <button
            type="button"
            disabled={submittingSecrets}
            onClick={() => setShowEnvPaste((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 hover:border-zinc-600 hover:bg-zinc-800 disabled:opacity-50"
          >
            <FileText className="h-3.5 w-3.5 text-indigo-300" />
            <span>{showEnvPaste ? "Close .env Paste" : "Paste .env"}</span>
          </button>
        </div>
      </div>

      {showEnvPaste && (
        <div className="rounded-lg border border-indigo-500/30 bg-canvas p-4 space-y-2">
          <label htmlFor="secrets-gate-env-paste" className="block text-xs font-medium text-zinc-300">
            Paste your <code className="font-mono text-indigo-300">.env</code> contents below to encrypt all variables and auto-resume deployment:
          </label>
          <textarea
            id="secrets-gate-env-paste"
            rows={4}
            value={envPasteText}
            onChange={(e) => setEnvPasteText(e.target.value)}
            placeholder={"PAYPAL_CLIENT_ID=...\nPAYPAL_CLIENT_SECRET=..."}
            className="w-full rounded-md border border-zinc-800 bg-surface p-2.5 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowEnvPaste(() => false)}
              className="h-8 rounded-md border border-zinc-800 px-3 text-xs text-zinc-400 hover:text-zinc-200"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submittingSecrets}
              onClick={() => void onGuidedEnvImport(envPasteText)}
              className="h-8 rounded-md bg-indigo-500 px-3 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
            >
              Encrypt .env &amp; Resume
            </button>
          </div>
        </div>
      )}

      {savedSecretItems.length > 0 && (
        <div className="rounded-lg border border-emerald-500/20 bg-emerald-950/15 p-3 space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>Already Saved &amp; Prefilled (Encrypted)</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {savedSecretItems.map((item) => (
              <span
                key={item.key}
                className="rounded border border-emerald-500/25 bg-canvas px-2.5 py-1 font-mono text-xs text-zinc-200"
              >
                {item.key}: <span className={item.unreadable ? "text-amber-300" : "text-emerald-300"}>{item.masked_value}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {secretsError && (
        <div className="rounded-md border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-xs text-rose-300">
          {secretsError}
        </div>
      )}
      {secretsNotice && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-300">
          {secretsNotice}
        </div>
      )}

      <form onSubmit={onSaveGuidedSecrets} className="space-y-4">
        {hasDetectedDatabase && (
          <div
            data-testid="database-choice-card"
            className="rounded-lg border border-indigo-500/30 bg-canvas p-4 space-y-3"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
              <Database className="h-4 w-4 text-indigo-400" />
              <span>PostgreSQL Database Configuration</span>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <label
                className={`flex cursor-pointer items-start gap-2.5 rounded-md border p-3 text-xs ${
                  dbMode === "provisioned"
                    ? "border-emerald-500/50 bg-emerald-950/20 text-zinc-100"
                    : "border-zinc-800 bg-surface text-zinc-400"
                }`}
              >
                <input
                  type="radio"
                  name="db-mode"
                  value="provisioned"
                  checked={dbMode === "provisioned"}
                  onChange={() => setDbMode("provisioned")}
                  className="mt-0.5"
                />
                <div>
                  <div className="font-semibold text-zinc-100">
                    Provision a database for this deployment
                  </div>
                  <div className="mt-0.5 text-xs text-zinc-400">
                    Starts isolated postgres:16-alpine container + runs Prisma migrations &amp; seed automatically.
                  </div>
                </div>
              </label>
              <label
                className={`flex cursor-pointer items-start gap-2.5 rounded-md border p-3 text-xs ${
                  dbMode === "external"
                    ? "border-indigo-500/50 bg-indigo-950/20 text-zinc-100"
                    : "border-zinc-800 bg-surface text-zinc-400"
                }`}
              >
                <input
                  type="radio"
                  name="db-mode"
                  value="external"
                  checked={dbMode === "external"}
                  onChange={() => setDbMode("external")}
                  className="mt-0.5"
                />
                <div>
                  <div className="font-semibold text-zinc-100">
                    Use my own reachable database URL
                  </div>
                  <div className="mt-0.5 text-xs text-zinc-400">
                    Connect to an external Postgres/Neon/RDS URL reachable from the container.
                  </div>
                </div>
              </label>
              <label
                className={`flex cursor-pointer items-start gap-2.5 rounded-md border p-3 text-xs ${
                  dbMode === "none"
                    ? "border-amber-500/50 bg-amber-950/20 text-zinc-100"
                    : "border-zinc-800 bg-surface text-zinc-400"
                }`}
              >
                <input
                  type="radio"
                  name="db-mode"
                  value="none"
                  checked={dbMode === "none"}
                  onChange={() => setDbMode("none")}
                  className="mt-0.5"
                />
                <div>
                  <div className="font-semibold text-zinc-100">
                    No database needed (Skip)
                  </div>
                  <div className="mt-0.5 text-xs text-zinc-400">
                    Skip database provisioning and DATABASE_URL checks for stateless apps.
                  </div>
                </div>
              </label>
            </div>
            {dbMode === "external" && (
              <input
                aria-label="External database URL"
                type="text"
                data-testid="external-db-url-input"
                value={externalDbUrl}
                onChange={(e) => setExternalDbUrl(e.target.value)}
                placeholder="postgresql://user:password@db-host:5432/dbname"
                className="w-full rounded-md border border-zinc-800 bg-surface px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
            )}
          </div>
        )}

        {visibleMissingSecrets.map((item) => (
          <div
            key={item.key}
            className="rounded-lg border border-zinc-800 bg-canvas p-4 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor={`guided-secret-${item.key}`}
                className="font-mono text-xs font-semibold text-zinc-100"
              >
                {item.key}
              </label>
              <span className="text-xs text-zinc-400">
                Encrypted
              </span>
            </div>
            <p className="text-xs text-zinc-300">{item.description}</p>
            <p className="text-xs text-zinc-400">
              Where to get it: {item.where_to_get}
            </p>
            <input
              id={`guided-secret-${item.key}`}
              data-testid={`guided-secret-input-${item.key}`}
              type="password"
              autoComplete="new-password"
              value={secretInputs[item.key] || ""}
              onChange={(e) =>
                setSecretInputs((prev) => ({
                  ...prev,
                  [item.key]: e.target.value,
                }))
              }
              placeholder={`Paste ${item.key} value...`}
              className="mt-1 w-full rounded-md border border-zinc-800 bg-surface px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-indigo-500"
            />
          </div>
        ))}

        <div className="flex flex-wrap items-center justify-end gap-3">
          <button
            type="button"
            data-testid="skip-database-btn"
            disabled={submittingSecrets}
            onClick={onSkipDatabase}
            className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
          >
            Skip Database &amp; Continue
          </button>
          <Link
            href={`/projects/${deploymentId}/settings`}
            className="rounded-md border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
          >
            Advanced Secrets Editor
          </Link>
          <button
            type="submit"
            data-testid="save-secrets-deploy-btn"
            disabled={submittingSecrets}
            className="inline-flex items-center gap-2 rounded-md bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            <Rocket className="h-3.5 w-3.5" />
            <span>
              {submittingSecrets
                ? "Encrypting & Resuming..."
                : "Save Secrets & Continue to Deploy"}
            </span>
          </button>
        </div>
      </form>
    </div>
  );
}
