import Link from "next/link";
import { Compass, FolderGit2, Home } from "lucide-react";

export default function NotFoundPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#09090b] px-4 text-zinc-100">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#111216] p-7 text-center shadow-2xl">
        <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-400">
          <Compass className="h-5 w-5" />
        </div>
        <p className="font-mono text-[11px] uppercase tracking-wider text-indigo-300">
          404 · Route Not Found
        </p>
        <h1 className="mt-2 text-xl font-semibold text-zinc-100">
          Page could not be located
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-zinc-400">
          The requested deployment or workspace route does not exist or may have been removed.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/projects"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-indigo-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-indigo-500"
          >
            <FolderGit2 className="h-3.5 w-3.5" />
            <span>Open Projects</span>
          </Link>
          <Link
            href="/"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-800 bg-[#09090b] px-4 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
          >
            <Home className="h-3.5 w-3.5" />
            <span>Home</span>
          </Link>
        </div>
      </div>
    </main>
  );
}
