import { apiRequest } from "./client";
import {
  ServerObservabilityResponse,
  ComponentProcessesResponse,
} from "./types";

export interface ServerMetricsOptions {
  history?: boolean;
  limit?: number;
}

export const COMPONENT_COLORS: Record<string, string> = {
  "app-archnet-frontend": "#60a5fa", // Blue 400
  "app-archnet-backend": "#818cf8", // Indigo 400
  "agentcloud-traefik-1": "#34d399", // Emerald 400
  "agentcloud-postgres-1": "#6366f1", // Indigo 500
  "agentcloud-redis-1": "#93c5fd", // Blue 300
  "agentcloud-docker-tester-1": "#3b82f6", // Blue 500
  "agentcloud-backend-1": "#10b981", // Emerald 500
  "agentcloud-frontend-1": "#a5b4fc", // Indigo 300
  "agentcloud-cloudflared": "#6ee7b7", // Emerald 300
  HOST_SYSTEM: "#94a3b8", // Slate Gray
};

export function getComponentColor(name: string): string {
  if (COMPONENT_COLORS[name]) return COMPONENT_COLORS[name];
  for (const [key, color] of Object.entries(COMPONENT_COLORS)) {
    if (name.includes(key) || key.includes(name)) return color;
  }
  const fallbackColors = [
    "#60a5fa",
    "#818cf8",
    "#34d399",
    "#6366f1",
    "#93c5fd",
    "#3b82f6",
    "#10b981",
    "#6ee7b7",
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash << 5) - hash + name.charCodeAt(i);
    hash |= 0;
  }
  return fallbackColors[Math.abs(hash) % fallbackColors.length];
}

export const observabilityApi = {
  /**
   * Fetch live and historical host server and multi-component deployment telemetry.
   */
  getServerMetrics: async (
    options: ServerMetricsOptions = {},
    signal?: AbortSignal
  ): Promise<ServerObservabilityResponse> => {
    const history = options.history ?? true;
    const limit = options.limit ?? 60;
    const query = new URLSearchParams({
      history: String(history),
      limit: String(limit),
    });
    return apiRequest<ServerObservabilityResponse>(
      `/observability/server?${query.toString()}`,
      { signal }
    );
  },

  /**
   * Fetch live processes for a given component / deployment container.
   */
  getComponentProcesses: async (
    name: string,
    signal?: AbortSignal
  ): Promise<ComponentProcessesResponse> => {
    return apiRequest<ComponentProcessesResponse>(
      `/observability/components/${encodeURIComponent(name)}/processes`,
      { signal }
    );
  },
};

