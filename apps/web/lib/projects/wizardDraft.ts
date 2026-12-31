import type { RepositoryOption } from "@/lib/api/types";

/**
 * The deploy wizard's choices, kept so a refresh (or the GitHub connect
 * redirect) doesn't lose them. Stored in sessionStorage: it survives a reload
 * in the same tab, but not closing the tab, so it can't leak to another
 * account on a shared browser days later. Holds no secrets.
 */
export const WIZARD_DRAFT_KEY = "agentcloud_wizard_draft";

export interface WizardDraft {
  step: 1 | 2 | 3;
  archMode: "MONO" | "DUAL";
  inputMode: "SELECT" | "MANUAL";
  manualRepoUrl: string;
  selectedRepo: RepositoryOption | null;
  frontendInputMode: "SELECT" | "MANUAL";
  manualFrontendUrl: string;
  selectedFrontendRepo: RepositoryOption | null;
  branch: string;
  frontendBranch: string;
  rootDir: string;
  backendDir: string;
  frontendDir: string;
  requireManualGate: boolean;
}

const str = (v: unknown, max = 500): v is string => typeof v === "string" && v.length <= max;

function repo(v: unknown): RepositoryOption | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  if (!str(r.full_name, 200) || !r.full_name) return null;
  return {
    id: typeof r.id === "number" ? r.id : 0,
    full_name: r.full_name,
    private: Boolean(r.private),
    default_branch: str(r.default_branch, 255) ? r.default_branch : "main",
    description: str(r.description) ? r.description : "",
  } as RepositoryOption;
}

/** The saved draft, or null if there is none or it doesn't look right. */
export function loadWizardDraft(): WizardDraft | null {
  if (typeof window === "undefined") return null;
  let raw: unknown;
  try {
    raw = JSON.parse(window.sessionStorage.getItem(WIZARD_DRAFT_KEY) || "null");
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Record<string, unknown>;
  // Review is step 3. A draft saved by the four-step wizard may say 3 (the old Safety
  // step, now part of Review) or 4 (the old Review): both open Review.
  const step = d.step === 2 ? 2 : d.step === 3 || d.step === 4 ? 3 : 1;
  const strings = ["manualRepoUrl", "manualFrontendUrl", "branch", "frontendBranch", "rootDir", "backendDir", "frontendDir"];
  if (!strings.every((k) => str(d[k]))) return null;
  return {
    step,
    archMode: d.archMode === "DUAL" ? "DUAL" : "MONO",
    inputMode: d.inputMode === "MANUAL" ? "MANUAL" : "SELECT",
    manualRepoUrl: d.manualRepoUrl as string,
    selectedRepo: repo(d.selectedRepo),
    frontendInputMode: d.frontendInputMode === "MANUAL" ? "MANUAL" : "SELECT",
    manualFrontendUrl: d.manualFrontendUrl as string,
    selectedFrontendRepo: repo(d.selectedFrontendRepo),
    branch: d.branch as string,
    frontendBranch: d.frontendBranch as string,
    rootDir: d.rootDir as string,
    backendDir: d.backendDir as string,
    frontendDir: d.frontendDir as string,
    requireManualGate: d.requireManualGate !== false,
  };
}

export function saveWizardDraft(draft: WizardDraft): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(WIZARD_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Storage full or blocked: the wizard still works, it just won't survive a reload.
  }
}

/** Forget the draft (after a deployment is created, or when starting fresh). */
export function clearWizardDraft(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(WIZARD_DRAFT_KEY);
    // Older builds kept it in localStorage.
    window.localStorage.removeItem(WIZARD_DRAFT_KEY);
  } catch {
    // Nothing to clear.
  }
}
