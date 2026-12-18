export interface RecentProjectEntry {
  id: string;
  name: string;
}

const RECENT_KEY = "agentcloud_recent_projects";

export function recordRecentProject(id: string, name: string): void {
  if (typeof window === "undefined" || !id || !name) return;
  try {
    const existing = getRecentProjects().filter((item) => item.id !== id);
    const updated = [{ id, name }, ...existing].slice(0, 5);
    localStorage.setItem(RECENT_KEY, JSON.stringify(updated));
  } catch {
    // ignore storage quota errors
  }
}

export function getRecentProjects(): RecentProjectEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is RecentProjectEntry =>
          typeof x === "object" &&
          x !== null &&
          typeof x.id === "string" &&
          typeof x.name === "string"
      )
      .slice(0, 5);
  } catch {
    return [];
  }
}
