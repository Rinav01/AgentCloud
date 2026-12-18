"use client";

import { useEffect, useRef } from "react";

export interface HotkeyBindings {
  onProjects?: () => void;
  onNewProject?: () => void;
  onDocs?: () => void;
  onAdmin?: () => void;
  onSearch?: () => void;
  onHelp?: () => void;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  return target.isContentEditable;
}

/**
 * Registers global keyboard shortcuts (`g p`, `g n`, `g d`, `g a`, `/`, `?`).
 * Automatically disabled when typing in form controls.
 */
export function useHotkeys(bindings: HotkeyBindings): void {
  const pendingLeaderRef = useRef<string | null>(null);
  const leaderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bindingsRef = useRef(bindings);

  useEffect(() => {
    bindingsRef.current = bindings;
  }, [bindings]);

  useEffect(() => {
    const clearLeader = () => {
      pendingLeaderRef.current = null;
      if (leaderTimerRef.current) {
        clearTimeout(leaderTimerRef.current);
        leaderTimerRef.current = null;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableElement(e.target)) return;

      const key = e.key.toLowerCase();
      if (pendingLeaderRef.current === "g") {
        clearLeader();
        if (key === "p" && bindingsRef.current.onProjects) {
          e.preventDefault();
          bindingsRef.current.onProjects();
        } else if (key === "n" && bindingsRef.current.onNewProject) {
          e.preventDefault();
          bindingsRef.current.onNewProject();
        } else if (key === "d" && bindingsRef.current.onDocs) {
          e.preventDefault();
          bindingsRef.current.onDocs();
        } else if (key === "a" && bindingsRef.current.onAdmin) {
          e.preventDefault();
          bindingsRef.current.onAdmin();
        }
        return;
      }

      if (key === "g") {
        pendingLeaderRef.current = "g";
        leaderTimerRef.current = setTimeout(clearLeader, 900);
        return;
      }

      if (e.key === "/" && bindingsRef.current.onSearch) {
        e.preventDefault();
        bindingsRef.current.onSearch();
        return;
      }

      if (e.key === "?" && bindingsRef.current.onHelp) {
        e.preventDefault();
        bindingsRef.current.onHelp();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      clearLeader();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
}
