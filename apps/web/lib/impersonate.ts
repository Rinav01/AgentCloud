export interface ImpersonationState {
  targetUserId: string;
  targetUsername: string;
  targetEmail: string;
  expiresAt: string;
}

const STORAGE_KEY = "agentcloud_impersonate_view";
export const IMPERSONATE_CHANGE_EVENT = "agentcloud:impersonate-change";

export function getActiveImpersonation(): ImpersonationState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ImpersonationState;
    if (!parsed?.targetUserId || !parsed?.expiresAt) {
      sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    if (Date.now() >= Date.parse(parsed.expiresAt)) {
      sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setActiveImpersonation(state: ImpersonationState): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    window.dispatchEvent(new Event(IMPERSONATE_CHANGE_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function clearActiveImpersonation(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(STORAGE_KEY);
    window.dispatchEvent(new Event(IMPERSONATE_CHANGE_EVENT));
  } catch {
    // ignore storage errors
  }
}
