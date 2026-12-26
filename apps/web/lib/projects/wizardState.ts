"use client";

import { useEffect, useReducer, useRef } from "react";
import type { RepositoryOption } from "@/lib/api/types";
import { parseGitHubRepoInput } from "@/lib/githubUrl";
import { loadWizardDraft, saveWizardDraft, type WizardDraft } from "@/lib/projects/wizardDraft";
import { validateBranch, validateManualRepo, validateRepoFolder } from "@/lib/projects/wizardValidation";

export type WizardStep = 1 | 2 | 3;
export type Step2Field = "branch" | "frontendBranch" | "rootDir" | "backendDir" | "frontendDir";

/** Everything the deploy wizard's form holds. The persisted part is exactly the draft. */
export interface WizardState extends WizardDraft {
  /** Which way the step animation runs. */
  stepDirection: 1 | -1;
  search: string;
  frontendSearch: string;
  /**
   * Set when the user tries to continue from step 2, so empty required fields
   * show their error (invalid text shows its error as soon as it's typed).
   */
  step2Attempted: boolean;
}

export const initialWizardState: WizardState = {
  step: 1,
  stepDirection: 1,
  archMode: "MONO",
  inputMode: "SELECT",
  manualRepoUrl: "",
  selectedRepo: null,
  frontendInputMode: "SELECT",
  manualFrontendUrl: "",
  selectedFrontendRepo: null,
  search: "",
  frontendSearch: "",
  branch: "main",
  frontendBranch: "main",
  rootDir: "./",
  backendDir: "",
  frontendDir: "",
  step2Attempted: false,
  // Step 3 (Review): launch safety. (The project name comes from the repository, and the
  // stack is always auto-detected: the backend has no name or preset to set.)
  requireManualGate: true,
};

/** Fields set directly from an input, with nothing else changing. */
type PlainField =
  | "archMode"
  | "inputMode"
  | "frontendInputMode"
  | "manualFrontendUrl"
  | "search"
  | "frontendSearch"
  | "branch"
  | "frontendBranch"
  | "rootDir"
  | "backendDir"
  | "frontendDir"
  | "requireManualGate";

export type WizardAction =
  | { [K in PlainField]: { type: "set"; field: K; value: WizardState[K] } }[PlainField]
  | { type: "goToStep"; step: WizardStep }
  /** Choosing a repository also picks its default branch. */
  | { type: "selectRepo"; repo: RepositoryOption }
  | { type: "selectFrontendRepo"; repo: RepositoryOption }
  /** A pasted URL that names a branch (…/tree/<branch>) also sets the branch. */
  | { type: "setManualRepoUrl"; value: string }
  | { type: "clearSelection"; frontend: boolean }
  | { type: "attemptStep2" }
  | { type: "restoreDraft"; draft: WizardDraft };

export function wizardReducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case "set":
      return { ...state, [action.field]: action.value };
    case "goToStep":
      if (action.step === state.step) return state;
      return { ...state, step: action.step, stepDirection: action.step > state.step ? 1 : -1 };
    case "selectRepo":
      return { ...state, selectedRepo: action.repo, branch: action.repo.default_branch || "main" };
    case "selectFrontendRepo":
      return {
        ...state,
        selectedFrontendRepo: action.repo,
        frontendBranch: action.repo.default_branch || "main",
      };
    case "setManualRepoUrl": {
      const parsed = parseGitHubRepoInput(action.value);
      return {
        ...state,
        manualRepoUrl: action.value,
        ...(parsed?.branch ? { branch: parsed.branch } : {}),
      };
    }
    case "clearSelection":
      return {
        ...state,
        selectedRepo: null,
        ...(action.frontend ? { selectedFrontendRepo: null } : {}),
      };
    case "attemptStep2":
      return { ...state, step2Attempted: true };
    case "restoreDraft":
      return { ...state, ...action.draft };
  }
}

