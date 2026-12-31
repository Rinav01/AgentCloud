"use client";

import Button from "@/components/ui/Button";
import { useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, FolderTree } from "lucide-react";
import BranchPicker from "@/components/projects/new/BranchPicker";
import type { Step2Field } from "@/lib/projects/wizardState";
import type { WizardStepProps } from "./types";

type FolderField = Extract<Step2Field, "rootDir" | "backendDir" | "frontendDir">;

/** One folder input with its label and its hint or error line. */
function FolderInput({
  field,
  label,
  placeholder,
  hint,
  value,
  error,
  onChange,
}: {
  field: FolderField;
  label: ReactNode;
  placeholder: string;
  hint: string | null;
  value: string;
  error: string | null;
  onChange: (value: string) => void;
}) {
  const id = `wizard-${field}`;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
        {label}
      </label>
      <input
        id={id}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-invalid={Boolean(error)}
        aria-describedby={`${id}-msg`}
        className={`h-10 w-full rounded-lg border bg-canvas px-3 font-mono text-xs text-zinc-100 focus:outline-none ${
          error ? "border-rose-500/60 focus:border-rose-400" : "border-zinc-800 focus:border-zinc-600"
        }`}
      />
      <p id={`${id}-msg`} className={`mt-1 text-xs ${error ? "text-rose-300" : "text-zinc-400"}`}>
        {error || hint}
      </p>
    </div>
  );
}

/** Step 2: the branch to deploy and, for a single repository, where the app lives in it. */
export default function BranchFoldersStep({
  state,
  view,
  dispatch,
  installationId,
}: WizardStepProps & { installationId: number | null }) {
  const { archMode, inputMode, frontendInputMode, selectedRepo, selectedFrontendRepo } = state;
  const { fieldError } = view;
  const setField = (field: FolderField | "branch" | "frontendBranch") => (value: string) =>
    dispatch({ type: "set", field, value });

  // Folders are rarely needed, so they start closed unless one is already filled in or wrong.
  const folderError = Boolean(fieldError("rootDir") || fieldError("backendDir") || fieldError("frontendDir"));
  const [foldersOpen, setFoldersOpen] = useState(
    () => Boolean(state.backendDir || state.frontendDir) || !["", "./"].includes(state.rootDir)
  );

  const handleContinue = () => {
    if (view.canContinueStep2) {
      dispatch({ type: "goToStep", step: 3 });
      return;
    }
    dispatch({ type: "attemptStep2" });
    const firstInvalid = view.firstInvalidStep2Field;
    if (firstInvalid) document.getElementById(`wizard-${firstInvalid}`)?.focus();
  };

  return (
    <div className="space-y-4 rounded-2xl border border-zinc-800 bg-surface p-4 sm:p-6">
      <div className="border-b border-zinc-800 pb-3">
        <h2 className="text-sm font-semibold text-zinc-100">
          Branch &amp; Folders
        </h2>
        <p className="mt-0.5 text-xs text-zinc-400">
          Defaults come from your repository.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <BranchPicker
          key={`backend-${selectedRepo?.id ?? "none"}`}
          id="wizard-branch"
          label={archMode === "DUAL" ? "Backend Branch" : "Production Branch"}
          value={state.branch}
          onChange={setField("branch")}
          error={fieldError("branch")}
          repositoryId={inputMode === "SELECT" ? selectedRepo?.id ?? null : null}
          canList={inputMode === "SELECT" && Boolean(selectedRepo && installationId)}
        />

        {archMode === "DUAL" && (
          <BranchPicker
            key={`frontend-${selectedFrontendRepo?.id ?? "none"}`}
            id="wizard-frontendBranch"
            label="Frontend Branch"
            value={state.frontendBranch}
            onChange={setField("frontendBranch")}
            error={fieldError("frontendBranch")}
            repositoryId={frontendInputMode === "SELECT" ? selectedFrontendRepo?.id ?? null : null}
            canList={frontendInputMode === "SELECT" && Boolean(selectedFrontendRepo && installationId)}
          />
        )}
      </div>

      {archMode === "MONO" && (
        <details
          open={foldersOpen || folderError}
          onToggle={(e) => setFoldersOpen(e.currentTarget.open)}
          onFocus={() => setFoldersOpen(true)}
        >
          <summary className="cursor-pointer text-xs text-zinc-400 hover:text-zinc-100">
            Folders (optional)
          </summary>
          <div className="space-y-3 pt-3">
          <p className="text-xs text-zinc-400">Leave these as they are to let the scanner find your app.</p>
          <FolderInput
            field="rootDir"
            label={
              <>
                <FolderTree className="h-3.5 w-3.5 text-zinc-400" aria-hidden />
                <span>Root Directory</span>
              </>
            }
            placeholder="./ or apps/backend"
            hint="Where your app lives in the repository. ./ means the top level."
            value={state.rootDir}
            error={fieldError("rootDir")}
            onChange={setField("rootDir")}
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FolderInput
              field="backendDir"
              label={<span>Backend Subfolder (Optional)</span>}
              placeholder="Auto-detected"
              hint={null}
              value={state.backendDir}
              error={fieldError("backendDir")}
              onChange={setField("backendDir")}
            />
            <FolderInput
              field="frontendDir"
              label={<span>Frontend Subfolder (Optional)</span>}
              placeholder="Auto-detected"
              hint={null}
              value={state.frontendDir}
              error={fieldError("frontendDir")}
              onChange={setField("frontendDir")}
            />
          </div>
          </div>
        </details>
      )}

      <div className="flex flex-col-reverse gap-2.5 border-t border-zinc-800 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <Button
          variant="secondary"
          onClick={() => dispatch({ type: "goToStep", step: 1 })}
          leftIcon={<ArrowLeft className="h-3.5 w-3.5" />}
        >
          Back
        </Button>
        <Button onClick={handleContinue} rightIcon={<ArrowRight className="h-3.5 w-3.5" />}>
          Continue
        </Button>
      </div>
    </div>
  );
}
