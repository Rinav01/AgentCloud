"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  Trash2,
  Save,
  ShieldCheck,
  GitBranch,
  Rocket,
  ArrowRight,
  Database,
} from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import ProjectWorkspaceHeader from "@/components/deployment/ProjectWorkspaceHeader";
import DeploymentStageCanvas from "@/components/deployment/DeploymentStageCanvas";
import SecretsTable, { SecretRow } from "@/components/settings/SecretsTable";
import { apiRequest } from "@/lib/api/client";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { projectsApi } from "@/lib/api/projectsApi";
import { useDeploymentQuery } from "@/lib/hooks/useDeploymentQueries";
import { useDeploymentStream } from "@/lib/hooks/useDeploymentStream";
import { resolveEffectiveDeploymentState } from "@/lib/deployment/deploymentStateModel";
import BrandedLoader from "@/components/ui/BrandedLoader";
import { Project, DeploymentRecord } from "@/lib/api/types";
import { isMissingResource } from "@/lib/errors/isMissingResource";
import { toFriendlyError } from "@/lib/errors/friendlyError";

function ProjectSettingsContent() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params?.id || "";

  const [project, setProject] = useState<Project | null>(null);
  const [deployment, setDeployment] = useState<DeploymentRecord | null>(null);
  const [secretsList, setSecretsList] = useState<SecretRow[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  // Only a real project row can be renamed (PATCH /api/projects/{id}); a
  // deployment's name comes from its repository and can't be saved.
  const [hasProjectRow, setHasProjectRow] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDeleteText, setConfirmDeleteText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [successMsg, setSuccessMsg] = useState("");
  const [dbUriInput, setDbUriInput] = useState("");
  const [testingDb, setTestingDb] = useState(false);
  const [dbProbeResult, setDbProbeResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [secretsFeedback, setSecretsFeedback] = useState<{
    kind: "missing" | "ok" | "error";
    msg: string;
    /** Where to go next. Shown as a link; Settings never navigates by itself. */
    link?: { href: string; label: string };
  } | null>(null);
  const prevStateRef = useRef<string | null>(null);
  // Set when the app goes live while this page is open. Shown as a banner, not a redirect.
  const [wentLive, setWentLive] = useState(false);
  // Loading failures, shown instead of an empty page or an empty secrets list.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [secretsLoadError, setSecretsLoadError] = useState<string | null>(null);

  const loadData = async () => {
    let resolvedDeployment: DeploymentRecord | null = null;
    let unexpectedError: unknown = null;
    try {
      resolvedDeployment = await deploymentsApi.getDeployment(id);
      setDeployment(resolvedDeployment);
    } catch (err) {
      resolvedDeployment = null;
      if (!isMissingResource(err)) unexpectedError = err;
    }

    let currentProject: Project | null = null;
    if (!resolvedDeployment) {
      try {
        currentProject = await projectsApi.getById(id);
        setHasProjectRow(true);
        setProject(currentProject);
        setName(currentProject.name);
        setDescription(currentProject.description);
        setRepoUrl(currentProject.repo);
      } catch (err) {
        if (!isMissingResource(err) && !unexpectedError) unexpectedError = err;
      }
    }

    if (resolvedDeployment || currentProject) {
      setLoadError(null);
    } else if (unexpectedError) {
      const friendly = toFriendlyError(unexpectedError);
      setLoadError(`${friendly.title}: ${friendly.message}`);
    }

    const d = resolvedDeployment;
    if (d) {
      const repoName =
        d.repository?.name ||
        d.repository?.full_name?.split("/")[1] ||
        d.slug ||
        `Project ${d.id.slice(0, 8)}`;
      const repoSlug = d.repository?.full_name
        ? `github.com/${d.repository.full_name}`
        : "";
      const synProject: Project = {
        id: d.id,
        name: repoName,
        description: `Cloud-native deployment for ${
          d.repository?.full_name || d.slug || d.id
        }`,
        status: (d.state === "RUNNING" || d.state === "LIVE"
          ? "Deployed"
          : d.state === "STOPPED"
            ? "Stopped"
            : d.state === "FAILED" || d.state === "BLOCKED"
              ? "Failed"
              : "Processing") as Project["status"],
        updated: "Just now",
        repo: repoSlug,
        url: d.url,
      };
      setProject(synProject);
      setName((prev) => prev || synProject.name);
      setDescription((prev) => prev || synProject.description);
      setRepoUrl(synProject.repo);
    }

    try {
      const secData = await deploymentsApi.getSecrets(id);
      const configuredKeys = secData?.keys || [];
      const missingKeys = secData?.missing || [];
      const itemsMap = new Map(
        (secData?.items || []).map((item) => [item.key, item])
      );
      const missingMap = new Map(
        (secData?.missing_details || []).map((item) => [item.key, item])
      );

      const rows: SecretRow[] = [
        ...missingKeys
          .filter((m) => !configuredKeys.includes(m))
          .map((m) => {
            const detail = missingMap.get(m);
            return {
              key: m,
              value: "Not configured (your code needs this)",
              environments: ["Production"] as Array<"Production" | "Preview" | "Development">,
              revealed: true,
              description: detail?.description,
              where_to_get: detail?.where_to_get,
            };
          }),
        ...configuredKeys.map((k) => {
          const item = itemsMap.get(k);
          return {
            key: k,
            value: item?.masked_value || "••••••",
            environments: ["Production", "Preview"] as Array<"Production" | "Preview" | "Development">,
            revealed: false,
            description: item?.description,
            where_to_get: item?.where_to_get,
          };
        }),
      ];
      setSecretsList(rows);
      setSecretsLoadError(null);
    } catch (err) {
      // Keep whatever list is on screen and say it couldn't be loaded; an empty
      // list would read as "no secrets".
      setSecretsLoadError(toFriendlyError(err).message);
    }
  };

  useEffect(() => {
    const initTimer = setTimeout(() => {
      void loadData();
    }, 0);
    return () => {
      clearTimeout(initTimer);
    };
  }, [id]);

  const { data: polledDeployment } = useDeploymentQuery(id, {
    pollIntervalMs: 3500,
  });
  const stream = useDeploymentStream(
    id || null,
    polledDeployment?.state || deployment?.state || "QUEUED"
  );
  const effectiveState = resolveEffectiveDeploymentState({
    queryState: polledDeployment?.state || deployment?.state,
    streamState: stream.state,
    streamConnected: stream.connectionStatus === "connected",
  });

  useEffect(() => {
    if (!polledDeployment) return;
    const t = setTimeout(() => {
      const prev = prevStateRef.current;
      prevStateRef.current = polledDeployment.state;
      setDeployment(polledDeployment);
      if (
        prev &&
        prev !== "RUNNING" &&
        prev !== "LIVE" &&
        (polledDeployment.state === "RUNNING" || polledDeployment.state === "LIVE")
      ) {
        // Don't pull the user away mid-edit; offer the way there instead.
        setWentLive(true);
      }
    }, 0);
    return () => clearTimeout(t);
  }, [polledDeployment]);

  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasProjectRow) return;
    setSaving(true);
    setSuccessMsg("");
    setSaveError(null);
    try {
      await apiRequest(`/api/projects/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
        }),
      });
      setSuccessMsg("Changes saved.");
      setTimeout(() => setSuccessMsg(""), 3000);
    } catch (err) {
      // Say it failed. This used to report "saved" whatever happened.
      setSaveError(err instanceof Error ? err.message : "Couldn't save your changes. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSecret = async (key: string) => {
    setSecretsFeedback(null);
    try {
      await deploymentsApi.deleteSecret(id, key);
      await loadData();
    } catch (err) {
      setSecretsFeedback({
        kind: "error",
        msg: `Couldn't delete ${key}: ${err instanceof Error ? err.message : "please try again."}`,
      });
      // The table hides the row optimistically; reload so it reappears.
      await loadData();
    }
  };

  const handleSaveSecrets = async (secretsMap: Record<string, string>) => {
    setSecretsFeedback(null);
    try {
      const res = await deploymentsApi.submitSecrets(id, secretsMap);
      await loadData();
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
  const handleDeployAndConfirm = () => {
    setDeploying(true);
    const isAlreadyLive =
      deployment?.state === "RUNNING" || deployment?.state === "LIVE";
    router.push(isAlreadyLive ? `/projects/${id}/live` : `/projects/${id}/deploy`);
  };

  const handleDelete = async () => {
    const typed = confirmDeleteText.trim();
    const acceptedTargets = [id, project?.id, project?.name, deployment?.slug].filter(
      (v): v is string => Boolean(v && v.trim())
    );
    if (!typed || !acceptedTargets.includes(typed)) {
      setDeleteError(`Please type "${id}"${project?.name ? ` or "${project.name}"` : ""} to confirm permanent deletion.`);
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await projectsApi.delete(project?.id || id, deployment?.id || id);
      router.push("/projects");
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : "Failed to delete project or deployment. Please try again."
      );
      setDeleting(false);
    }
  };

  const missingDbSecret = secretsList.find(
    (s) =>
      s.value.startsWith("Not configured") &&
      /^(DATABASE_URL|MONGO.*URI|POSTGRES.*URL|REDIS_URL)$/i.test(s.key)
  );

  const handleTestDbConnection = async () => {
    if (!missingDbSecret || !dbUriInput.trim()) return;
    setTestingDb(true);
    setDbProbeResult(null);
    try {
      const res = await apiRequest<{ reachable: boolean; host?: string; port?: number; detail?: string }>(
        `/deployments/${id}/secrets/test-connection`,
        {
          method: "POST",
          body: JSON.stringify({ key: missingDbSecret.key, value: dbUriInput.trim() }),
        }
      );
      setDbProbeResult({
        ok: res.reachable,
        msg: res.reachable
          ? `Connected to ${res.host}${res.port ? `:${res.port}` : ""}`
          : res.detail || "Host unreachable",
      });
    } catch (err) {
      setDbProbeResult({
        ok: false,
        msg: err instanceof Error ? err.message : "Invalid connection URL",
      });
    } finally {
      setTestingDb(false);
    }
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-[1440px] px-4 sm:px-6">
        <ProjectWorkspaceHeader
          projectId={id}
          activeTab="settings"
          project={project}
          deployment={deployment}
          overrideState={effectiveState}
          onRefresh={loadData}
        />

        <section className="max-w-5xl space-y-6 py-5 pb-20">
          {loadError && (
            <div
              role="alert"
              data-testid="settings-load-error"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-100"
            >
              <span>Couldn&apos;t load this project&apos;s settings. {loadError}</span>
              <button
                type="button"
                onClick={() => void loadData()}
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
          {/* Animated AES-256-GCM Vault & Pipeline Status Hero */}
          <div className="grid grid-cols-1 items-center gap-5 rounded-2xl border border-zinc-800 bg-surface p-4 sm:p-6 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-7">
              <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/35 bg-indigo-500/10 px-3 py-1 font-mono text-xs font-semibold text-indigo-300">
                <ShieldCheck className="h-3.5 w-3.5 text-indigo-400" />
                <span>ENCRYPTED SECRETS</span>
              </div>
              <h2 className="font-heading text-lg font-bold tracking-tight text-zinc-50 sm:text-xl">
                {deployment?.state === "RUNNING" || deployment?.state === "LIVE"
                  ? "Application secrets synced & live in production"
                  : "Manage your application secrets & project rules"}
              </h2>
              <p className="text-xs leading-relaxed text-zinc-400">
                Only user-owned app variables (such as database URLs or third-party API keys) belong here. Internal platform keys are auto-generated, and saved values are strictly masked and never returned in plaintext.
              </p>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={handleDeployAndConfirm}
                  disabled={deploying}
                  className="inline-flex min-h-9 w-full items-center justify-center gap-2 rounded-lg bg-emerald-400 px-4 py-2 text-xs font-semibold text-zinc-950 shadow-md shadow-emerald-500/10 transition-[color,background-color,transform] duration-150 hover:bg-emerald-300 active:scale-[0.97] disabled:opacity-50 sm:w-auto cursor-pointer"
                >
                  <Rocket className="h-3.5 w-3.5" />
                  <span>
                    {deploying
                      ? "Routing..."
                      : deployment?.state === "RUNNING" ||
                          deployment?.state === "LIVE"
                        ? "View Live Link Confirmation"
                        : "Continue to Deploy Pipeline"}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="lg:col-span-5">
              <DeploymentStageCanvas
                scene="secrets-vault"
                state={deployment?.state}
                missingSecretsCount={
                  secretsList.filter((s) =>
                    s.value.startsWith("Not configured")
                  ).length
                }
              />
            </div>
          </div>

          {/* Guided Bring-Your-Own Database Onboarding Banner */}
          {missingDbSecret && (
            <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/[0.06] p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <Database className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" />
                <div>
                  <h3 className="text-xs font-semibold text-zinc-100">
                    Database Connection Required (<code className="font-mono text-indigo-300">{missingDbSecret.key}</code>)
                  </h3>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    The repository scanner detected a missing external database URL. Test reachability and save it securely to unblock deployment.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  aria-label="Database URL"
                  type="password"
                  value={dbUriInput}
                  onChange={(e) => setDbUriInput(e.target.value)}
                  placeholder="postgresql://user:pass@host:5432/dbname or mongodb+srv://..."
                  className="h-9 min-w-[260px] flex-1 rounded-md border border-zinc-800 bg-canvas px-3 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-indigo-500/60 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={testingDb || !dbUriInput.trim()}
                  onClick={handleTestDbConnection}
                  className="h-9 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
                >
                  {testingDb ? "Probing..." : "Test Connection"}
                </button>
                <button
                  type="button"
                  disabled={!dbUriInput.trim()}
                  onClick={async () => {
                    await handleSaveSecrets({ [missingDbSecret.key]: dbUriInput.trim() });
                    setDbUriInput("");
                  }}
                  className="h-9 rounded-md bg-indigo-600 px-3 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  Save & Resume
                </button>
              </div>
              {dbProbeResult && (
                <p className={`text-xs font-mono ${dbProbeResult.ok ? "text-emerald-400" : "text-rose-300"}`}>
                  {dbProbeResult.msg}
                </p>
              )}
            </div>
          )}

          {secretsFeedback && (
            <div
              role={secretsFeedback.kind === "error" ? "alert" : "status"}
              data-testid="secrets-feedback"
              className={`rounded-lg border px-4 py-3 text-xs font-mono ${
                secretsFeedback.kind === "missing"
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                  : secretsFeedback.kind === "error"
                  ? "border-rose-500/35 bg-rose-500/10 text-rose-200"
                  : "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
              }`}
            >
              <span>{secretsFeedback.msg}</span>
              {secretsFeedback.link && (
                <Link
                  href={secretsFeedback.link.href}
                  className="ml-2 underline underline-offset-4 hover:text-white"
                >
                  {secretsFeedback.link.label} →
                </Link>
              )}
            </div>
          )}

          {secretsLoadError && (
            <div
              role="alert"
              data-testid="secrets-load-error"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
            >
              <span>
                Couldn&apos;t load your secrets, so this list may be incomplete. {secretsLoadError}
              </span>
              <button
                type="button"
                onClick={() => void loadData()}
                className="rounded-md border border-rose-400/40 px-3 py-1 font-medium hover:bg-rose-500/20 cursor-pointer"
              >
                Try again
              </button>
            </div>
          )}

          {/* Secrets Vault Table */}
          <SecretsTable
            initialSecrets={secretsList}
            onSaveSecrets={handleSaveSecrets}
            onDeleteSecret={handleDeleteSecret}
          />

          {/* Deployment rules: read-only. These were toggles that never saved anything. */}
          <div className="rounded-lg border border-zinc-800 bg-surface p-5" data-testid="deployment-rules">
            <h3 className="text-sm font-semibold text-zinc-100">Deployment rules</h3>
            <dl className="mt-3 space-y-2 text-xs">
              <div className="flex items-start justify-between gap-3">
                <dt className="flex items-center gap-2 text-zinc-300">
                  <ShieldCheck className="h-4 w-4 text-indigo-400" aria-hidden />
                  Manual sign-off before going live
                </dt>
                <dd className="font-medium text-zinc-100">
                  {deployment?.requires_manual_approval == null
                    ? "Not reported"
                    : deployment.requires_manual_approval
                      ? "On"
                      : "Off"}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="flex items-center gap-2 text-zinc-300">
                  <GitBranch className="h-4 w-4 text-zinc-400" aria-hidden />
                  Deploy automatically on every push
                </dt>
                <dd className="font-medium text-zinc-400">Not available yet</dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-zinc-400">
              Sign-off is chosen when you create a deployment and can&apos;t be changed here yet.
            </p>
          </div>

          {/* General Configuration */}
          <div className="rounded-lg border border-zinc-800 bg-surface p-5">
            <h3 className="border-b border-zinc-800 pb-3 text-sm font-semibold text-zinc-100">
              General Configuration
            </h3>

            {saveError && (
              <div role="alert" className="mt-3 rounded-md border border-rose-500/30 bg-rose-950/20 px-3 py-2 text-xs text-rose-200">
                {saveError}
              </div>
            )}

            {!hasProjectRow && (
              <p data-testid="name-not-editable" className="mt-3 text-xs text-zinc-400">
                This deployment takes its name from its repository. Renaming isn&apos;t available yet.
              </p>
            )}

            {successMsg && (
              <div className="mt-3 rounded border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
                {successMsg}
              </div>
            )}

            <form onSubmit={handleSaveGeneral} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="settings-name" className="mb-1 block text-xs font-medium text-zinc-300">
                    Workspace Name
                  </label>
                  <input
                    id="settings-name"
                    type="text"
                    required
                    readOnly={!hasProjectRow}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="h-9 w-full rounded-md border border-zinc-800 bg-canvas px-3 text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="settings-repo" className="mb-1 block text-xs font-medium text-zinc-300">
                    GitHub Repository
                  </label>
                  <input
                    id="settings-repo"
                    type="text"
                    readOnly
                    value={repoUrl}
                    className="h-9 w-full rounded-md border border-zinc-800 bg-canvas px-3 font-mono text-xs text-zinc-200 focus:border-zinc-600 focus:outline-none"
                  />
                </div>
              </div>

              {hasProjectRow && (
              <div>
                <label htmlFor="settings-description" className="mb-1 block text-xs font-medium text-zinc-300">
                  Description
                </label>
                <textarea
                  id="settings-description"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-md border border-zinc-800 bg-canvas p-2.5 text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                />
              </div>

              )}

              {hasProjectRow && (
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-zinc-100 px-3.5 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{saving ? "Saving..." : "Save Changes"}</span>
                </button>
              </div>
              )}
            </form>
          </div>

          {/* Danger Zone (Double Confirmation) */}
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/10 p-5">
            <h3 className="text-sm font-semibold text-rose-300">Danger Zone</h3>
            <p className="mt-1 text-xs text-zinc-400">
              This permanently stops your app, removes its web address and deletes its history. Type{" "}
              <code className="break-all font-mono text-zinc-200">{id}</code> below to confirm.
            </p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <input
                aria-label="Type the project ID to confirm deletion"
                type="text"
                value={confirmDeleteText}
                onChange={(e) => setConfirmDeleteText(e.target.value)}
                placeholder={`Type "${id}" to confirm`}
                className="h-9 w-full rounded-lg border border-zinc-800 bg-canvas px-3 font-mono text-xs text-zinc-200 placeholder-zinc-600 focus:border-rose-500/50 focus:outline-none sm:w-72"
              />
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{deleting ? "Deleting..." : "Delete Project"}</span>
              </button>
            </div>
            {deleteError && (
              <p role="alert" className="mt-2.5 font-mono text-xs text-rose-300">
                {deleteError}
              </p>
            )}
          </div>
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
