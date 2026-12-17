"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, RotateCw, FolderGit2 } from "lucide-react";

export default function GlobalErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Unhandled route error:", error);
  }, [error]);

  return (
    <div className="flex min-h-[70vh] items-center justify-center px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-rose-500/30 bg-[#111216] p-6 text-center shadow-2xl">
        <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <h1 className="text-lg font-semibold text-zinc-100">
          Something went wrong
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-zinc-400">
          {error.message || "An unexpected client error interrupted this view."}
        </p>
        {error.digest && (
          <p className="mt-2 font-mono text-[11px] text-zinc-500">
            Digest: {error.digest}
          </p>
        )}
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-indigo-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-indigo-500 cursor-pointer"
          >
            <RotateCw className="h-3.5 w-3.5" />
            <span>Try again</span>
          </button>
          <Link
            href="/projects"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-800 bg-[#09090b] px-4 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
          >
            <FolderGit2 className="h-3.5 w-3.5" />
            <span>Back to Projects</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
