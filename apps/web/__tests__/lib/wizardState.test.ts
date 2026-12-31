import { describe, it, expect } from "vitest";
import {
  initialWizardState,
  selectWizard,
  wizardReducer,
  type WizardAction,
  type WizardState,
} from "../../lib/projects/wizardState";
import { buildOrchestrateRequest } from "../../lib/projects/buildOrchestrateRequest";
import { buildSecretRows } from "../../lib/settings/secretRows";
import type { RepositoryOption } from "../../lib/api/types";

const REPO: RepositoryOption = {
  id: 42,
  full_name: "org/api",
  private: false,
  default_branch: "develop",
  description: "",
};
const WEB: RepositoryOption = { ...REPO, id: 43, full_name: "org/web", default_branch: "trunk" };

const run = (...actions: WizardAction[]): WizardState =>
  actions.reduce(wizardReducer, initialWizardState);

describe("wizard reducer", () => {
  it("animates forwards or backwards depending on the step chosen", () => {
    const at3 = run({ type: "goToStep", step: 3 });
    expect(at3).toMatchObject({ step: 3, stepDirection: 1 });
    expect(wizardReducer(at3, { type: "goToStep", step: 1 })).toMatchObject({ step: 1, stepDirection: -1 });
    expect(wizardReducer(at3, { type: "goToStep", step: 3 })).toBe(at3);
  });

  it("picks a repository's default branch when it is chosen", () => {
    const s = run({ type: "selectRepo", repo: REPO }, { type: "selectFrontendRepo", repo: WEB });
    expect(s).toMatchObject({ branch: "develop", frontendBranch: "trunk" });
  });

  it("takes the branch from a pasted URL that names one", () => {
    const s = run({ type: "setManualRepoUrl", value: "https://github.com/org/api/tree/staging" });
    expect(s.manualRepoUrl).toBe("https://github.com/org/api/tree/staging");
    expect(s.branch).toBe("staging");
    expect(run({ type: "setManualRepoUrl", value: "org/api" }).branch).toBe("main");
  });

  it("clears the backend choice, and the frontend one too on disconnect", () => {
    const chosen = run({ type: "selectRepo", repo: REPO }, { type: "selectFrontendRepo", repo: WEB });
    expect(wizardReducer(chosen, { type: "clearSelection", frontend: false })).toMatchObject({
      selectedRepo: null,
      selectedFrontendRepo: WEB,
    });
    expect(wizardReducer(chosen, { type: "clearSelection", frontend: true })).toMatchObject({
      selectedRepo: null,
      selectedFrontendRepo: null,
    });
  });
});

describe("wizard selectors", () => {
  it("can't leave step 1 without a usable repository, for each layout", () => {
    expect(selectWizard(initialWizardState).canContinueStep1).toBe(false);
    expect(selectWizard(run({ type: "selectRepo", repo: REPO })).canContinueStep1).toBe(true);

    const dualNoFrontend = run({ type: "selectRepo", repo: REPO }, { type: "set", field: "archMode", value: "DUAL" });
    expect(selectWizard(dualNoFrontend).canContinueStep1).toBe(false);
    expect(
      selectWizard(wizardReducer(dualNoFrontend, { type: "selectFrontendRepo", repo: WEB })).canContinueStep1
    ).toBe(true);

    const badManual = run({ type: "set", field: "inputMode", value: "MANUAL" }, { type: "setManualRepoUrl", value: "not a repo" });
    expect(selectWizard(badManual).manualRepoError).toBeTruthy();
    expect(selectWizard(badManual).canContinueStep1).toBe(false);
  });

  it("shows a step-2 error once there's text, or after trying to continue", () => {
    const empty = run({ type: "set", field: "branch", value: "" });
    expect(selectWizard(empty).canContinueStep2).toBe(false);
    expect(selectWizard(empty).firstInvalidStep2Field).toBe("branch");
    expect(selectWizard(empty).fieldError("branch")).toBeNull();
    expect(selectWizard(wizardReducer(empty, { type: "attemptStep2" })).fieldError("branch")).toBeTruthy();

    const badFolder = run({ type: "set", field: "rootDir", value: "../outside" });
    expect(selectWizard(badFolder).fieldError("rootDir")).toBeTruthy();
  });

  it("names the project after the repository", () => {
    expect(selectWizard(run({ type: "selectRepo", repo: REPO })).derivedProjectName).toBe("api");
    const pasted = run(
      { type: "set", field: "inputMode", value: "MANUAL" },
      { type: "setManualRepoUrl", value: "https://github.com/org/my-app" }
    );
    expect(selectWizard(pasted).derivedProjectName).toBe("my-app");
  });
});

