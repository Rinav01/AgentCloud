/**
 * Trace bus: every API call announces which parts of the system it touches.
 * The live system map (viz/SystemMap.tsx) listens and animates packets along
 * those routes, so you can see the backend working, not just read about it.
 */

export type NodeId =
  | "web"
  | "api"
  | "github"
  | "sandbox"
  | "analyzer"
  | "agent"
  | "llm"
  | "tester"
  | "runtime";

export interface TraceEvent {
  id: number;
  /** Ordered hops, e.g. ["web", "api", "github"]. */
  route: NodeId[];
  phase: "start" | "end" | "error";
  label: string;
  at: number;
}

type Listener = (e: TraceEvent) => void;
const listeners = new Set<Listener>();
let seq = 0;

export function emitTrace(route: NodeId[], phase: TraceEvent["phase"], label: string): void {
  const e: TraceEvent = { id: ++seq, route, phase, label, at: performance.now() };
  listeners.forEach((l) => l(e));
}

export function onTrace(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Wrap an async call so it emits start/end/error trace events. */
export async function traced<T>(route: NodeId[], label: string, fn: () => Promise<T>): Promise<T> {
  emitTrace(route, "start", label);
  try {
    const out = await fn();
    emitTrace(route, "end", label);
    return out;
  } catch (err) {
    emitTrace(route, "error", label);
    throw err;
  }
}

/** Which node is doing the work in each deployment state. */
export const STATE_NODE: Record<string, NodeId> = {
  REPOSITORIES_UPLOADED: "github",
  SCANNING: "analyzer",
  CONFIGURATION_READY: "api",
  TESTING: "tester",
  PASSED: "tester",
  DEPLOYING: "tester",
  RUNNING: "runtime",
  FAILED: "tester",
  ERROR: "api",
};
