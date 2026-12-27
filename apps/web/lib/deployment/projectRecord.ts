import type { DeploymentRecord, Project } from "@/lib/api/types";

/**
 * Shared shapes for the project pages, which used to copy these mappings.
 * A project page can show a deployment (the usual case) or, for older data, a
 * plain project row with no deployment behind it.
 */

/** The project card for a deployment (name from the repo, status from the state). */
export function projectFromDeployment(d: DeploymentRecord): Project {
  const name =
    d.repository?.name ||
    d.repository?.full_name?.split("/")[1] ||
    d.slug ||
    `Project ${d.id.slice(0, 8)}`;
  return {
    id: d.id,
    name,
    description: `Cloud-native deployment for ${d.repository?.full_name || d.slug || d.id}`,
    status: (d.state === "RUNNING" || d.state === "LIVE"
      ? "Deployed"
      : d.state === "STOPPED"
        ? "Stopped"
        : d.state === "FAILED" || d.state === "BLOCKED"
          ? "Failed"
          : "Processing") as Project["status"],
    updated: "Just now",
    repo: d.repository?.full_name ? `github.com/${d.repository.full_name}` : "",
    url: d.url,
  };
}

/** A minimal deployment record for a project row that has no deployment. */
export function deploymentFromProject(p: Project, id: string): DeploymentRecord {
  return {
    id,
    repository: { full_name: p.repo || p.name },
    state: p.status === "Deployed" ? "RUNNING" : p.status === "Stopped" ? "STOPPED" : "QUEUED",
    version: 1,
    slug: p.name.toLowerCase().replace(/[^a-z0-9]/g, "-"),
    url: "",
  };
}

/** The app's port as reported: test result, then deployment handle, then the scan. Null if none. */
export function detectedPort(d: DeploymentRecord | null | undefined): number | null {
  const components = d?.scan_report?.raw_analysis?.components as Array<{ port?: number }> | undefined;
  return d?.last_test_result?.port || d?.deployment_handle?.port || components?.[0]?.port || null;
}

/** The sandbox or container the app runs in, as reported. Null if none. */
export function sandboxIdFor(d: DeploymentRecord | null | undefined): string | null {
  if (d?.sandbox_id) return d.sandbox_id;
  return d?.deployment_handle?.container_id ? `ctr-${d.deployment_handle.container_id}` : null;
}
