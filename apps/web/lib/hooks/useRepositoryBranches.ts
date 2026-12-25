"use client";

import { useQuery } from "@tanstack/react-query";
import { servicesApi, type RepositoryBranches } from "@/lib/api/servicesApi";

export const repositoryBranchKeys = {
  list: (repositoryId: number) => ["github", "branches", repositoryId] as const,
};

/**
 * Branches of a repository picked from the GitHub App installation. Only runs
 * when `enabled` (a real installation and a real repository id); demo repos and
 * pasted URLs keep the typed branch box.
 */
export function useRepositoryBranches(repositoryId: number | null | undefined, enabled: boolean) {
  return useQuery<RepositoryBranches>({
    queryKey: repositoryBranchKeys.list(repositoryId ?? 0),
    enabled: enabled && typeof repositoryId === "number" && repositoryId > 0,
    queryFn: ({ signal }) => servicesApi.listRepositoryBranches(repositoryId as number, signal),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}
