"use client";

import { create } from "zustand";
import type { DeploymentState } from "@/lib/api/types";
import { isTerminalDeploymentState } from "@/lib/hooks/useDeploymentQueries";

export const MAX_LOG_BUFFER = 5000;

export type StreamConnectionStatus =
  | "connecting"
  | "connected"
  | "disconnected"
  | "error";

export interface LogLine {
  id: string;
  timestamp: string;
  level: "INFO" | "WARN" | "ERROR";
  message: string;
}

export interface DeploymentStreamEntry {
  connectionStatus: StreamConnectionStatus;
  state: DeploymentState;
  logs: LogLine[];
  rawLogs: string[];
  error: string | null;
  artifactHash: string | null;
  remediationCount: number;
  sessionClosed: boolean;
}

export function createInitialStreamEntry(
  initialState: DeploymentState = "QUEUED",
  shouldAutoConnect = false
): DeploymentStreamEntry {
  return {
    connectionStatus: shouldAutoConnect ? "connecting" : "disconnected",
    state: initialState,
    logs: [],
    rawLogs: [],
    error: null,
    artifactHash: null,
    remediationCount: 0,
    sessionClosed: false,
  };
}

// Per-deployment deduplication sets kept outside reactive state to avoid cloning Sets on every log line.
const seenLogKeysByDeployment = new Map<string, Set<string>>();
const seenRawLogsByDeployment = new Map<string, Set<string>>();

function getSeenLogKeys(id: string): Set<string> {
  let set = seenLogKeysByDeployment.get(id);
  if (!set) {
    set = new Set<string>();
    seenLogKeysByDeployment.set(id, set);
  }
  return set;
}

function getSeenRawLogs(id: string): Set<string> {
  let set = seenRawLogsByDeployment.get(id);
  if (!set) {
    set = new Set<string>();
    seenRawLogsByDeployment.set(id, set);
  }
  return set;
}

export interface DeploymentStreamStoreState {
  streams: Record<string, DeploymentStreamEntry>;
  initDeployment: (
    deploymentId: string,
    initialState: DeploymentState,
    shouldAutoConnect: boolean
  ) => void;
  setConnectionStatus: (
    deploymentId: string,
    status: StreamConnectionStatus
  ) => void;
  patchDeployment: (
    deploymentId: string,
    patch: Partial<
      Pick<
        DeploymentStreamEntry,
        | "state"
        | "error"
        | "artifactHash"
        | "remediationCount"
        | "sessionClosed"
        | "connectionStatus"
      >
    >
  ) => void;
  appendLog: (
    deploymentId: string,
    message: string,
    level?: "INFO" | "WARN" | "ERROR",
    serverTimestamp?: string
  ) => void;
  mergeHistoricalLogs: (deploymentId: string, lines: string[]) => void;
  clearLogs: (deploymentId: string) => void;
  resetDeployment: (
    deploymentId: string,
    initialState?: DeploymentState,
    shouldAutoConnect?: boolean
  ) => void;
  resetAll: () => void;
}

