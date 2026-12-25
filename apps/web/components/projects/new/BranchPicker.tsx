"use client";

import { useEffect, useRef, useState } from "react";
import { GitBranch } from "lucide-react";
import { useRepositoryBranches } from "@/lib/hooks/useRepositoryBranches";

const TYPE_OWN = "__type_branch_name__";

export interface BranchPickerProps {
  /** Element id; step 2 focuses `wizard-<field>` on errors, so keep it stable. */
  id: string;
  label: string;
  value: string;
  onChange: (branch: string) => void;
  error?: string | null;
  /** GitHub repository id of a repo picked from the installation, or null. */
  repositoryId: number | null;
  /** False for pasted URLs, demo repos or no GitHub installation: always the text box. */
  canList: boolean;
}

/**
 * Branch field for wizard step 2: a dropdown of the repository's branches
 * (default first) with a "Type a branch name…" option, falling back to a text
 * box whenever the list isn't available.
 */
export default function BranchPicker({ id, label, value, onChange, error, repositoryId, canList }: BranchPickerProps) {
  const query = useRepositoryBranches(repositoryId, canList);
  const [typing, setTyping] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const focusInputNext = useRef(false);

  const list = canList && query.data?.connected ? query.data.branches : null;
  const defaultBranch = query.data?.default_branch ?? null;
  // A saved or typed branch that isn't in the list stays in the text box, so it's never silently replaced.
  const valueListed = !value || Boolean(list?.includes(value));
  const showSelect = Boolean(list && list.length > 0) && !typing && valueListed;

  useEffect(() => {
    if (!showSelect && focusInputNext.current) {
      focusInputNext.current = false;
      inputRef.current?.focus();
    }
  }, [showSelect]);

  const msgId = `${id}-msg`;
  const borderClass = error ? "border-rose-500/60 focus:border-rose-400" : "border-zinc-800 focus:border-zinc-600";
  const fieldClass = `h-10 w-full rounded-lg border bg-canvas px-3 font-mono text-xs text-zinc-100 focus:outline-none ${borderClass}`;

  let hint: React.ReactNode = null;
  if (!error && canList) {
    if (query.isLoading) hint = "Loading branches…";
    else if (query.isError) hint = "Couldn't load the branch list, so type the branch name.";
    else if (showSelect && query.data?.truncated) hint = "Only the first branches are listed. Choose \"Type a branch name…\" if yours is missing.";
    else if (!showSelect && list && list.length > 0)
      hint = (
        <button
          type="button"
          onClick={() => {
            setTyping(false);
            if (!valueListed) onChange(defaultBranch || list[0]);
          }}
          className="text-zinc-300 underline underline-offset-2 hover:text-white cursor-pointer"
        >
          Choose from the branch list
        </button>
      );
  }

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
        <GitBranch className="h-3.5 w-3.5 text-zinc-400" aria-hidden />
        <span>{label}</span>
      </label>
      {showSelect && list ? (
        <select
          id={id}
          data-testid={`${id}-select`}
          value={value || defaultBranch || list[0]}
          onChange={(e) => {
            if (e.target.value === TYPE_OWN) {
              focusInputNext.current = true;
              setTyping(true);
            } else {
              onChange(e.target.value);
            }
          }}
          aria-invalid={Boolean(error)}
          aria-describedby={msgId}
          className={fieldClass}
        >
          {list.map((name) => (
            <option key={name} value={name}>
              {name === defaultBranch ? `${name} (default)` : name}
            </option>
          ))}
          <option value={TYPE_OWN}>Type a branch name…</option>
        </select>
      ) : (
        <input
          ref={inputRef}
          id={id}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="main"
          aria-invalid={Boolean(error)}
          aria-describedby={msgId}
          className={fieldClass}
        />
      )}
      <p id={msgId} className={`mt-1 text-xs ${error ? "text-rose-300" : "text-zinc-400"}`}>
        {error || hint}
      </p>
    </div>
  );
}
