"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { API_BASE_URL, hasAuthToken } from "../api/client";
import { deploymentsApi } from "../api/deploymentsApi";
import { DeploymentState } from "../api/types";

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
  const [connectionStatus, setConnectionStatus] = useState<
    "connecting" | "connected" | "disconnected" | "error"
  >(deploymentId && typeof window !== "undefined" ? "connecting" : "disconnected");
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
  const closedByTerminalRef = useRef<boolean>(false);
  const connectRef = useRef<() => void>(() => {});

  const clearLogs = useCallback(() => {
    setLogs([]);
    setRawLogs([]);
  }, []);

  const addLog = useCallback(
    (message: string, level: "INFO" | "WARN" | "ERROR" = "INFO", serverTimestamp?: string) => {
      const displayTime = serverTimestamp || new Date().toLocaleTimeString();
      const rawEntry = serverTimestamp ? `${serverTimestamp} ${message}` : message;
      const logLine: LogLine = {
        id: Math.random().toString(36).slice(2, 9),
        timestamp: displayTime,
        level,
        message,
      };
      setLogs((prev) =>
        prev.some((p) => p.timestamp === displayTime && p.message === message)
          ? prev
          : prev.length >= MAX_LOG_BUFFER
            ? [...prev.slice(-MAX_LOG_BUFFER + 1), logLine]
            : [...prev, logLine]
      );
      setRawLogs((prev) =>
        prev.includes(rawEntry)
          ? prev
          : prev.length >= MAX_LOG_BUFFER
            ? [...prev.slice(-MAX_LOG_BUFFER + 1), rawEntry]
            : [...prev, rawEntry]
      );
    },
    []
  );

  const handleSseMessage = useCallback(
    (es: EventSource, rawData: string) => {
      try {
        const payload = JSON.parse(rawData);

        if (payload.event === "SNAPSHOT" && payload.data) {
          if (payload.data.state) setState(payload.data.state);
          if (payload.data.error) setError(payload.data.error);
          if (payload.data.artifact_hash) {
            setArtifactHash(payload.data.artifact_hash);
          }
          if (payload.data.remediation_history_count) {
            setRemediationCount(payload.data.remediation_history_count);
          }
        } else if (payload.event === "STATE_CHANGED" && payload.data) {
          const nextState = payload.data.state as DeploymentState;
          setState(nextState);
          addLog(`Pipeline state transitioned -> ${nextState}`, "INFO");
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
          closedByTerminalRef.current = true;
          setSessionClosed(true);
          setConnectionStatus("disconnected");
          addLog("Previous session closed — stream terminated.", "WARN");
          es.close();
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
          closedByTerminalRef.current = true;
          addLog("Deployment pipeline execution finished.", "INFO");
        } else if (payload.event === "ERROR" && payload.data) {
          setState("ERROR");
          closedByTerminalRef.current = true;
          const errMsg = payload.data.error || "Execution error encountered";
          setError(errMsg);
          addLog(`Error: ${errMsg}`, "ERROR");
        }
      } catch {
        if (rawData) {
          addLog(rawData, "INFO");
        }
      }
    },
    [addLog]
  );

  const connect = useCallback((updateConnectingState: boolean = true) => {
    if (!deploymentId || typeof window === "undefined") return;

    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }

    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }

    if (updateConnectingState) {
      setConnectionStatus("connecting");
    }
    closedByTerminalRef.current = false;
    const streamUrl = `${API_BASE_URL.replace(
      /\/$/,
      ""
    )}/deployments/${deploymentId}/stream`;

    try {
      const es = new EventSource(streamUrl, { withCredentials: true });
      eventSourceRef.current = es;

      es.onopen = () => {
        retryAttemptRef.current = 0;
        setConnectionStatus("connected");
        addLog(
          `Connected to real-time deployment stream for ${deploymentId}`,
          "INFO"
        );
      };

      es.onmessage = (event) => handleSseMessage(es, event.data);

      es.onerror = () => {
        setConnectionStatus("disconnected");
        es.close();
        if (closedByTerminalRef.current) {
          return;
        }

        const attempt = retryAttemptRef.current;
        if (attempt < 5) {
          const delayMs = Math.min(1000 * Math.pow(2, attempt), 15000);
          retryAttemptRef.current = attempt + 1;
          retryTimerRef.current = setTimeout(() => {
            connectRef.current();
          }, delayMs);
        }
      };
    } catch {
      queueMicrotask(() => setConnectionStatus("error"));
    }
  }, [deploymentId, addLog, handleSseMessage]);

  useEffect(() => {
    if (!deploymentId || typeof window === "undefined" || !hasAuthToken()) return;
    let cancelled = false;
    deploymentsApi
      .getLogs(deploymentId, 500)
      .then((text) => {
        if (cancelled || typeof text !== "string" || !text.trim()) return;
        const lines = text
          .split("\n")
          .map((ln) => ln.trimEnd())
          .filter(Boolean);
        if (lines.length === 0) return;

        setRawLogs((prev) => {
          const merged = [...lines];
          for (const existing of prev) {
            if (!merged.includes(existing)) merged.push(existing);
          }
          return merged.slice(-MAX_LOG_BUFFER);
        });
        setLogs((prev) => {
          if (prev.length >= lines.length) return prev;
          return lines.slice(-MAX_LOG_BUFFER).map((raw, idx) => {
            const upper = raw.toUpperCase();
            const lvl: "INFO" | "WARN" | "ERROR" =
              upper.includes("ERROR") || upper.includes("FAIL")
                ? "ERROR"
                : upper.includes("WARN")
                  ? "WARN"
                  : "INFO";
            const tsMatch = raw.match(/^(\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?)\s+(.*)$/);
            return {
              id: `hist-${idx}`,
              timestamp: tsMatch ? tsMatch[1] : "",
              level: lvl,
              message: tsMatch ? tsMatch[2] : raw,
            };
          });
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [deploymentId]);

  useEffect(() => {
    connectRef.current = () => connect(true);
    if (!deploymentId || typeof window === "undefined") return;

    const streamUrl = `${API_BASE_URL.replace(/\/$/, "")}/deployments/${deploymentId}/stream`;
    const es = new EventSource(streamUrl, { withCredentials: true });
    eventSourceRef.current = es;
    closedByTerminalRef.current = false;

    es.onopen = () => {
      retryAttemptRef.current = 0;
      setConnectionStatus("connected");
      addLog(`Connected to real-time deployment stream for ${deploymentId}`, "INFO");
    };

    es.onmessage = (event) => handleSseMessage(es, event.data);

    es.onerror = () => {
      setConnectionStatus("disconnected");
      es.close();
      if (closedByTerminalRef.current) return;
      const attempt = retryAttemptRef.current;
      if (attempt < 5) {
        const delayMs = Math.min(1000 * Math.pow(2, attempt), 15000);
        retryAttemptRef.current = attempt + 1;
        retryTimerRef.current = setTimeout(() => {
          connectRef.current();
        }, delayMs);
      }
    };

    return () => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
      }
      es.close();
    };
  }, [deploymentId, addLog, connect, handleSseMessage]);

  return {
    connectionStatus,
    state,
    logs,
    rawLogs,
    error,
    artifactHash,
    remediationCount,
    sessionClosed,
    reconnect: () => connect(true),
    clearLogs,
  };
}