export const useDeploymentStreamStore = create<DeploymentStreamStoreState>(
  (set, get) => ({
    streams: {},

    initDeployment: (deploymentId, initialState, shouldAutoConnect) => {
      const existing = get().streams[deploymentId];
      if (!existing) {
        seenLogKeysByDeployment.set(deploymentId, new Set());
        seenRawLogsByDeployment.set(deploymentId, new Set());
        set((s) => ({
          streams: {
            ...s.streams,
            [deploymentId]: createInitialStreamEntry(
              initialState,
              shouldAutoConnect
            ),
          },
        }));
        return;
      }

      // If a previous terminal run exists for this ID and a fresh non-terminal run starts, reset cleanly.
      if (
        isTerminalDeploymentState(existing.state) &&
        !isTerminalDeploymentState(initialState)
      ) {
        seenLogKeysByDeployment.set(deploymentId, new Set());
        seenRawLogsByDeployment.set(deploymentId, new Set());
        set((s) => ({
          streams: {
            ...s.streams,
            [deploymentId]: createInitialStreamEntry(
              initialState,
              shouldAutoConnect
            ),
          },
        }));
      }
    },

    setConnectionStatus: (deploymentId, connectionStatus) => {
      set((s) => {
        const current =
          s.streams[deploymentId] ?? createInitialStreamEntry("QUEUED", false);
        if (current.connectionStatus === connectionStatus) return s;
        return {
          streams: {
            ...s.streams,
            [deploymentId]: { ...current, connectionStatus },
          },
        };
      });
    },

    patchDeployment: (deploymentId, patch) => {
      set((s) => {
        const current =
          s.streams[deploymentId] ?? createInitialStreamEntry("QUEUED", false);
        return {
          streams: {
            ...s.streams,
            [deploymentId]: { ...current, ...patch },
          },
        };
      });
    },

    appendLog: (
      deploymentId,
      message,
      level = "INFO",
      serverTimestamp
    ) => {
      const displayTime = serverTimestamp || new Date().toLocaleTimeString();
      const rawEntry = serverTimestamp
        ? `${serverTimestamp} ${message}`
        : message;
      const logKey = `${displayTime}\0${message}`;

      const seenKeys = getSeenLogKeys(deploymentId);
      const seenRaw = getSeenRawLogs(deploymentId);

      const addFormatted = !seenKeys.has(logKey);
      const addRaw = !seenRaw.has(rawEntry);

      if (!addFormatted && !addRaw) return;

      if (addFormatted) seenKeys.add(logKey);
      if (addRaw) seenRaw.add(rawEntry);

      set((s) => {
        const current =
          s.streams[deploymentId] ?? createInitialStreamEntry("QUEUED", false);

        let nextLogs = current.logs;
        if (addFormatted) {
          const logLine: LogLine = {
            id: Math.random().toString(36).slice(2, 9),
            timestamp: displayTime,
            level,
            message,
          };
          if (current.logs.length >= MAX_LOG_BUFFER) {
            const evicted = current.logs[0];
            if (evicted) {
              seenKeys.delete(`${evicted.timestamp}\0${evicted.message}`);
            }
            nextLogs = [...current.logs.slice(-MAX_LOG_BUFFER + 1), logLine];
          } else {
            nextLogs = [...current.logs, logLine];
          }
        }

        let nextRawLogs = current.rawLogs;
        if (addRaw) {
          if (current.rawLogs.length >= MAX_LOG_BUFFER) {
            const evicted = current.rawLogs[0];
            if (evicted !== undefined) {
              seenRaw.delete(evicted);
            }
            nextRawLogs = [
              ...current.rawLogs.slice(-MAX_LOG_BUFFER + 1),
              rawEntry,
            ];
          } else {
            nextRawLogs = [...current.rawLogs, rawEntry];
          }
        }

        return {
          streams: {
            ...s.streams,
            [deploymentId]: {
              ...current,
              logs: nextLogs,
              rawLogs: nextRawLogs,
            },
          },
        };
      });
    },

    mergeHistoricalLogs: (deploymentId, lines) => {
      if (lines.length === 0) return;

      set((s) => {
        const current =
          s.streams[deploymentId] ?? createInitialStreamEntry("QUEUED", false);

        const nextRaw = [...lines];
        const nextRawSet = new Set(lines);
        for (const existing of current.rawLogs) {
          if (!nextRawSet.has(existing)) {
            nextRawSet.add(existing);
            nextRaw.push(existing);
          }
        }
        const slicedRaw = nextRaw.slice(-MAX_LOG_BUFFER);
        seenRawLogsByDeployment.set(deploymentId, new Set(slicedRaw));

        let nextLogs = current.logs;
        if (current.logs.length < lines.length) {
          const seenKeys = new Set<string>();
          const hist: LogLine[] = lines.slice(-MAX_LOG_BUFFER).map((raw, idx) => {
            const upper = raw.toUpperCase();
            const lvl: "INFO" | "WARN" | "ERROR" =
              upper.includes("ERROR") || upper.includes("FAIL")
                ? "ERROR"
                : upper.includes("WARN")
                  ? "WARN"
                  : "INFO";
            const tsMatch = raw.match(
              /^(\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?)\s+(.*)$/
            );
            const timestamp = tsMatch ? tsMatch[1] : "";
            const message = tsMatch ? tsMatch[2] : raw;
            seenKeys.add(`${timestamp}\0${message}`);
            return {
              id: `hist-${idx}`,
              timestamp,
              level: lvl,
              message,
            };
          });
          seenLogKeysByDeployment.set(deploymentId, seenKeys);
          nextLogs = hist;
        }

        return {
          streams: {
            ...s.streams,
            [deploymentId]: {
              ...current,
              logs: nextLogs,
              rawLogs: slicedRaw,
            },
          },
        };
      });
    },

    clearLogs: (deploymentId) => {
      seenLogKeysByDeployment.set(deploymentId, new Set());
      seenRawLogsByDeployment.set(deploymentId, new Set());
      set((s) => {
        const current = s.streams[deploymentId];
        if (!current) return s;
        return {
          streams: {
            ...s.streams,
            [deploymentId]: { ...current, logs: [], rawLogs: [] },
          },
        };
      });
    },

    resetDeployment: (
      deploymentId,
      initialState = "QUEUED",
      shouldAutoConnect = false
    ) => {
      seenLogKeysByDeployment.set(deploymentId, new Set());
      seenRawLogsByDeployment.set(deploymentId, new Set());
      set((s) => ({
        streams: {
          ...s.streams,
          [deploymentId]: createInitialStreamEntry(
            initialState,
            shouldAutoConnect
          ),
        },
      }));
    },

    resetAll: () => {
      seenLogKeysByDeployment.clear();
      seenRawLogsByDeployment.clear();
      set({ streams: {} });
    },
  })
);
