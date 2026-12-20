"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@/lib/api/client";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import {
  preferencesApi,
  type UserPreferences,
} from "@/lib/api/preferencesApi";
import { projectsApi } from "@/lib/api/projectsApi";
import { servicesApi } from "@/lib/api/servicesApi";
import type { DeploymentRecord, DeploymentState, Project } from "@/lib/api/types";

export const TERMINAL_DEPLOYMENT_STATES: ReadonlySet<DeploymentState> = new Set([
  "LIVE",
  "RUNNING",
  "STOPPED",
  "FAILED",
  "ERROR",
]);

export function isTerminalDeploymentState(
  state?: DeploymentState | string | null
): boolean {
  if (!state) return false;
  return TERMINAL_DEPLOYMENT_STATES.has(state as DeploymentState);
}

export const projectKeys = {
  all: ["projects"] as const,
  list: () => ["projects", "list"] as const,
  preferences: () => ["user", "preferences"] as const,
};

export const deploymentKeys = {
  all: ["deployments"] as const,
  list: () => [...deploymentKeys.all, "list"] as const,
  detail: (id: string) => [...deploymentKeys.all, "detail", id] as const,
  logs: (id: string, tail: number) => [...deploymentKeys.all, "logs", id, tail] as const,
  secrets: (id: string) => [...deploymentKeys.all, "secrets", id] as const,
  remediationStatus: (id: string) =>
    [...deploymentKeys.all, "remediation-status", id] as const,
  remediationChanges: (id: string) =>
    [...deploymentKeys.all, "remediation-changes", id] as const,
  remediationResult: (id: string) =>
    [...deploymentKeys.all, "remediation-result", id] as const,
  sandboxMetrics: (id: string) =>
    [...deploymentKeys.all, "sandbox-metrics", id] as const,
  sandboxProcesses: (id: string) =>
    [...deploymentKeys.all, "sandbox-processes", id] as const,
  sandboxSecurity: (id: string) =>
    [...deploymentKeys.all, "sandbox-security", id] as const,
  sandboxLogs: (id: string) =>
    [...deploymentKeys.all, "sandbox-logs", id] as const,
};

function isAuthOrMissingError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.status === 401 || error.status === 403 || error.status === 404)
  );
}

export function useDeploymentQuery(
  id: string,
  opts?: { enabled?: boolean; pollIntervalMs?: number; forcePoll?: boolean }
) {
  const pollMs = opts?.pollIntervalMs ?? 4000;
  return useQuery<DeploymentRecord>({
    queryKey: deploymentKeys.detail(id),
    enabled: Boolean(id) && (opts?.enabled ?? true),
    queryFn: ({ signal }) => deploymentsApi.getDeployment(id, signal),
    refetchIntervalInBackground: false,
    refetchInterval: (query) => {
      if (isAuthOrMissingError(query.state.error)) {
        return false;
      }
      if (!opts?.forcePoll && isTerminalDeploymentState(query.state.data?.state)) {
        return false;
      }
      return pollMs;
    },
  });
}

export function useDeploymentLogsQuery(
  id: string,
  opts?: { tail?: number; enabled?: boolean; pollIntervalMs?: number | false }
) {
  const tail = opts?.tail ?? 500;
  const pollIntervalMs = opts?.pollIntervalMs ?? false;
  return useQuery<string>({
    queryKey: deploymentKeys.logs(id, tail),
    enabled: Boolean(id) && (opts?.enabled ?? true),
    queryFn: ({ signal }) => deploymentsApi.getLogs(id, tail, signal),
    refetchIntervalInBackground: false,
    refetchInterval: (query) => {
      if (isAuthOrMissingError(query.state.error)) return false;
      return pollIntervalMs;
    },
  });
}

