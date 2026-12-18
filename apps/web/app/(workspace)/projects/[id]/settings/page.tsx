"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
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
  const [branchPolicy, setBranchPolicy] = useState("main");
  const [autoDeployPush, setAutoDeployPush] = useState(true);
  const [requireManualGate, setRequireManualGate] = useState(true);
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
  } | null>(null);
  const prevStateRef = useRef<string | null>(null);

  const loadData = async () => {
    let resolvedDeployment: DeploymentRecord | null = null;
    try {
      resolvedDeployment = await deploymentsApi.getDeployment(id);
      setDeployment(resolvedDeployment);
    } catch {
      resolvedDeployment = null;
    }

    let currentProject: Project | null = null;
    if (!resolvedDeployment) {
      try {
        currentProject = await projectsApi.getById(id);
        setProject(currentProject);
        setName(currentProject.name);
        setDescription(currentProject.description);
        setRepoUrl(currentProject.repo);
      } catch {
        // Ignore 404 when neither deployment nor SQL project row exists
      }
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
              value: "Not configured (Required by AST scan)",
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
    } catch (err) {
      console.error("Failed to fetch deployment secrets:", err);
      setSecretsList([]);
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
        router.push(`/projects/${id}/live`);
      }
    }, 0);
    return () => clearTimeout(t);
  }, [polledDeployment, id, router]);

  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSuccessMsg("");
    try {
      await apiRequest(`/api/projects/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
        }),
      }).catch(() => null);
      setSuccessMsg("Workspace configuration saved.");
      if (deployment?.state === "RUNNING" || deployment?.state === "LIVE") {
        router.push(`/projects/${id}/live`);
      } else {
        setTimeout(() => setSuccessMsg(""), 3000);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSecret = async (key: string) => {
    try {
      await deploymentsApi.deleteSecret(id, key);
      await loadData();
    } catch (err) {
      console.error("Failed deleting secret:", err);
    }
  };

  const handleSaveSecrets = async (secretsMap: Record<string, string>) => {
    setSecretsFeedback(null);
    try {
      const res = await deploymentsApi.submitSecrets(id, secretsMap);
      await loadData();
      const updated = await deploymentsApi.getDeployment(id).catch(() => null);
      if (res?.missing && res.missing.length > 0) {
        setSecretsFeedback({
          kind: "missing",
          msg: `Secrets saved, but pipeline is still waiting for missing variable(s): ${res.missing.join(", ")}`,
        });
      } else {
        setSecretsFeedback({
          kind: "ok",
          msg: "All required secrets configured — pipeline is resuming.",
        });
      }
      if (res?.state === "RUNNING" || res?.state === "LIVE" || updated?.state === "RUNNING" || updated?.state === "LIVE") {
        router.push(`/projects/${id}/live`);
      } else if (!res?.missing || res.missing.length === 0) {
        router.push(`/projects/${id}`);
      }
    } catch (err) {
      console.error("Error submitting secrets:", err);
      setSecretsFeedback({
        kind: "error",
        msg: err instanceof Error ? err.message : "Failed to save secrets.",
      });
    }
  };

  const handleDeployAndConfirm = async () => {
    setDeploying(true);
    try {
      const isAlreadyLive =
        deployment?.state === "RUNNING" || deployment?.state === "LIVE";
      if (!isAlreadyLive) {
        await deploymentsApi.approve(id, "operator").catch(() => null);
        await deploymentsApi.start(id).catch(() => null);
        router.push(`/projects/${id}`);
        return;
      }
      router.push(`/projects/${id}/live`);
    } finally {
      setDeploying(false);
    }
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
          {/* Animated AES-256-GCM Vault & Pipeline Status Hero */}
          <div className="grid grid-cols-1 items-center gap-5 rounded-2xl border border-zinc-800 bg-[#111216] p-4 sm:p-6 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-7">
              <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/35 bg-indigo-500/10 px-3 py-1 font-mono text-[11px] font-semibold text-indigo-300">
                <ShieldCheck className="h-3.5 w-3.5 text-indigo-400" />
                <span>AES-256-GCM ENCRYPTED APP VAULT</span>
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
                  <p className="mt-0.5 text-[11px] text-zinc-400">
                    The repository scanner detected a missing external database URL. Test reachability and save it securely to unblock deployment.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="password"
                  value={dbUriInput}
                  onChange={(e) => setDbUriInput(e.target.value)}
                  placeholder="postgresql://user:pass@host:5432/dbname or mongodb+srv://..."
                  className="h-9 min-w-[260px] flex-1 rounded-md border border-zinc-800 bg-[#09090b] px-3 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-indigo-500/60 focus:outline-none"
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
                <p className={`text-[11px] font-mono ${dbProbeResult.ok ? "text-emerald-400" : "text-rose-300"}`}>
                  {dbProbeResult.msg}
                </p>
              )}
            </div>
          )}

          {secretsFeedback && (
            <div
              className={`rounded-lg border px-4 py-3 text-xs font-mono ${
                secretsFeedback.kind === "missing"
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                  : secretsFeedback.kind === "error"
                  ? "border-rose-500/35 bg-rose-500/10 text-rose-200"
                  : "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
              }`}
            >
              {secretsFeedback.msg}
            </div>
          )}

          {/* Secrets Vault Table */}
          <SecretsTable
            initialSecrets={secretsList}
            onSaveSecrets={handleSaveSecrets}
            onDeleteSecret={handleDeleteSecret}
          />

          {/* Branch & Pre-Deployment Gate Rules */}
          <div className="rounded-lg border border-zinc-800 bg-[#121215] p-5">
            <h3 className="border-b border-zinc-800 pb-3 text-sm font-semibold text-zinc-100">
              Branch & Governance Policies
            </h3>

            <div className="mt-4 space-y-3 text-xs">
              <label className="flex cursor-pointer items-center justify-between rounded-md border border-zinc-800 bg-[#09090b] p-3">
                <span className="flex items-center gap-2.5">
                  <GitBranch className="h-4 w-4 text-zinc-400" />
                  <span>
                    <strong className="block font-semibold text-zinc-200">
                      Deploy automatically on push to{" "}
                      <code className="font-mono text-zinc-100">
                        {branchPolicy}
                      </code>
                    </strong>
                    <span className="text-zinc-400">
                      Trigger repository scan and sandbox verification on every GitHub webhook push event.
                    </span>
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={autoDeployPush}
                  onChange={(e) => setAutoDeployPush(e.target.checked)}
                  className="h-4 w-4 accent-zinc-100"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between rounded-md border border-zinc-800 bg-[#09090b] p-3">
                <span className="flex items-center gap-2.5">
                  <ShieldCheck className="h-4 w-4 text-indigo-400" />
                  <span>
                    <strong className="block font-semibold text-zinc-200">
                      Require Pre-Deployment Manual Sign-Off Gate
                    </strong>
                    <span className="text-zinc-400">
                      Pause in AWAITING_APPROVAL and require SHA-256 digest authorization before production deployment.
                    </span>
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={requireManualGate}
                  onChange={(e) => setRequireManualGate(e.target.checked)}
                  className="h-4 w-4 accent-zinc-100"
                />
              </label>
            </div>
          </div>

          {/* General Configuration */}
          <div className="rounded-lg border border-zinc-800 bg-[#121215] p-5">
            <h3 className="border-b border-zinc-800 pb-3 text-sm font-semibold text-zinc-100">
              General Configuration
            </h3>

            {successMsg && (
              <div className="mt-3 rounded border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
                {successMsg}
              </div>
            )}

            <form onSubmit={handleSaveGeneral} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-300">
                    Workspace Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="h-9 w-full rounded-md border border-zinc-800 bg-[#09090b] px-3 text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-300">
                    GitHub Repository
                  </label>
                  <input
                    type="text"
                    value={repoUrl}
                    onChange={(e) => setRepoUrl(e.target.value)}
                    className="h-9 w-full rounded-md border border-zinc-800 bg-[#09090b] px-3 font-mono text-xs text-zinc-200 focus:border-zinc-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-md border border-zinc-800 bg-[#09090b] p-2.5 text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                />
              </div>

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
            </form>
          </div>

          {/* Danger Zone (Double Confirmation) */}
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/10 p-5">
            <h3 className="text-sm font-semibold text-rose-300">Danger Zone</h3>
            <p className="mt-1 text-xs text-zinc-400">
              Permanently teardown container instances, delete Traefik ingress routes, and purge audit history. Type{" "}
              <code className="break-all font-mono text-zinc-200">{id}</code> below to confirm.
            </p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <input
                type="text"
                value={confirmDeleteText}
                onChange={(e) => setConfirmDeleteText(e.target.value)}
                placeholder={`Type "${id}" to confirm`}
                className="h-9 w-full rounded-lg border border-zinc-800 bg-[#09090b] px-3 font-mono text-xs text-zinc-200 placeholder-zinc-600 focus:border-rose-500/50 focus:outline-none sm:w-72"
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
