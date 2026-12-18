"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { HelpCircle, ArrowUpRight, X } from "lucide-react";
import { PopoverSurface } from "@/lib/motion-engine";

interface HelpTipProps {
  title: string;
  body: string;
  docsHref?: string;
  docsLabel?: string;
  align?: "left" | "right";
}

export default function HelpTip({
  title,
  body,
  docsHref = "/docs",
  docsLabel = "Read guide",
  align = "left",
}: HelpTipProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClick);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={`Help: ${title}`}
        className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900 text-zinc-400 transition-colors hover:border-indigo-500/50 hover:text-indigo-300 cursor-pointer"
      >
        <HelpCircle className="h-3 w-3" />
      </button>

      <PopoverSurface
        isOpen={open}
        role="dialog"
        aria-label={title}
        className={`absolute top-7 z-50 w-72 rounded-xl border border-zinc-700 bg-[#14151b] p-3.5 text-left shadow-2xl ${
          align === "right" ? "right-0 origin-top-right" : "left-0 origin-top-left"
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <p className="text-xs font-semibold text-zinc-100">{title}</p>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close help tip"
            className="rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 cursor-pointer"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
        <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-300">{body}</p>
        {docsHref && (
          <Link
            href={docsHref}
            onClick={() => setOpen(false)}
            className="mt-2.5 inline-flex items-center gap-1 font-mono text-[11px] font-medium text-indigo-300 hover:text-indigo-200"
          >
            <span>{docsLabel}</span>
            <ArrowUpRight className="h-3 w-3" />
          </Link>
        )}
      </PopoverSurface>
    </div>
  );
}