export function useSandboxTelemetryQueries(
  sandboxId: string | null | undefined,
  enabled: boolean,
  opts?: { pollIntervalMs?: number | false }
) {
  const targetId = sandboxId || "";
  const active = Boolean(targetId) && enabled;
  const interval = active ? (opts?.pollIntervalMs ?? 3500) : false;

  const metricsQuery = useQuery({
    queryKey: deploymentKeys.sandboxMetrics(targetId),
    enabled: active,
    queryFn: ({ signal }) => servicesApi.getSandboxMetrics(targetId, true, 50, signal),
    refetchInterval: interval,
    refetchIntervalInBackground: false,
  });

  const processesQuery = useQuery({
    queryKey: deploymentKeys.sandboxProcesses(targetId),
    enabled: active,
    queryFn: ({ signal }) => servicesApi.getSandboxProcesses(targetId, signal),
    refetchInterval: interval,
    refetchIntervalInBackground: false,
  });

  const securityQuery = useQuery({
    queryKey: deploymentKeys.sandboxSecurity(targetId),
    enabled: active,
    queryFn: ({ signal }) => servicesApi.getSandboxSecurity(targetId, signal),
    refetchInterval: interval,
    refetchIntervalInBackground: false,
  });

  const logsQuery = useQuery({
    queryKey: deploymentKeys.sandboxLogs(targetId),
    enabled: active,
    queryFn: ({ signal }) => servicesApi.getSandboxLogs(targetId, 80, signal),
    refetchInterval: interval,
    refetchIntervalInBackground: false,
  });

  return {
    metricsQuery,
    processesQuery,
    securityQuery,
    logsQuery,
  };
}

export function useDeploymentRemediationQueries(
  id: string,
  opts?: { enabled?: boolean; pollIntervalMs?: number | false }
) {
  const enabled = Boolean(id) && (opts?.enabled ?? true);
  const pollIntervalMs = opts?.pollIntervalMs ?? false;

  const statusQuery = useQuery({
    queryKey: deploymentKeys.remediationStatus(id),
    enabled,
    queryFn: ({ signal }) => deploymentsApi.getRemediationStatus(id, signal),
    refetchInterval: pollIntervalMs,
    refetchIntervalInBackground: false,
  });

  const changesQuery = useQuery({
    queryKey: deploymentKeys.remediationChanges(id),
    enabled,
    queryFn: ({ signal }) => deploymentsApi.getRemediationChanges(id, signal),
    refetchInterval: pollIntervalMs,
    refetchIntervalInBackground: false,
  });

  const resultQuery = useQuery({
    queryKey: deploymentKeys.remediationResult(id),
    enabled,
    queryFn: ({ signal }) => deploymentsApi.getRemediationResult(id, signal),
    refetchInterval: pollIntervalMs,
    refetchIntervalInBackground: false,
  });

  return {
    statusQuery,
    changesQuery,
    resultQuery,
  };
}

export function useProjectsListQuery() {
  return useQuery<Project[]>({
    queryKey: projectKeys.list(),
    queryFn: ({ signal }) => projectsApi.list(signal),
    refetchIntervalInBackground: false,
  });
}

export function useUserPreferencesQuery() {
  return useQuery<UserPreferences>({
    queryKey: projectKeys.preferences(),
    queryFn: () => preferencesApi.getPreferences(),
    refetchIntervalInBackground: false,
  });
}

export function useUpdatePreferencesMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<UserPreferences>) =>
      preferencesApi.updatePreferences(patch),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: projectKeys.preferences() });
      const previous = queryClient.getQueryData<UserPreferences>(
        projectKeys.preferences()
      );
      if (previous) {
        queryClient.setQueryData<UserPreferences>(projectKeys.preferences(), {
          ...previous,
          ...patch,
        });
      }
      return { previous };
    },
    onError: (_err, _patch, context) => {
      if (context?.previous) {
        queryClient.setQueryData(projectKeys.preferences(), context.previous);
      }
    },
    onSuccess: (data) => {
      queryClient.setQueryData(projectKeys.preferences(), data);
    },
  });
}

export function useProjectLifecycleMutations() {
  const queryClient = useQueryClient();

  const startMutation = useMutation({
    mutationFn: (deploymentId: string) => deploymentsApi.start(deploymentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: projectKeys.list() });
    },
  });

  const redeployMutation = useMutation({
    mutationFn: (deploymentId: string) => deploymentsApi.redeploy(deploymentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: projectKeys.list() });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: ({
      projectId,
      deploymentId,
    }: {
      projectId: string;
      deploymentId?: string;
    }) => projectsApi.delete(projectId, deploymentId),
    onSuccess: (_data, variables) => {
      queryClient.setQueryData<Project[]>(projectKeys.list(), (prev) =>
        prev ? prev.filter((p) => p.id !== variables.projectId) : prev
      );
      void queryClient.invalidateQueries({ queryKey: projectKeys.list() });
    },
  });

  return {
    startMutation,
    redeployMutation,
    deleteMutation,
  };
}
