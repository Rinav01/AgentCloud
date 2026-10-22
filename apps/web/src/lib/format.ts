export function bytes(n: number | null | undefined): string {
  if (n == null) return "–";
  const u = ["B", "KB", "MB", "GB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}

export function pct(n: number | null | undefined, digits = 0): string {
  return n == null ? "–" : `${n.toFixed(digits)}%`;
}

export function secs(n: number | null | undefined): string {
  if (n == null) return "–";
  if (n < 60) return `${n.toFixed(n < 10 ? 1 : 0)}s`;
  const m = Math.floor(n / 60);
  return `${m}m ${Math.round(n % 60)}s`;
}

export function titleCase(s: string): string {
  return s
    .toLowerCase()
    .split(/[_\s]+/)
    .map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/**
 * A 0–100 readiness score derived from the analyzer's issue list. The analyzer
 * itself reports counts, not a score; this weighting is a UI convention.
 */
export function readinessScore(issues: { severity: string; deployment_blocking: boolean }[]): number {
  let s = 100;
  for (const i of issues) {
    if (i.deployment_blocking) s -= 22;
    else if (i.severity === "warning") s -= 7;
    else if (i.severity === "info") s -= 2;
  }
  return Math.max(0, Math.min(100, s));
}
