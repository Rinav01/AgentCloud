"use client";

import { useEffect, useRef, useCallback, useContext } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { API_BASE_URL } from "../api/client";
import { deploymentsApi } from "../api/deploymentsApi";
import type { DeploymentRecord, DeploymentState } from "../api/types";
import {
  deploymentKeys,
  isTerminalDeploymentState,
  projectKeys,
} from "./useDeploymentQueries";
import {
  createInitialStreamEntry,
  useDeploymentStreamStore,
  type LogLine,
  type StreamConnectionStatus,
} from "../stores/deploymentStreamStore";

export type { LogLine };

export interface UseDeploymentStreamReturn {
  connectionStatus: StreamConnectionStatus;
  state: DeploymentState;
  logs: LogLine[];
  rawLogs: string[];
  error: string | null;
  artifactHash: string | null;
  remediationCount: number;
  sessionClosed: boolean;
  reconnect: () => void;
  clearLogs: () => void;
}

const EMPTY_LOGS: LogLine[] = [];
const EMPTY_RAW_LOGS: string[] = [];

export function useDeploymentStream(
  deploymentId: string | null,
  initialState: DeploymentState = "QUEUED"
): UseDeploymentStreamReturn {
  const queryClient = useContext(QueryClientContext);
  const queryClientRef = useRef(queryClient);
  useEffect(() => {
    queryClientRef.current = queryClient;
  }, [queryClient]);

  // Same value on the server and in the browser: it feeds the status shown on the
  // first render, and a `typeof window` check here made the server say "disconnected"
  // where the browser said "connecting" (hydration error on Pipeline & Logs, audit T1).
  // It is otherwise only read in effects, which never run on the server.
  const shouldAutoConnect =
    Boolean(deploymentId) && !isTerminalDeploymentState(initialState);

  const entry = useDeploymentStreamStore((s) =>
    deploymentId ? s.streams[deploymentId] : undefined
  );

  const initDeployment = useDeploymentStreamStore((s) => s.initDeployment);
  const setConnectionStatus = useDeploymentStreamStore(
    (s) => s.setConnectionStatus
  );
  const patchDeployment = useDeploymentStreamStore((s) => s.patchDeployment);
  const appendLog = useDeploymentStreamStore((s) => s.appendLog);
  const mergeHistoricalLogs = useDeploymentStreamStore(
    (s) => s.mergeHistoricalLogs
  );
  const clearStoreLogs = useDeploymentStreamStore((s) => s.clearLogs);

  const eventSourceRef = useRef<EventSource | null>(null);
  const retryAttemptRef = useRef<number>(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closedByTerminalRef = useRef<boolean>(
    isTerminalDeploymentState(initialState)
  );
  const unmountedRef = useRef<boolean>(false);
  const pausedForHiddenRef = useRef<boolean>(false);
  const connectRef = useRef<
    (updateConnectingState?: boolean, force?: boolean) => void
  >(() => {});
  const prevDeploymentIdRef = useRef<string | null>(deploymentId);
  const prevInitialStateRef = useRef<DeploymentState>(initialState);

  const syncQueryCache = useCallback(
    (
      targetId: string,
      updates: {
        state?: DeploymentState;
        artifactHash?: string;
        error?: string;
        terminal?: boolean;
      }
    ) => {
      const qc = queryClientRef.current;
      if (!qc) return;

      qc.setQueryData<DeploymentRecord>(
        deploymentKeys.detail(targetId),
        (prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            ...(updates.state ? { state: updates.state } : {}),
            ...(updates.artifactHash
              ? { approved_artifact_hash: updates.artifactHash }
              : {}),
            ...(updates.error !== undefined ? { error: updates.error } : {}),
          };
        }
      );

      if (updates.terminal) {
        void qc.invalidateQueries({ queryKey: projectKeys.list() });
        void qc.invalidateQueries({
          queryKey: deploymentKeys.detail(targetId),
        });
      }
    },
    []
  );

  const clearLogs = useCallback(() => {
    if (!deploymentId) return;
    clearStoreLogs(deploymentId);
  }, [deploymentId, clearStoreLogs]);

  const closeActiveStream = useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
  }, []);

  const addLog = useCallback(
    (
      message: string,
      level: "INFO" | "WARN" | "ERROR" = "INFO",
      serverTimestamp?: string
    ) => {
      if (!deploymentId) return;
      appendLog(deploymentId, message, level, serverTimestamp);
    },
    [deploymentId, appendLog]
  );

  const finalizeTerminalStream = useCallback(
    (es: EventSource) => {
      closedByTerminalRef.current = true;
      pausedForHiddenRef.current = false;
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      es.close();
      if (eventSourceRef.current === es) {
        eventSourceRef.current = null;
      }
      if (deploymentId) {
        setConnectionStatus(deploymentId, "disconnected");
      }
    },
    [deploymentId, setConnectionStatus]
  );

  const handleSseMessage = useCallback(
    (es: EventSource, rawData: string) => {
      if (!deploymentId) return;
      try {
        const payload = JSON.parse(rawData);

        if (payload.event === "SNAPSHOT" && payload.data) {
          const nextState = payload.data.state as DeploymentState | undefined;
          const isTerminal = isTerminalDeploymentState(nextState);
          patchDeployment(deploymentId, {
            ...(nextState ? { state: nextState } : {}),
            ...(payload.data.error ? { error: payload.data.error } : {}),
            ...(payload.data.artifact_hash
              ? { artifactHash: payload.data.artifact_hash }
              : {}),
            ...(payload.data.remediation_history_count
              ? { remediationCount: payload.data.remediation_history_count }
              : {}),
          });
          syncQueryCache(deploymentId, {
            state: nextState,
            artifactHash: payload.data.artifact_hash,
            error: payload.data.error,
            terminal: isTerminal,
          });
          if (isTerminal) {
            finalizeTerminalStream(es);
          }
        } else if (payload.event === "STATE_CHANGED" && payload.data) {
          const nextState = payload.data.state as DeploymentState;
          const isTerminal = isTerminalDeploymentState(nextState);
          patchDeployment(deploymentId, { state: nextState });
          addLog(`Pipeline state transitioned -> ${nextState}`, "INFO");
          syncQueryCache(deploymentId, {
            state: nextState,
            terminal: isTerminal,
          });
          if (isTerminal) {
            finalizeTerminalStream(es);
          }
        } else if (payload.event === "STAGE_UPDATE" && payload.data) {
          const nextState = payload.data.state as DeploymentState | undefined;
          const currentEntryState = deploymentId
            ? useDeploymentStreamStore.getState().streams[deploymentId]?.state
            : undefined;
          const allowStatePatch =
            Boolean(nextState) &&
            (!isTerminalDeploymentState(currentEntryState) ||
              !isTerminalDeploymentState(nextState));
          patchDeployment(deploymentId, {
            ...(allowStatePatch && nextState ? { state: nextState } : {}),
            ...(typeof payload.data.attempt === "number"
              ? { remediationCount: payload.data.attempt }
              : {}),
          });
          if (payload.data.message) {
            addLog(String(payload.data.message), "INFO");
          }
          if (allowStatePatch && nextState) {
            syncQueryCache(deploymentId, {
              state: nextState,
              terminal: isTerminalDeploymentState(nextState),
            });
          }
        } else if (payload.event === "SESSION_CLOSED") {
          patchDeployment(deploymentId, { sessionClosed: true });
          addLog("Previous session closed — stream terminated.", "WARN");
          finalizeTerminalStream(es);
        } else if (payload.event === "LOG" && payload.data) {
          const msg = payload.data.message || JSON.stringify(payload.data);
          const lvl =
            (payload.data.level as "INFO" | "WARN" | "ERROR") || "INFO";
          addLog(msg, lvl, payload.data.timestamp);
        } else if (payload.event === "COMPLETED" && payload.data) {
          const nextState = payload.data.state as DeploymentState | undefined;
          patchDeployment(deploymentId, {
            ...(nextState ? { state: nextState } : {}),
            ...(payload.data.artifact_hash
              ? { artifactHash: payload.data.artifact_hash }
              : {}),
          });
          addLog("Deployment pipeline execution finished.", "INFO");
          syncQueryCache(deploymentId, {
            state: nextState,
            artifactHash: payload.data.artifact_hash,
            terminal: true,
          });
          finalizeTerminalStream(es);
        } else if (payload.event === "ERROR" && payload.data) {
          const errMsg = payload.data.error || "Execution error encountered";
          patchDeployment(deploymentId, { state: "ERROR", error: errMsg });
          addLog(`Error: ${errMsg}`, "ERROR");
          syncQueryCache(deploymentId, {
            state: "ERROR",
            error: errMsg,
            terminal: true,
          });
          finalizeTerminalStream(es);
        }
      } catch {
        if (rawData) {
          addLog(rawData, "INFO");
        }
      }
    },
    [
      deploymentId,
      addLog,
      finalizeTerminalStream,
      patchDeployment,
      syncQueryCache,
    ]
  );

  const connect = useCallback(
    (updateConnectingState: boolean = true, force: boolean = false) => {
      if (
        !deploymentId ||
        typeof window === "undefined" ||
        unmountedRef.current
      ) {
        return;
      }
      if (!force && closedByTerminalRef.current) {
        return;
      }

      closeActiveStream();

      if (force) {
        closedByTerminalRef.current = false;
        retryAttemptRef.current = 0;
      }
      pausedForHiddenRef.current = false;

      if (updateConnectingState) {
        setConnectionStatus(deploymentId, "connecting");
      }

      const streamUrl = `${API_BASE_URL.replace(
        /\/$/,
        ""
      )}/deployments/${deploymentId}/stream`;

      try {
        const es = new EventSource(streamUrl, { withCredentials: true });
        eventSourceRef.current = es;

        es.onopen = () => {
          if (unmountedRef.current || eventSourceRef.current !== es) {
            es.close();
            return;
          }
          retryAttemptRef.current = 0;
          // Connection state lives in connectionStatus, not in the build log.
          setConnectionStatus(deploymentId, "connected");
        };

        es.onmessage = (event) => {
          if (unmountedRef.current || eventSourceRef.current !== es) return;
          handleSseMessage(es, event.data);
        };

        es.onerror = () => {
          es.close();
          if (eventSourceRef.current === es) {
            eventSourceRef.current = null;
          }
          if (unmountedRef.current) return;
          setConnectionStatus(deploymentId, "disconnected");
          if (closedByTerminalRef.current) {
            return;
          }
          if (typeof document !== "undefined" && document.hidden) {
            pausedForHiddenRef.current = true;
            return;
          }

          const attempt = retryAttemptRef.current;
          const delayMs = Math.min(1000 * Math.pow(2, attempt), 30000);
          retryAttemptRef.current = attempt + 1;
          retryTimerRef.current = setTimeout(() => {
            if (!unmountedRef.current && !closedByTerminalRef.current) {
              connectRef.current(true, false);
            }
          }, delayMs);
        };
      } catch {
        queueMicrotask(() => {
          if (!unmountedRef.current) {
            setConnectionStatus(deploymentId, "error");
          }
        });
      }
    },
    [
      deploymentId,
      closeActiveStream,
      handleSseMessage,
      setConnectionStatus,
    ]
  );

  // Ensure store entry exists for active deploymentId and sync terminal -> active restarts
  useEffect(() => {
    if (!deploymentId) return;
    initDeployment(deploymentId, initialState, shouldAutoConnect);
    const prevInit = prevInitialStateRef.current;
    prevInitialStateRef.current = initialState;
    if (
      prevInit !== initialState &&
      isTerminalDeploymentState(prevInit) &&
      !isTerminalDeploymentState(initialState)
    ) {
      closedByTerminalRef.current = false;
      patchDeployment(deploymentId, {
        state: initialState,
        error: null,
        sessionClosed: false,
      });
    } else if (
      prevInit !== initialState &&
      !isTerminalDeploymentState(prevInit) &&
      isTerminalDeploymentState(initialState)
    ) {
      // The saved record finished before the stream said so, and the stream is about to close.
      // Drop its last step, or it keeps overriding the final state on screen.
      patchDeployment(deploymentId, { state: initialState });
      setConnectionStatus(deploymentId, "disconnected");
      // The closing stream may not have delivered the last log lines either.
      deploymentsApi
        .getLogs(deploymentId, 500)
        .then((text) => {
          if (typeof text !== "string") return;
          mergeHistoricalLogs(deploymentId, text.split("\n").map((ln) => ln.trimEnd()).filter(Boolean));
        })
        .catch(() => {});
    }
  }, [deploymentId, initialState, shouldAutoConnect, initDeployment, patchDeployment, setConnectionStatus, mergeHistoricalLogs]);

  // Reset connection refs when deploymentId changes
  useEffect(() => {
    if (prevDeploymentIdRef.current === deploymentId) return;
    prevDeploymentIdRef.current = deploymentId;
    retryAttemptRef.current = 0;
    pausedForHiddenRef.current = false;
    closedByTerminalRef.current = isTerminalDeploymentState(initialState);
  }, [deploymentId, initialState]);

  // Fetch initial historical logs once per deploymentId
  useEffect(() => {
    if (!deploymentId || typeof window === "undefined") return;
    const controller = new AbortController();
    let cancelled = false;

    deploymentsApi
      .getLogs(deploymentId, 500, controller.signal)
      .then((text) => {
        if (cancelled || typeof text !== "string" || !text.trim()) return;
        const lines = text
          .split("\n")
          .map((ln) => ln.trimEnd())
          .filter(Boolean);
        if (lines.length === 0) return;
        mergeHistoricalLogs(deploymentId, lines);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [deploymentId, mergeHistoricalLogs]);

  // Manage single EventSource lifecycle + visibility/online resume
  useEffect(() => {
    unmountedRef.current = false;
    connectRef.current = (updateConnectingState = true, force = false) =>
      connect(updateConnectingState, force);

    if (!deploymentId || typeof window === "undefined") {
      return () => {
        unmountedRef.current = true;
        closeActiveStream();
      };
    }

    if (!isTerminalDeploymentState(initialState)) {
      closedByTerminalRef.current = false;
      queueMicrotask(() => {
        if (!unmountedRef.current && !closedByTerminalRef.current) {
          connect(false, false);
        }
      });
    } else {
      closedByTerminalRef.current = true;
    }

    const handleVisibilityOrOnline = () => {
      if (unmountedRef.current || closedByTerminalRef.current) return;
      if (typeof document !== "undefined" && document.hidden) return;
      if (
        !eventSourceRef.current &&
        (pausedForHiddenRef.current || navigator.onLine !== false)
      ) {
        connectRef.current(true, false);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityOrOnline);
    window.addEventListener("online", handleVisibilityOrOnline);

    return () => {
      unmountedRef.current = true;
      document.removeEventListener("visibilitychange", handleVisibilityOrOnline);
      window.removeEventListener("online", handleVisibilityOrOnline);
      closeActiveStream();
    };
  }, [deploymentId, initialState, connect, closeActiveStream]);

  const reconnect = useCallback(() => {
    connect(true, true);
  }, [connect]);

  const fallback = createInitialStreamEntry(initialState, shouldAutoConnect);

  return {
    connectionStatus: entry?.connectionStatus ?? fallback.connectionStatus,
    state: entry?.state ?? fallback.state,
    logs: entry?.logs ?? EMPTY_LOGS,
    rawLogs: entry?.rawLogs ?? EMPTY_RAW_LOGS,
    error: entry?.error ?? null,
    artifactHash: entry?.artifactHash ?? null,
    remediationCount: entry?.remediationCount ?? 0,
    sessionClosed: entry?.sessionClosed ?? false,
    reconnect,
    clearLogs,
  };
}