/** What the steps show and whether each one is complete, worked out from the form. */
export function selectWizard(state: WizardState) {
  const { archMode, inputMode, frontendInputMode } = state;
  const targetRepo =
    inputMode === "SELECT" ? state.selectedRepo?.full_name : state.manualRepoUrl.trim();
  const targetFrontendRepo =
    frontendInputMode === "SELECT"
      ? state.selectedFrontendRepo?.full_name
      : state.manualFrontendUrl.trim();

  // Step 1: a repository is chosen, and anything typed by hand is a usable repo.
  const manualRepoError = inputMode === "MANUAL" ? validateManualRepo(state.manualRepoUrl) : null;
  const manualFrontendError =
    archMode === "DUAL" && frontendInputMode === "MANUAL"
      ? validateManualRepo(state.manualFrontendUrl)
      : null;
  const canContinueStep1 = Boolean(
    targetRepo &&
      !manualRepoError &&
      (archMode === "MONO" || (targetFrontendRepo && !manualFrontendError))
  );

  // Step 2: branches and folders.
  const step2Errors: Record<Step2Field, string | null> = {
    branch: validateBranch(state.branch),
    frontendBranch: archMode === "DUAL" ? validateBranch(state.frontendBranch) : null,
    rootDir: archMode === "MONO" ? validateRepoFolder(state.rootDir) : null,
    backendDir: archMode === "MONO" ? validateRepoFolder(state.backendDir) : null,
    frontendDir: archMode === "MONO" ? validateRepoFolder(state.frontendDir) : null,
  };
  const canContinueStep2 = Object.values(step2Errors).every((e) => !e);
  /** A field's error, once it has text or the user tried to continue. */
  const fieldError = (field: Step2Field) =>
    step2Errors[field] && (state.step2Attempted || state[field].trim() !== "")
      ? step2Errors[field]
      : null;
  const firstInvalidStep2Field = (Object.keys(step2Errors) as Step2Field[]).find((k) => step2Errors[k]);

  // The project is named after its repository.
  const derivedProjectName = (() => {
    const parsed = inputMode === "MANUAL" ? parseGitHubRepoInput(state.manualRepoUrl) : null;
    if (parsed) return parsed.repoName;
    const full = targetRepo || "";
    return full.includes("/") ? full.split("/").pop() || full : full;
  })();

  return {
    targetRepo,
    targetFrontendRepo,
    manualRepoError,
    manualFrontendError,
    canContinueStep1,
    step2Errors,
    canContinueStep2,
    fieldError,
    firstInvalidStep2Field,
    derivedProjectName,
  };
}

export type WizardView = ReturnType<typeof selectWizard>;

/**
 * The wizard's form state, restored from the saved draft after a refresh or the
 * GitHub connect redirect, and saved again on every change.
 */
export function useWizardState() {
  const [state, dispatch] = useReducer(wizardReducer, initialWizardState);
  // Set once the saved draft (if any) has been applied, so saving doesn't
  // overwrite it with the defaults first.
  const draftRestoredRef = useRef(false);

  useEffect(() => {
    if (typeof window !== "undefined") localStorage.removeItem("agentcloud_selected_repo");
    const t = setTimeout(() => {
      const draft = loadWizardDraft();
      if (draft) dispatch({ type: "restoreDraft", draft });
      draftRestoredRef.current = true;
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const {
    step, archMode, inputMode, manualRepoUrl, selectedRepo, frontendInputMode, manualFrontendUrl,
    selectedFrontendRepo, branch, frontendBranch, rootDir, backendDir, frontendDir, requireManualGate,
  } = state;
  useEffect(() => {
    if (!draftRestoredRef.current) return;
    saveWizardDraft({
      step, archMode, inputMode, manualRepoUrl, selectedRepo, frontendInputMode, manualFrontendUrl,
      selectedFrontendRepo, branch, frontendBranch, rootDir, backendDir, frontendDir, requireManualGate,
    });
  }, [
    step, archMode, inputMode, manualRepoUrl, selectedRepo, frontendInputMode, manualFrontendUrl,
    selectedFrontendRepo, branch, frontendBranch, rootDir, backendDir, frontendDir, requireManualGate,
  ]);

  return { state, dispatch, view: selectWizard(state) };
}
