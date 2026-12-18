"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { API_BASE_URL } from "../api/client";
import { deploymentsApi } from "../api/deploymentsApi";
import { DeploymentState } from "../api/types";
import { isTerminalDeploymentState } from "./useDeploymentQueries";

export interface LogLine {
  id: string;
  timestamp: string;
  level: "INFO" | "WARN" | "ERROR";
  message: string;
}

export interface UseDeploymentStreamReturn {
  connectionStatus: "connecting" | "connected" | "disconnected" | "error";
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

const MAX_LOG_BUFFER = 5000;

export function useDeploymentStream(
  deploymentId: string | null,
  initialState: DeploymentState = "QUEUED"
): UseDeploymentStreamReturn {
  const shouldAutoConnect =
    Boolean(deploymentId) &&
    typeof window !== "undefined" &&
    !isTerminalDeploymentState(initialState);

  const [connectionStatus, setConnectionStatus] = useState<
    "connecting" | "connected" | "disconnected" | "error"
  >(shouldAutoConnect ? "connecting" : "disconnected");
  const [state, setState] = useState<DeploymentState>(initialState);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [rawLogs, setRawLogs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [artifactHash, setArtifactHash] = useState<string | null>(null);
  const [remediationCount, setRemediationCount] = useState<number>(0);
  const [sessionClosed, setSessionClosed] = useState<boolean>(false);

  const eventSourceRef = useRef<EventSource | null>(null);
  const retryAttemptRef = useRef<number>(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closedByTerminalRef = useRef<boolean>(isTerminalDeploymentState(initialState));
  const unmountedRef = useRef<boolean>(false);
  const pausedForHiddenRef = useRef<boolean>(false);
  const seenLogKeysRef = useRef<Set<string>>(new Set());
  const seenRawLogsRef = useRef<Set<string>>(new Set());
  const connectRef = useRef<(updateConnectingState?: boolean, force?: boolean) => void>(
    () => {}
  );
  const prevDeploymentIdRef = useRef<string | null>(deploymentId);

  const clearLogs = useCallback(() => {
    seenLogKeysRef.current.clear();
    seenRawLogsRef.current.clear();
    setLogs([]);
    setRawLogs([]);
  }, []);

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
      const displayTime = serverTimestamp || new Date().toLocaleTimeString();
      const rawEntry = serverTimestamp ? `${serverTimestamp} ${message}` : message;
      const logKey = `${displayTime}\0${message}`;

      if (!seenLogKeysRef.current.has(logKey)) {
        seenLogKeysRef.current.add(logKey);
        const logLine: LogLine = {
          id: Math.random().toString(36).slice(2, 9),
          timestamp: displayTime,
          level,
          message,
        };
        setLogs((prev) => {
          if (prev.length >= MAX_LOG_BUFFER) {
            const evicted = prev[0];
            if (evicted) {
              seenLogKeysRef.current.delete(`${evicted.timestamp}\0${evicted.message}`);
            }
            return [...prev.slice(-MAX_LOG_BUFFER + 1), logLine];
          }
          return [...prev, logLine];
        });
      }

      if (!seenRawLogsRef.current.has(rawEntry)) {
        seenRawLogsRef.current.add(rawEntry);
        setRawLogs((prev) => {
          if (prev.length >= MAX_LOG_BUFFER) {
            const evicted = prev[0];
            if (evicted !== undefined) {
              seenRawLogsRef.current.delete(evicted);
            }
            return [...prev.slice(-MAX_LOG_BUFFER + 1), rawEntry];
          }
          return [...prev, rawEntry];
        });
      }
    },
    []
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
      setConnectionStatus("disconnected");
    },
    []
  );

