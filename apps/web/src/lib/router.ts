import { useEffect, useState } from "react";

/**
 * Tiny hash router: works on any static host (nginx, GitHub Pages, S3) with no
 * server rewrites. Swap for react-router when the app grows nested routes.
 */
export type RouteId = "overview" | "connect" | "repositories" | "analysis" | "remediation" | "deploy" | "sandbox";

export interface RouteDef {
  id: RouteId;
  path: string;
  label: string;
  /** Position in the user's journey; overview sits outside it. */
  step?: number;
}

export const ROUTES: RouteDef[] = [
  { id: "overview", path: "/", label: "How it works" },
  { id: "connect", path: "/connect", label: "Connect GitHub", step: 1 },
  { id: "repositories", path: "/repositories", label: "Choose a repo", step: 2 },
  { id: "analysis", path: "/analysis", label: "Inspect", step: 3 },
  { id: "remediation", path: "/remediation", label: "AI fixes", step: 4 },
  { id: "deploy", path: "/deploy", label: "Deploy", step: 5 },
  { id: "sandbox", path: "/sandbox", label: "Sandbox monitor", step: 6 },
];

function parse(): { route: RouteId; query: URLSearchParams } {
  const raw = window.location.hash.replace(/^#/, "") || "/";
  const [path, qs] = raw.split("?");
  const def = ROUTES.find((r) => r.path === path) ?? ROUTES[0];
  return { route: def.id, query: new URLSearchParams(qs ?? "") };
}

export function useRoute() {
  const [state, setState] = useState(parse);
  useEffect(() => {
    const on = () => setState(parse());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return state;
}

export function navigate(id: RouteId): void {
  const def = ROUTES.find((r) => r.id === id)!;
  if (window.location.hash !== `#${def.path}`) window.location.hash = def.path;
}
