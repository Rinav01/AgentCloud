"use client";

import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { HoldToConfirmButton } from "@/components/motion/HoldToConfirmButton";
import { ModalSurface } from "@/lib/motion-engine";

export interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  holdingLabel?: string;
  holdToConfirm?: boolean;
  holdDurationMs?: number;
  cancelLabel?: string;
  tone?: "danger" | "default";
  busy?: boolean;
  error?: string | null;
  requireText?: string;
  requireTextLabel?: string;
  onConfirm: () => void;
  onClose: () => void;
}

export default function ConfirmDialog({
  isOpen,
  title,
  description,
  confirmLabel = "Confirm",
  holdingLabel,
  holdToConfirm = false,
  holdDurationMs = 1200,
  cancelLabel = "Keep Running",
  tone = "default",
  busy = false,
  error = null,
  requireText,
  requireTextLabel,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const [typedConfirm, setTypedConfirm] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const focusTimer = setTimeout(() => {
      setTypedConfirm("");
      const container = dialogRef.current;
      if (!container) return;
      const firstFocusable = container.querySelector<HTMLElement>(
        'input:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      firstFocusable?.focus();
    }, 0);

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        onClose();
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'input:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKey);
      previousFocusRef.current?.focus();
    };
  }, [isOpen, busy, onClose]);

  const textMatched = !requireText || typedConfirm.trim() === requireText.trim();
  const confirmDisabled = busy || !textMatched;

  return (
    <ModalSurface
      isOpen={isOpen}
      onBackdropClick={() => !busy && onClose()}
      panelRef={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      aria-describedby="confirm-dialog-desc"
      backdropClassName="fixed inset-0 z-50 flex justify-center bg-black/80 p-4"
      panelClassName="w-full max-w-md overflow-hidden rounded-2xl border border-zinc-700 bg-[#141418] shadow-2xl"
    >
      <div className="flex items-start justify-between gap-3 border-b border-zinc-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                tone === "danger"
                  ? "border-rose-500/30 bg-rose-500/10 text-rose-400"
                  : "border-indigo-500/30 bg-indigo-500/10 text-indigo-400"
              }`}
            >
              <AlertTriangle className="h-4 w-4" />
            </span>
            <h3
              id="confirm-dialog-title"
              className="font-heading text-sm font-semibold text-zinc-100"
            >
              {title}
            </h3>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-md p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div
          id="confirm-dialog-desc"
          className="px-5 py-4 text-xs leading-relaxed text-zinc-400"
        >
          {description}
          {requireText && (
            <div className="mt-3 space-y-1.5">
              <label
                htmlFor="confirm-dialog-require-input"
                className="block font-mono text-[11px] text-zinc-300"
              >
                {requireTextLabel || `Type "${requireText}" to confirm:`}
              </label>
              <input
                id="confirm-dialog-require-input"
                type="text"
                value={typedConfirm}
                onChange={(e) => setTypedConfirm(e.target.value)}
                placeholder={requireText}
                className="h-9 w-full rounded-lg border border-zinc-700 bg-[#09090b] px-3 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-rose-500/50 focus:outline-none"
              />
            </div>
          )}
          {error && (
            <div
              role="alert"
              className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 font-mono text-[11px] text-rose-300"
            >
              {error}
            </div>
          )}
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-zinc-800 bg-[#101014] px-5 py-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="inline-flex min-h-9 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 px-3.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white disabled:opacity-50 cursor-pointer"
          >
            {cancelLabel}
          </button>
          {holdToConfirm ? (
            <HoldToConfirmButton
              disabled={confirmDisabled}
              busy={busy}
              tone={tone}
              label={confirmLabel}
              holdingLabel={holdingLabel}
              holdDurationMs={holdDurationMs}
              onConfirm={onConfirm}
            />
          ) : (
            <button
              type="button"
              disabled={confirmDisabled}
              onClick={onConfirm}
              className={`inline-flex min-h-9 items-center justify-center rounded-lg px-4 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer ${
                tone === "danger"
                  ? "bg-rose-500 text-white hover:bg-rose-400"
                  : "bg-zinc-100 text-zinc-950 hover:bg-white"
              }`}
            >
              {confirmLabel}
            </button>
          )}
        </div>
    </ModalSurface>
  );
}