  const handleSseMessage = useCallback(
    (es: EventSource, rawData: string) => {
      try {
        const payload = JSON.parse(rawData);

        if (payload.event === "SNAPSHOT" && payload.data) {
          if (payload.data.state) {
            setState(payload.data.state);
          }
          if (payload.data.error) setError(payload.data.error);
          if (payload.data.artifact_hash) {
            setArtifactHash(payload.data.artifact_hash);
          }
          if (payload.data.remediation_history_count) {
            setRemediationCount(payload.data.remediation_history_count);
          }
          if (isTerminalDeploymentState(payload.data.state)) {
            finalizeTerminalStream(es);
          }
        } else if (payload.event === "STATE_CHANGED" && payload.data) {
          const nextState = payload.data.state as DeploymentState;
          setState(nextState);
          addLog(`Pipeline state transitioned -> ${nextState}`, "INFO");
          if (isTerminalDeploymentState(nextState)) {
            finalizeTerminalStream(es);
          }
        } else if (payload.event === "STAGE_UPDATE" && payload.data) {
          if (payload.data.state) {
            setState(payload.data.state as DeploymentState);
          }
          if (typeof payload.data.attempt === "number") {
            setRemediationCount(payload.data.attempt);
          }
          if (payload.data.message) {
            addLog(String(payload.data.message), "INFO");
          }
        } else if (payload.event === "SESSION_CLOSED") {
          setSessionClosed(true);
          addLog("Previous session closed — stream terminated.", "WARN");
          finalizeTerminalStream(es);
        } else if (payload.event === "LOG" && payload.data) {
          const msg = payload.data.message || JSON.stringify(payload.data);
          const lvl =
            (payload.data.level as "INFO" | "WARN" | "ERROR") || "INFO";
          addLog(msg, lvl, payload.data.timestamp);
        } else if (payload.event === "COMPLETED" && payload.data) {
          if (payload.data.state) setState(payload.data.state);
          if (payload.data.artifact_hash) {
            setArtifactHash(payload.data.artifact_hash);
          }
          addLog("Deployment pipeline execution finished.", "INFO");
          finalizeTerminalStream(es);
        } else if (payload.event === "ERROR" && payload.data) {
          setState("ERROR");
          const errMsg = payload.data.error || "Execution error encountered";
          setError(errMsg);
          addLog(`Error: ${errMsg}`, "ERROR");
          finalizeTerminalStream(es);
        }
      } catch {
        if (rawData) {
          addLog(rawData, "INFO");
        }
      }
    },
    [addLog, finalizeTerminalStream]
  );

  const connect = useCallback(
    (updateConnectingState: boolean = true, force: boolean = false) => {
      if (!deploymentId || typeof window === "undefined" || unmountedRef.current) {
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
        setConnectionStatus("connecting");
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
          setConnectionStatus("connected");
          addLog(
            `Connected to real-time deployment stream for ${deploymentId}`,
            "INFO"
          );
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
          setConnectionStatus("disconnected");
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
            setConnectionStatus("error");
          }
        });
      }
    },
    [deploymentId, addLog, closeActiveStream, handleSseMessage]
  );

  // Reset state and buffers when deploymentId changes
  useEffect(() => {
    if (prevDeploymentIdRef.current === deploymentId) return;
    prevDeploymentIdRef.current = deploymentId;
    seenLogKeysRef.current.clear();
    seenRawLogsRef.current.clear();
    retryAttemptRef.current = 0;
    pausedForHiddenRef.current = false;
    closedByTerminalRef.current = isTerminalDeploymentState(initialState);
    queueMicrotask(() => {
      setState(initialState);
      setLogs([]);
      setRawLogs([]);
      setError(null);
      setArtifactHash(null);
      setRemediationCount(0);
      setSessionClosed(false);
      setConnectionStatus(
        deploymentId && !isTerminalDeploymentState(initialState)
          ? "connecting"
          : "disconnected"
      );
    });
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

        setRawLogs((prev) => {
          const next = [...lines];
          const nextSet = new Set(lines);
          for (const existing of prev) {
            if (!nextSet.has(existing)) {
              nextSet.add(existing);
              next.push(existing);
            }
          }
          const sliced = next.slice(-MAX_LOG_BUFFER);
          seenRawLogsRef.current = new Set(sliced);
          return sliced;
        });

        setLogs((prev) => {
          if (prev.length >= lines.length) return prev;
          const hist = lines.slice(-MAX_LOG_BUFFER).map((raw, idx) => {
            const upper = raw.toUpperCase();
            const lvl: "INFO" | "WARN" | "ERROR" =
              upper.includes("ERROR") || upper.includes("FAIL")
                ? "ERROR"
                : upper.includes("WARN")
                  ? "WARN"
                  : "INFO";
            const tsMatch = raw.match(/^(\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?)\s+(.*)$/);
            const timestamp = tsMatch ? tsMatch[1] : "";
            const message = tsMatch ? tsMatch[2] : raw;
            seenLogKeysRef.current.add(`${timestamp}\0${message}`);
            return {
              id: `hist-${idx}`,
              timestamp,
              level: lvl,
              message,
            };
          });
          return hist;
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [deploymentId]);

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
      if (!eventSourceRef.current && (pausedForHiddenRef.current || navigator.onLine !== false)) {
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

  return {
    connectionStatus,
    state,
    logs,
    rawLogs,
    error,
    artifactHash,
    remediationCount,
    sessionClosed,
    reconnect,
    clearLogs,
  };
}
