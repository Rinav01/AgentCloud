import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AgentCloudApi } from "../api/client";
import { createHttpApi } from "../api/http";
import { createDemoApi } from "../api/demo/demoApi";
import { DEMO_SANDBOX, DEMO_SESSION } from "../api/demo/fixtures";
import type {
  Analysis,
  ChangeManifest,
  Deployment,
  RemediationJobStatus,
  RemediationResult,
  Repository,
} from "../api/types";
import { enrichManifest } from "../lib/diff";

export type Mode = "live" | "demo";
type Status = "idle" | "running" | "done" | "error";

const env = ((import.meta as any).env ?? {}) as Record<string, string | undefined>;
const API_BASE = env.VITE_API_BASE ?? "/api";
const INSTALL_URL = env.VITE_GITHUB_APP_INSTALL_URL ?? "https://github.com/apps/agentcloud-dev-a34656/installations/new";

interface Store {
  mode: Mode;
  setMode(m: Mode): void;
  api: AgentCloudApi;

  sessionId: string | null;
  disconnect(): void;

  repos: Repository[];
  reposStatus: Status;
  reposError: string | null;
  loadRepos(): Promise<void>;

  repo: Repository | null;
  selectRepo(r: Repository | null): void;

  analysis: Analysis | null;
  analysisStatus: Status;
  analysisError: string | null;
  analysisStartedAt: number | null;
  runAnalysis(r?: Repository): Promise<void>;

  deployment: Deployment | null;
  deployError: string | null;
  startDeployment(r?: Repository): Promise<void>;

  sandboxId: string;
  setSandboxId(id: string): void;

  remediation: RemediationJobStatus | null;
  remediationResult: RemediationResult | null;
  changes: ChangeManifest | null;
  remediationError: string | null;
  startRemediation(): Promise<void>;

  resetJourney(): void;
}

const Ctx = createContext<Store | null>(null);

function initialMode(): Mode {
  const params = new URLSearchParams(window.location.search);
  if (params.get("demo") === "1") return "demo";
  if (params.get("demo") === "0") return "live";
  try {
    const saved = localStorage.getItem("agentcloud.mode");
    if (saved === "live" || saved === "demo") return saved;
  } catch {
    /* storage unavailable */
  }
  return env.VITE_DEFAULT_MODE === "demo" ? "demo" : "live";
}

