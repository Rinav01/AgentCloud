"use client";

import { useState } from "react";
import { Database } from "lucide-react";
import { apiRequest } from "@/lib/api/client";
import { NO_LOGIN_AUTOFILL } from "@/components/settings/SecretsTable";

/**
 * Shown when the code needs a database URL nobody has set: test that the host
 * answers, then save it like any other secret.
 */
export default function DatabaseUrlPrompt({
  deploymentId,
  secretKey,
  onSave,
}: {
  deploymentId: string;
  secretKey: string;
  onSave: (secrets: Record<string, string>) => Promise<void>;
}) {
  const [dbUriInput, setDbUriInput] = useState("");
  const [testingDb, setTestingDb] = useState(false);
  const [dbProbeResult, setDbProbeResult] = useState<{ ok: boolean; msg: string } | null>(null);

  const handleTestDbConnection = async () => {
    if (!dbUriInput.trim()) return;
    setTestingDb(true);
    setDbProbeResult(null);
    try {
      const res = await apiRequest<{ reachable: boolean; host?: string; port?: number; detail?: string }>(
        `/deployments/${deploymentId}/secrets/test-connection`,
        {
          method: "POST",
          body: JSON.stringify({ key: secretKey, value: dbUriInput.trim() }),
        }
      );
      setDbProbeResult({
        ok: res.reachable,
        msg: res.reachable
          ? `Connected to ${res.host}${res.port ? `:${res.port}` : ""}`
          : res.detail || "Host unreachable",
      });
    } catch (err) {
      setDbProbeResult({
        ok: false,
        msg: err instanceof Error ? err.message : "Invalid connection URL",
      });
    } finally {
      setTestingDb(false);
    }
  };

  return (
    <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/[0.06] p-4 space-y-3">
      <div className="flex items-start gap-2.5">
        <Database className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" />
        <div>
          <h3 className="text-xs font-semibold text-zinc-100">
            Database Connection Required (<code className="font-mono text-indigo-300">{secretKey}</code>)
          </h3>
          <p className="mt-0.5 text-xs text-zinc-400">
            The repository scanner detected a missing external database URL. Test reachability and save it securely to unblock deployment.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          aria-label="Database URL"
          type="password"
          autoComplete="new-password"
          {...NO_LOGIN_AUTOFILL}
          value={dbUriInput}
          onChange={(e) => setDbUriInput(e.target.value)}
          placeholder="postgresql://user:pass@host:5432/dbname or mongodb+srv://..."
          className="h-9 min-w-[260px] flex-1 rounded-md border border-zinc-800 bg-canvas px-3 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-indigo-500/60 focus:outline-none"
        />
        <button
          type="button"
          disabled={testingDb || !dbUriInput.trim()}
          onClick={handleTestDbConnection}
          className="h-9 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
        >
          {testingDb ? "Probing..." : "Test Connection"}
        </button>
        <button
          type="button"
          disabled={!dbUriInput.trim()}
          onClick={async () => {
            await onSave({ [secretKey]: dbUriInput.trim() });
            setDbUriInput("");
          }}
          className="h-9 rounded-md bg-indigo-600 px-3 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          Save & Resume
        </button>
      </div>
      {dbProbeResult && (
        <p className={`text-xs font-mono ${dbProbeResult.ok ? "text-emerald-400" : "text-rose-300"}`}>
          {dbProbeResult.msg}
        </p>
      )}
    </div>
  );
}
