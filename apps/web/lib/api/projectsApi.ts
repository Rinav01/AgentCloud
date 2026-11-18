import { apiRequest, hasAuthToken } from "./client";
import { Project, RepositoryOption } from "./types";

export interface CreateProjectPayload {
  name: string;
  description?: string;
  slug?: string;
  repo_url?: string;
}

export const projectsApi = {
  // List projects
  list: async (): Promise<Project[]> => {
    const projectsList: Project[] = [];
    const seenIds = new Set<string>();

    // 1. Query /api/projects
    try {
      const res = await apiRequest<Array<{
        id: string;
        name: string;
        description?: string;
        status?: string;
        created_at?: string;
        updated_at?: string;
        repositories?: Array<{ name: string; url: string }>;
      }>>("/api/projects");

      if (Array.isArray(res)) {
        for (const p of res) {
          seenIds.add(p.id);
          projectsList.push({
            id: p.id,
            name: p.name,
            description: p.description || "Cloud deployment project",
            status: (p.status === "ACTIVE" ? "Deployed" : p.status === "FAILED" ? "Failed" : "Processing") as Project["status"],
            updated: p.updated_at ? new Date(p.updated_at).toLocaleDateString() : "Recently",
            repo: p.repositories?.[0]?.url || "",
          });
        }
      }
    } catch {
      // Continue to check deployments
    }

    // 2. Query /deployments (only when authenticated)
    if (hasAuthToken()) {
      try {
        const depRes = await apiRequest<{
          deployments: Array<{
            id: string;
            slug?: string;
            state?: string;
            repository?: { full_name?: string };
            url?: string;
            updated_at?: string;
          }>;
        }>("/deployments");

        if (depRes?.deployments && Array.isArray(depRes.deployments)) {
          for (const d of depRes.deployments) {
            if (!seenIds.has(d.id)) {
              seenIds.add(d.id);
              projectsList.push({
                id: d.id,
                name: d.repository?.full_name?.split("/")[1] || d.slug || `Project ${d.id.slice(0, 8)}`,
                description: `Automated deployment for ${d.repository?.full_name || d.slug || d.id}`,
                status: (d.state === "RUNNING" || d.state === "LIVE" ? "Deployed" : d.state === "FAILED" ? "Failed" : "Processing") as Project["status"],
                updated: d.updated_at ? new Date(d.updated_at).toLocaleDateString() : "Just now",
                repo: d.repository?.full_name ? `github.com/${d.repository.full_name}` : "",
                deployment_id: d.id,
                url: d.url,
                state: d.state as any,
              });
            }
          }
        }
      } catch {
        // Ignore
      }
    }

    return projectsList;
  },

  // Get project by ID
  getById: async (id: string): Promise<Project> => {
    try {
      const p = await apiRequest<{
        id: string;
        name: string;
        description?: string;
        status?: string;
        created_at?: string;
        repositories?: Array<{ name: string; url: string }>;
      }>(`/api/projects/${id}`);

      return {
        id: p.id,
        name: p.name,
        description: p.description || "",
        status: (p.status === "ACTIVE" ? "Deployed" : "Processing") as Project["status"],
        updated: p.created_at ? new Date(p.created_at).toLocaleDateString() : "Recently",
        repo: p.repositories?.[0]?.url || "",
      };
    } catch {
      // Return project skeleton based on id
      return {
        id,
        name: `Project ${id.slice(0, 8)}`,
        description: "Cloud-native application managed by AgentCloud",
        status: "Processing",
        updated: "Just now",
        repo: "",
      };
    }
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

  // Delete a deployment or project without triggering a parallel 404 on the other resource
  delete: async (id: string, deploymentId?: string): Promise<void> => {
    const endpoints = deploymentId
      ? [`/deployments/${deploymentId}`, `/api/projects/${id}`]
      : [`/api/projects/${id}`, `/deployments/${id}`];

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
  listRepositories: async (): Promise<RepositoryOption[]> => {
    try {
      return await apiRequest<RepositoryOption[]>("/api/repositories");
    } catch {
      return [];
    }
  },
};

