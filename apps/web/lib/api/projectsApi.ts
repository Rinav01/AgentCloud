import { apiRequest, hasAuthToken } from "./client";
import { Project, DeploymentState, RepositoryOption } from "./types";

export interface CreateProjectPayload {
  name: string;
  description?: string;
  slug?: string;
  repo_url?: string;
}

export const projectsApi = {
  // List projects (single source of truth: GET /api/projects)
  // `everyone` is for administrators only; without it they get their own list like anyone else.
  list: async (signal?: AbortSignal, everyone = false): Promise<Project[]> => {
    const res = await apiRequest<Array<{
      id: string;
      name: string;
      slug?: string;
      description?: string;
      status?: string;
      deployment_id?: string | null;
      deployment_state?: string | null;
      url?: string | null;
      repo_full_name?: string | null;
      owner_name?: string | null;
      owned_by_me?: boolean | null;
      created_at?: string;
      updated_at?: string;
      repositories?: Array<{ name: string; url: string }>;
    }>>(everyone ? "/api/projects?everyone=true" : "/api/projects", { signal });

    if (!Array.isArray(res)) {
      return [];
    }

    return res.map((p) => {
      const depState = p.deployment_state || undefined;
      const mappedStatus: Project["status"] =
        depState === "RUNNING" || depState === "LIVE" || (!depState && p.status === "ACTIVE")
          ? "Deployed"
          : depState === "STOPPED" || p.status === "STOPPED"
            ? "Stopped"
            : depState === "FAILED" || depState === "ERROR" || p.status === "FAILED"
              ? "Failed"
              : "Processing";
      return {
        id: p.id,
        name: p.name,
        description: p.description || (p.repo_full_name ? `Automated deployment for ${p.repo_full_name}` : "Cloud deployment project"),
        status: mappedStatus,
        updated: p.updated_at ? new Date(p.updated_at).toLocaleDateString() : "Recently",
        repo: p.repo_full_name ? `github.com/${p.repo_full_name}` : (p.repositories?.[0]?.url || ""),
        deployment_id: p.deployment_id || undefined,
        url: p.url || undefined,
        state: depState as DeploymentState | undefined,
        ...(typeof p.owned_by_me === "boolean"
          ? { owner: { name: p.owner_name || "unknown", isMe: p.owned_by_me } }
          : {}),
      };
    });
  },

  // Get project by ID (throws real errors rather than masking missing records)
  getById: async (id: string, signal?: AbortSignal): Promise<Project> => {
    const p = await apiRequest<{
      id: string;
      name: string;
      description?: string;
      status?: string;
      created_at?: string;
      repositories?: Array<{ name: string; url: string }>;
    }>(`/api/projects/${id}`, { signal });

    return {
      id: p.id,
      name: p.name,
      description: p.description || "",
      status: (p.status === "ACTIVE"
        ? "Deployed"
        : p.status === "STOPPED"
          ? "Stopped"
          : p.status === "FAILED"
            ? "Failed"
            : "Processing") as Project["status"],
      updated: p.created_at ? new Date(p.created_at).toLocaleDateString() : "Recently",
      repo: p.repositories?.[0]?.url || "",
    };
  },

  // Create project
  create: async (payload: CreateProjectPayload): Promise<Project> => {
    const res = await apiRequest<{
      id: string;
      name: string;
      description?: string;
      slug?: string;
    }>("/api/projects", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    return {
      id: res.id,
      name: res.name,
      description: res.description || "",
      status: "Processing",
      updated: "Just now",
      repo: payload.repo_url || "",
    };
  },

  // Delete a project (which tears down its containers, deployments, and records),
  // falling back to /deployments/{deploymentId} when called with a deployment ID.
  delete: async (id: string, deploymentId?: string): Promise<void> => {
    const endpoints = [`/api/projects/${id}`];
    if (deploymentId && deploymentId !== id) {
      endpoints.push(`/deployments/${deploymentId}`);
    } else {
      endpoints.push(`/deployments/${id}`);
    }

    let lastError: unknown;
    for (const endpoint of endpoints) {
      try {
        await apiRequest<void>(endpoint, { method: "DELETE" });
        return;
      } catch (err) {
        lastError = err;
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("Failed to delete deployment or project");
  },

  // List connected GitHub repositories
  // Errors propagate: callers must be able to tell "couldn't load" from "none".
  listRepositories: async (): Promise<RepositoryOption[]> => {
    const list = await apiRequest<RepositoryOption[]>("/api/repositories");
    return Array.isArray(list) ? list : [];
  },
};

