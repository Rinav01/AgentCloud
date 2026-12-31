"use client";

import { useState } from "react";
import { Database, Download, Trash2 } from "lucide-react";
import DeleteAccountDialog from "@/components/account/DeleteAccountDialog";
import { accountApi } from "@/lib/api/accountApi";
import { downloadFile } from "@/lib/downloadFile";

export default function AccountDataSection({ username, onDeleted }: { username: string; onDeleted: () => void }) {
  const [downloading, setDownloading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  async function handleDownload() {
    setDownloading(true);
    setError("");
    try {
      const data = await accountApi.exportData();
      downloadFile("agentcloud-data.json", JSON.stringify(data, null, 2), "application/json");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Couldn't download your data. Try again.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <section className="rounded-2xl border border-line bg-surface p-6">
      <div className="flex items-center gap-2 font-mono text-xs uppercase tracking-wider text-info">
        <Database className="h-4 w-4" />
        <span>Your data</span>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-zinc-400">
        The download has your profile, apps and activity. Secret values and the contents of your apps&apos; databases are
        not in it.
      </p>
      {error && (
        <p role="alert" className="mt-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={handleDownload}
          disabled={downloading}
          className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-line bg-canvas px-4 py-2 text-xs font-semibold text-zinc-200 transition-colors hover:border-zinc-700 hover:text-white disabled:opacity-50 cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          <span>{downloading ? "Preparing..." : "Download my data"}</span>
        </button>
        <button
          type="button"
          onClick={() => setDeleting(true)}
          className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/20 cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>Delete my account</span>
        </button>
      </div>
      {deleting && (
        <DeleteAccountDialog username={username} onClose={() => setDeleting(false)} onDeleted={onDeleted} />
      )}
    </section>
  );
}
