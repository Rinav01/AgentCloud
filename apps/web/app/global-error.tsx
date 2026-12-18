"use client";

import { useEffect } from "react";
import { AlertTriangle, RotateCw } from "lucide-react";

export default function GlobalRootError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Unhandled root layout error:", error);
  }, [error]);

  return (
    <html lang="en" className="dark">
      <body className="flex min-h-screen items-center justify-center bg-[#09090b] px-4 text-zinc-100 antialiased">
        <div className="w-full max-w-md rounded-2xl border border-rose-500/30 bg-[#111216] p-6 text-center shadow-2xl">
          <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <h1 className="text-lg font-semibold text-zinc-100">
            Application Error
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-zinc-400">
            {error.message || "AgentCloud encountered a fatal rendering error."}
          </p>
          <div className="mt-5 flex justify-center">
            <button
              type="button"
              onClick={() => reset()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-indigo-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-indigo-500 cursor-pointer"
            >
              <RotateCw className="h-3.5 w-3.5" />
              <span>Reload Workspace</span>
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