/** The backend redirects to FRONTEND_URL?github_connected=true&session_id=… after the GitHub App install. */
function takeSessionFromUrl(): string | null {
  const search = new URLSearchParams(window.location.search);
  const hashQuery = new URLSearchParams(window.location.hash.split("?")[1] ?? "");
  const pick = (p: URLSearchParams) => (p.get("github_connected") === "true" ? p.get("session_id") : null);
  const sid = pick(search) ?? pick(hashQuery);
  if (sid) {
    try {
      sessionStorage.setItem("agentcloud.session", sid);
    } catch {
      /* ignore */
    }
    window.history.replaceState(null, "", window.location.pathname + "#/repositories");
    return sid;
  }
  try {
    return sessionStorage.getItem("agentcloud.session");
  } catch {
    return null;
  }
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<Mode>(initialMode);
  const api = useMemo(() => (mode === "demo" ? createDemoApi() : createHttpApi(API_BASE, INSTALL_URL)), [mode]);
  const [liveSession, setLiveSession] = useState<string | null>(takeSessionFromUrl);
  const [demoConnected, setDemoConnected] = useState(false);

  const [repos, setRepos] = useState<Repository[]>([]);
  const [reposStatus, setReposStatus] = useState<Status>("idle");
  const [reposError, setReposError] = useState<string | null>(null);
  const [repo, setRepo] = useState<Repository | null>(null);

  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analysisStatus, setAnalysisStatus] = useState<Status>("idle");
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisStartedAt, setAnalysisStartedAt] = useState<number | null>(null);

  const [deployment, setDeployment] = useState<Deployment | null>(null);
  const [deployError, setDeployError] = useState<string | null>(null);

  const [sandboxId, setSandboxId] = useState<string>(mode === "demo" ? DEMO_SANDBOX : "");
  const [remediation, setRemediation] = useState<RemediationJobStatus | null>(null);
  const [remediationResult, setRemediationResult] = useState<RemediationResult | null>(null);
  const [changes, setChanges] = useState<ChangeManifest | null>(null);
  const [remediationError, setRemediationError] = useState<string | null>(null);

  const sessionId = mode === "demo" ? (demoConnected ? DEMO_SESSION : null) : liveSession;

  // Demo "Connect GitHub" lands on #/repositories?github_connected=true, same as the real redirect.
  useEffect(() => {
    if (mode !== "demo") return;
    const check = () => {
      const q = new URLSearchParams(window.location.hash.split("?")[1] ?? "");
      if (q.get("github_connected") === "true") {
        setDemoConnected(true);
        window.history.replaceState(null, "", window.location.pathname + window.location.search + "#/repositories");
      }
    };
    check();
    window.addEventListener("hashchange", check);
    return () => window.removeEventListener("hashchange", check);
  }, [mode]);

  const resetJourney = useCallback(() => {
    setRepos([]);
    setReposStatus("idle");
    setReposError(null);
    setRepo(null);
    setAnalysis(null);
    setAnalysisStatus("idle");
    setAnalysisError(null);
    setDeployment(null);
    setDeployError(null);
    setRemediation(null);
    setRemediationResult(null);
    setChanges(null);
    setRemediationError(null);
  }, []);

  const setMode = useCallback(
    (m: Mode) => {
      try {
        localStorage.setItem("agentcloud.mode", m);
      } catch {
        /* ignore */
      }
      resetJourney();
      setDemoConnected(false);
      setSandboxId(m === "demo" ? DEMO_SANDBOX : "");
      setModeState(m);
    },
    [resetJourney],
  );

  const disconnect = useCallback(() => {
    try {
      sessionStorage.removeItem("agentcloud.session");
    } catch {
      /* ignore */
    }
    setLiveSession(null);
    setDemoConnected(false);
    resetJourney();
  }, [resetJourney]);

  const loadRepos = useCallback(async () => {
    if (!sessionId) return;
    setReposStatus("running");
    setReposError(null);
    try {
      setRepos(await api.listRepositories(sessionId));
      setReposStatus("done");
    } catch (e) {
      setReposError(message(e));
      setReposStatus("error");
    }
  }, [api, sessionId]);

  const runAnalysis = useCallback(
    async (r?: Repository) => {
      const target = r ?? repo;
      if (!sessionId || !target) return;
      setRepo(target);
      setAnalysis(null);
      setAnalysisStatus("running");
      setAnalysisError(null);
      setAnalysisStartedAt(performance.now());
      try {
        setAnalysis(await api.analyze(sessionId, target.id));
        setAnalysisStatus("done");
      } catch (e) {
        setAnalysisError(message(e));
        setAnalysisStatus("error");
      }
    },
    [api, sessionId, repo],
  );

  const startDeployment = useCallback(
    async (r?: Repository) => {
      const target = r ?? repo;
      if (!sessionId || !target) return;
      setDeployError(null);
      try {
        setDeployment(await api.createDeployment(sessionId, target.id));
      } catch (e) {
        setDeployError(message(e));
      }
    },
    [api, sessionId, repo],
  );

  // Poll the deployment until it reaches a terminal state.
  const depId = deployment?.id;
  const depState = deployment?.state;
  useEffect(() => {
    if (!depId || depState === "RUNNING" || depState === "ERROR") return;
    const h = setInterval(async () => {
      try {
        const d = await api.getDeployment(depId);
        setDeployment(d);
        if (d.sandbox_id) setSandboxId((cur) => cur || d.sandbox_id!);
      } catch (e) {
        setDeployError(message(e));
      }
    }, 1000);
    return () => clearInterval(h);
  }, [api, depId, depState]);

  const startRemediation = useCallback(async () => {
    if (!analysis || !sandboxId) return;
    setRemediationError(null);
    setRemediationResult(null);
    setChanges(null);
    const issues = analysis.readiness.issues.filter((i) => i.resolution.agent_allowed);
    try {
      setRemediation(await api.startRemediation(sandboxId, issues, analysis));
    } catch (e) {
      setRemediationError(message(e));
    }
  }, [api, analysis, sandboxId]);

  // Poll remediation status; fetch the result and diff once it finishes.
  const remStatus = remediation?.status;
  const remId = remediation?.sandbox_id;
  const fetched = useRef<string | null>(null);
  useEffect(() => {
    if (!remId) return;
    if (remStatus === "completed" || remStatus === "failed" || remStatus === "blocked_by_user") {
      if (fetched.current === remId + remStatus) return;
      fetched.current = remId + remStatus;
      (async () => {
        try {
          setRemediationResult(await api.remediationResult(remId));
          setChanges(enrichManifest(await api.remediationChanges(remId)));
        } catch (e) {
          setRemediationError(message(e));
        }
      })();
      return;
    }
    fetched.current = null;
    const h = setInterval(async () => {
      try {
        setRemediation(await api.remediationStatus(remId));
      } catch (e) {
        setRemediationError(message(e));
      }
    }, 900);
    return () => clearInterval(h);
  }, [api, remId, remStatus]);

  const value: Store = {
    mode,
    setMode,
    api,
    sessionId,
    disconnect,
    repos,
    reposStatus,
    reposError,
    loadRepos,
    repo,
    selectRepo: setRepo,
    analysis,
    analysisStatus,
    analysisError,
    analysisStartedAt,
    runAnalysis,
    deployment,
    deployError,
    startDeployment,
    sandboxId,
    setSandboxId,
    remediation,
    remediationResult,
    changes,
    remediationError,
    startRemediation,
    resetJourney,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore outside StoreProvider");
  return s;
}