describe("buildOrchestrateRequest", () => {
  it("refuses until steps 1 and 2 are complete", () => {
    expect(buildOrchestrateRequest(initialWizardState)).toEqual({
      ok: false,
      error: "Choose a repository first (step 1).",
    });
    const noBranch = run({ type: "selectRepo", repo: REPO }, { type: "set", field: "branch", value: "" });
    expect(buildOrchestrateRequest(noBranch)).toEqual({
      ok: false,
      error: "Check the branch and folders (step 2).",
    });
  });

  it("sends a picked repository with its id, branch, sign-off choice and folders", () => {
    const s = run(
      { type: "selectRepo", repo: REPO },
      { type: "set", field: "branch", value: "feature/login" },
      { type: "set", field: "rootDir", value: "apps/api" },
      { type: "set", field: "frontendDir", value: "apps/web" },
      { type: "set", field: "requireManualGate", value: false }
    );
    expect(buildOrchestrateRequest(s)).toEqual({
      ok: true,
      request: {
        repository: { full_name: "org/api", id: 42 },
        target_revision: "feature/login",
        require_manual_approval: false,
        architecture: "monorepo",
        backend_dir: "apps/api",
        frontend_dir: "apps/web",
      },
    });
  });

  it("sends a pasted URL as a clone URL, with the branch from the URL", () => {
    const s = run(
      { type: "set", field: "inputMode", value: "MANUAL" },
      { type: "setManualRepoUrl", value: "https://github.com/org/api/tree/release" }
    );
    const built = buildOrchestrateRequest(s);
    expect(built.ok && built.request).toMatchObject({
      repository: { full_name: "org/api", clone_url: "https://github.com/org/api.git" },
      target_revision: "release",
      architecture: "monorepo",
    });
    expect(built.ok && built.request.repository).not.toHaveProperty("id");
  });

  it("sends both repositories for a dual layout, and no folders", () => {
    const s = run(
      { type: "set", field: "archMode", value: "DUAL" },
      { type: "selectRepo", repo: REPO },
      { type: "selectFrontendRepo", repo: WEB },
      { type: "set", field: "backendDir", value: "ignored" }
    );
    expect(buildOrchestrateRequest(s)).toEqual({
      ok: true,
      request: {
        repository: { full_name: "org/api", id: 42 },
        target_revision: "develop",
        require_manual_approval: true,
        architecture: "dual_repo",
        frontend_repository: { full_name: "org/web", id: 43 },
        frontend_revision: "trunk",
      },
    });
  });
});

describe("buildSecretRows", () => {
  it("lists keys the code needs but nobody set first, then the saved ones, masked", () => {
    const rows = buildSecretRows({
      keys: ["API_KEY"],
      missing: ["API_KEY", "SMTP_PASSWORD"],
      items: [{ key: "API_KEY", masked_value: "sk-…42" }],
      missing_details: [{ key: "SMTP_PASSWORD", description: "Mail", where_to_get: "Provider" }],
    });
    expect(rows.map((r) => [r.key, r.value])).toEqual([
      ["SMTP_PASSWORD", "Not configured (your code needs this)"],
      ["API_KEY", "sk-…42"],
    ]);
    expect(rows[0]).toMatchObject({ description: "Mail", where_to_get: "Provider", revealed: true });
    expect(buildSecretRows(undefined)).toEqual([]);
  });
});
