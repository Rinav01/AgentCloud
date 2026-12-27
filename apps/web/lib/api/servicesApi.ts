import { apiRequest, API_BASE_URL, hasAuthToken } from './client';
import type {
  ScannerAnalysisResult,
  SandboxMetricSample,
  SecurityIsolationControl,
  DemoRepoItem,
} from '@/lib/services/serviceSimStore';
import type { ProcessBubbleInput } from '@/lib/services/svgChartUtils';

export interface RepositoryBranches {
  branches: string[];
  default_branch: string | null;
  /** True when the repository has more branches than were listed. */
  truncated: boolean;
  connected: boolean;
}

/**
 * Full API client mapping all 5 backend services in `apps/backend/`:
 *  1. GitHub App Auth (`/github/*`, `/auth/*`)
 *  2. Repository Scanner (`/github/analyze`)
 *  3. Isolated Sandbox Tester (`/sandboxes/{id}/*`)
 *  4. Remediation Agent (`/remediate/{deployment_id}/*`)
 *  5. Orchestration & Final Deployment (`/deployments/*`)
 */
export const servicesApi = {
  /* ------------------------------------------------------------------------
   * Service 1: GitHub App Auth & Repository Discovery
   * ------------------------------------------------------------------------ */
  getGithubInstallUrl: (reclaim = false) =>
    `${API_BASE_URL}/github/install${reclaim ? '?reclaim=1' : ''}`,
  getGithubLoginUrl: (reclaim = false) =>
    `${API_BASE_URL}/github/login${reclaim ? '?reclaim=1' : ''}`,

  disconnectGithub: () =>
    apiRequest<{
      unlinked: boolean;
      user_id: string;
      previous_github_user_id?: number | null;
      removed_connections: number;
    }>('/api/auth/github', { method: 'DELETE' }),

  exchangeLoginCode: (login_code: string) =>
    apiRequest<{
      session_token: string;
      access_token?: string | null;
      token_type: string;
      expires_at: string;
      github_login: string | null;
      installation_id: number;
    }>('/auth/session', {
      method: 'POST',
      body: JSON.stringify({ login_code }),
    }),

  getGithubWhoami: () =>
    apiRequest<{
      github_login: string | null;
      installation_id: number;
      expires_at: string;
      verified_user: boolean;
    }>('/auth/me'),

  getGithubTokenStatus: () =>
    apiRequest<{ expires_at: string; token_generated: boolean }>('/github/token'),

  /** Branches of one repository from the GitHub App installation, default branch first. */
  listRepositoryBranches: (repositoryId: number, signal?: AbortSignal) =>
    apiRequest<RepositoryBranches>(`/github/repositories/${repositoryId}/branches`, { signal }),

  listGithubRepositories: async (): Promise<DemoRepoItem[]> => {
    try {
      const res = await apiRequest<{ repositories: DemoRepoItem[] }>(
        '/github/repositories'
      );
      if (Array.isArray(res?.repositories)) return res.repositories;
    } catch {
      // Fallback to /api/repositories
    }
    const fallback = await apiRequest<DemoRepoItem[]>('/api/repositories');
    return Array.isArray(fallback) ? fallback : [];
  },

  /* ------------------------------------------------------------------------
   * Service 2: Repository Scanner (Sandboxed AST & Heuristic Analyzer)
   * ------------------------------------------------------------------------ */
  analyzeRepository: (repository_id: number) =>
    apiRequest<ScannerAnalysisResult>('/github/analyze', {
      method: 'POST',
      body: JSON.stringify({ repository_id }),
    }),

  /* ------------------------------------------------------------------------
   * Service 3: Isolated Sandbox Tester & Observability (`/sandboxes/{id}/*`)
   * ------------------------------------------------------------------------ */
  getSandboxSnapshot: (sandboxOrDeploymentId: string) =>
    apiRequest<Record<string, unknown>>(
      `/sandboxes/${encodeURIComponent(sandboxOrDeploymentId)}`
    ),

  getSandboxMetrics: (
    sandboxOrDeploymentId: string,
    history = true,
    limit = 100,
    signal?: AbortSignal
  ) =>
    apiRequest<SandboxMetricSample[] | Record<string, unknown>>(
      `/sandboxes/${encodeURIComponent(
        sandboxOrDeploymentId
      )}/metrics?history=${history}&limit=${limit}`,
      { signal }
    ),

  getSandboxProcesses: (sandboxOrDeploymentId: string, signal?: AbortSignal) =>
    apiRequest<{ processes?: ProcessBubbleInput[] } | ProcessBubbleInput[]>(
      `/sandboxes/${encodeURIComponent(sandboxOrDeploymentId)}/processes`,
      { signal }
    ),

  getSandboxTimeline: (sandboxOrDeploymentId: string) =>
    apiRequest<Record<string, unknown>>(
      `/sandboxes/${encodeURIComponent(sandboxOrDeploymentId)}/timeline`
    ),

  getSandboxSecurity: (sandboxOrDeploymentId: string, signal?: AbortSignal) =>
    apiRequest<{ controls?: SecurityIsolationControl[] } & Record<string, unknown>>(
      `/sandboxes/${encodeURIComponent(sandboxOrDeploymentId)}/security`,
      { signal }
    ),

  getSandboxLogs: (sandboxOrDeploymentId: string, limit = 100, signal?: AbortSignal) =>
    apiRequest<{ logs?: Array<{ message?: string } | string> } | string[]>(
      `/sandboxes/${encodeURIComponent(sandboxOrDeploymentId)}/logs?limit=${limit}`,
      { signal }
    ),

  getSandboxEventsUrl: (sandboxOrDeploymentId: string) =>
    `${API_BASE_URL}/sandboxes/${encodeURIComponent(sandboxOrDeploymentId)}/events`,

  /* ------------------------------------------------------------------------
   * Service 4: Autonomous Remediation Agent (`/remediate/{deployment_id}/*`)
   * ------------------------------------------------------------------------ */
  getRemediationStatus: (deploymentId: string) =>
    apiRequest<Record<string, unknown>>(
      `/remediate/${encodeURIComponent(deploymentId)}/status`
    ),

  getRemediationResult: (deploymentId: string) =>
    apiRequest<Record<string, unknown>>(
      `/remediate/${encodeURIComponent(deploymentId)}/result`
    ),

  getRemediationChanges: (deploymentId: string) =>
    apiRequest<Record<string, unknown>>(
      `/remediate/${encodeURIComponent(deploymentId)}/changes`
    ),

  rerunRemediation: (deploymentId: string) =>
    apiRequest<Record<string, unknown>>(
      `/remediate/${encodeURIComponent(deploymentId)}`,
      { method: 'POST' }
    ),

  /* ------------------------------------------------------------------------
   * Service 5: Orchestration & Final Deployment (`/deployments/*`)
   * ------------------------------------------------------------------------ */
  createDeployment: (repository_id: number) =>
    apiRequest<Record<string, unknown>>('/deployments', {
      method: 'POST',
      body: JSON.stringify({ repository_id }),
    }),

  getBackendReadyz: () =>
    apiRequest<{ status: string; checks: Record<string, string> }>('/readyz'),
};

