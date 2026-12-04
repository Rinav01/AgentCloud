"use client";

import { useState, useEffect, useRef } from "react";
import {
  Key,
  Trash2,
  Plus,
  Check,
  FileText,
  Lock,
  Pencil,
  Info,
  Upload,
} from "lucide-react";

export function parseDotEnvText(raw: string): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const cleanedLine = trimmed.replace(/^export\s+/i, "");
    const eqIdx = cleanedLine.indexOf("=");
    if (eqIdx === -1) continue;
    const key = cleanedLine
      .slice(0, eqIdx)
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]/g, "_");
    let val = cleanedLine.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    } else {
      const commentIdx = val.search(/\s+#/);
      if (commentIdx !== -1) {
        val = val.slice(0, commentIdx).trim();
      }
    }
    if (key && val) {
      parsed[key] = val;
    }
  }
  return parsed;
}

export interface SecretRow {
  key: string;
  value: string;
  environments: Array<"Production" | "Preview" | "Development">;
  revealed?: boolean;
  description?: string;
  where_to_get?: string;
}

interface SecretsTableProps {
  initialSecrets?: SecretRow[];
  onSaveSecrets?: (secrets: Record<string, string>) => Promise<void> | void;
  onDeleteSecret?: (key: string) => Promise<void> | void;
}

function maskSecretDisplay(raw: string): string {
  if (!raw || raw.startsWith("Not configured")) return raw;
  if (raw.startsWith("••••")) return raw;
  if (raw.length < 6) return "••••••";
  return `••••${raw.slice(-4)}`;
}

const DEFAULT_SECRETS: SecretRow[] = [];

export default function SecretsTable({
  initialSecrets = DEFAULT_SECRETS,
  onSaveSecrets,
  onDeleteSecret,
}: SecretsTableProps) {
  const [secrets, setSecrets] = useState<SecretRow[]>(initialSecrets);
  const [newKey, setNewKey] = useState("");
  const [newVal, setNewVal] = useState("");
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editingVal, setEditingVal] = useState("");
  const [selectedEnvs, setSelectedEnvs] = useState<
    Array<"Production" | "Preview" | "Development">
  >(["Production", "Preview"]);
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  const envFileInputRef = useRef<HTMLInputElement>(null);

  const applyEnvMap = async (parsedMap: Record<string, string>) => {
    const entries = Object.entries(parsedMap);
    if (entries.length === 0) return;
    const nextRows = [...secrets];
    for (const [k, v] of entries) {
      const existingIdx = nextRows.findIndex((r) => r.key === k);
      const rowObj: SecretRow = {
        key: k,
        value: maskSecretDisplay(v),
        environments: ["Production", "Preview"],
        revealed: false,
      };
      if (existingIdx >= 0) nextRows[existingIdx] = rowObj;
      else nextRows.push(rowObj);
    }
    setSecrets(nextRows);
    if (onSaveSecrets) {
      setSaving(true);
      try {
        await onSaveSecrets(parsedMap);
        setSavedBanner(true);
        setTimeout(() => setSavedBanner(false), 2500);
      } finally {
        setSaving(false);
      }
    }
  };

  useEffect(() => {
    if (!initialSecrets) return;
    const t = setTimeout(() => setSecrets(initialSecrets), 0);
    return () => clearTimeout(t);
  }, [initialSecrets]);

  const toggleEnv = (env: "Production" | "Preview" | "Development") => {
    setSelectedEnvs((prev) =>
      prev.includes(env) ? prev.filter((e) => e !== env) : [...prev, env]
    );
  };

  const handleAddSecret = async (e: React.FormEvent) => {
    e.preventDefault();
    const formattedKey = newKey
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]/g, "_");
    if (!formattedKey || !newVal.trim()) return;

    const updated: SecretRow[] = [
      ...secrets.filter((s) => s.key !== formattedKey),
      {
        key: formattedKey,
        value: maskSecretDisplay(newVal.trim()),
        environments:
          selectedEnvs.length > 0 ? selectedEnvs : ["Production"],
        revealed: false,
      },
    ];
    setSecrets(updated);
    const valToSave = newVal.trim();
    setNewKey("");
    setNewVal("");

    if (onSaveSecrets) {
      setSaving(true);
      try {
        await onSaveSecrets({ [formattedKey]: valToSave });
        setSavedBanner(true);
        setTimeout(() => setSavedBanner(false), 2500);
      } finally {
        setSaving(false);
      }
    }
  };

  const handleBulkParse = async () => {
    const parsedMap = parseDotEnvText(bulkText);
    setBulkText("");
    setBulkMode(false);
    await applyEnvMap(parsedMap);
  };

  const handleEnvFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const text = await file.text();
    const parsedMap = parseDotEnvText(text);
    await applyEnvMap(parsedMap);
  };

  const handleReplaceSecret = async (key: string) => {
    const val = editingVal.trim();
    if (!val) return;
    setSecrets((prev) =>
      prev.map((s) =>
        s.key === key ? { ...s, value: maskSecretDisplay(val), revealed: false } : s
      )
    );
    setEditingKey(null);
    setEditingVal("");
    if (onSaveSecrets) {
      setSaving(true);
      try {
        await onSaveSecrets({ [key]: val });
        setSavedBanner(true);
        setTimeout(() => setSavedBanner(false), 2500);
      } finally {
        setSaving(false);
      }
    }
  };

  const handleDelete = async (key: string) => {
    setSecrets((prev) => prev.filter((s) => s.key !== key));
    if (onDeleteSecret) {
      try {
        await onDeleteSecret(key);
      } catch {
        // Ignore network errors cleanly
      }
    }
  };

  return (
    <div
      data-testid="secrets-table"
      className="rounded-lg border border-zinc-800 bg-[#121215]"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <Key className="h-4 w-4 text-zinc-400" />
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">
              Environment Variables & Secrets Vault
            </h3>
            <p className="text-xs text-zinc-400">
              Encrypted with AES-256-GCM at rest and injected into sandbox & production containers.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {savedBanner && (
            <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 font-mono text-[11px] text-emerald-400">
              <Check className="h-3 w-3" />
              <span>Synced to Vault</span>
            </span>
          )}
          <input
            ref={envFileInputRef}
            type="file"
            accept=".env,.env.*,text/plain"
            onChange={handleEnvFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => envFileInputRef.current?.click()}
            disabled={saving}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-800 disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5 text-zinc-400" />
            <span>Upload .env</span>
          </button>
          <button
            type="button"
            onClick={() => setBulkMode((b) => !b)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-800"
          >
            <FileText className="h-3.5 w-3.5 text-zinc-400" />
            <span>{bulkMode ? "Close Bulk Import" : "Paste .env"}</span>
          </button>
        </div>
      </div>

      {/* Bulk .env Paste Drawer */}
      {bulkMode && (
        <div className="border-b border-zinc-800 bg-[#09090b] p-4">
          <label className="block text-xs font-medium text-zinc-300">
            Paste raw <code className="font-mono text-zinc-200">.env</code> key-value pairs
          </label>
          <textarea
            rows={4}
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={"DATABASE_URL=postgresql://user:pass@host:5432/db\nAPI_KEY=sk_live_12345"}
            className="mt-2 w-full rounded-md border border-zinc-800 bg-[#121215] p-2.5 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-zinc-600 focus:outline-none"
          />
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setBulkMode(false)}
              className="h-7 rounded-md border border-zinc-800 px-3 text-xs text-zinc-400 hover:text-zinc-200"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleBulkParse}
              className="h-7 rounded-md bg-zinc-100 px-3 text-xs font-semibold text-zinc-950 hover:bg-white"
            >
              Import Variables
            </button>
          </div>
        </div>
      )}

      {/* Add Single Secret Form */}
      <form
        onSubmit={handleAddSecret}
        className="border-b border-zinc-800 bg-zinc-950/40 p-4"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-4">
            <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-zinc-400">
              Key
            </label>
            <input
              type="text"
              value={newKey}
              onChange={(e) => setNewKey(e.target.value.toUpperCase())}
              placeholder="e.g. STRIPE_SECRET_KEY"
              className="h-9 w-full rounded-md border border-zinc-800 bg-[#09090b] px-3 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-zinc-600 focus:outline-none"
            />
          </div>

          <div className="sm:col-span-5">
            <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-zinc-400">
              Value
            </label>
            <input
              type="password"
              value={newVal}
              onChange={(e) => setNewVal(e.target.value)}
              placeholder="Secret value..."
              className="h-9 w-full rounded-md border border-zinc-800 bg-[#09090b] px-3 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-zinc-600 focus:outline-none"
            />
          </div>

          <div className="flex items-end sm:col-span-3">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-zinc-100 px-3 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Variable</span>
            </button>
          </div>
        </div>

        {/* Target Environment Scope Checkboxes */}
        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-zinc-400">
          <span className="text-[11px] uppercase tracking-wider text-zinc-500">
            Target Scopes:
          </span>
          {(["Production", "Preview", "Development"] as const).map((env) => {
            const active = selectedEnvs.includes(env);
            return (
              <button
                key={env}
                type="button"
                onClick={() => toggleEnv(env)}
                className={`rounded border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                  active
                    ? "border-zinc-600 bg-zinc-800 text-zinc-100"
                    : "border-zinc-800 bg-zinc-950 text-zinc-500 hover:text-zinc-300"
                }`}
              >
                {active ? "✓ " : ""}
                {env}
              </button>
            );
          })}
        </div>
      </form>

      {/* Secrets Key-Value Table */}
      <div className="divide-y divide-zinc-800/80">
        {secrets.length === 0 ? (
          <div className="py-10 text-center text-xs text-zinc-500">
            No environment variables configured yet.
          </div>
        ) : (
          secrets.map((secret) => {
            const isMissing = secret.value.startsWith("Not configured");
            const isEditing = editingKey === secret.key;
            return (
              <div
                key={secret.key}
                className="px-4 py-3 text-xs transition-colors hover:bg-[#18181b]/60"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-[200px] items-center gap-2.5">
                    <Lock
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isMissing ? "text-amber-400" : "text-emerald-500"
                      }`}
                    />
                    <span className="font-mono font-semibold text-zinc-100">
                      {secret.key}
                    </span>
                  </div>

                  {/* Masked Value (never shows raw secret after saving) */}
                  <div
                    className={`flex flex-1 items-center gap-2 font-mono text-xs ${
                      isMissing ? "text-amber-300" : "text-zinc-400"
                    }`}
                  >
                    <span className="truncate max-w-[260px]">
                      {isMissing ? secret.value : maskSecretDisplay(secret.value)}
                    </span>
                  </div>

                  {/* Environment Scopes */}
                  <div className="hidden items-center gap-1.5 md:flex">
                    {secret.environments.map((env) => (
                      <span
                        key={env}
                        className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400"
                      >
                        {env}
                      </span>
                    ))}
                  </div>

                  {/* Row Actions: Edit / Replace & Delete */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingKey(isEditing ? null : secret.key);
                        setEditingVal("");
                      }}
                      aria-label={`Edit ${secret.key}`}
                      className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-300 hover:border-zinc-700 hover:text-white"
                    >
                      <Pencil className="h-3 w-3" />
                      <span>{isMissing ? "Set Value" : "Replace"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(secret.key)}
                      aria-label={`Delete ${secret.key}`}
                      className="rounded p-1.5 text-zinc-400 hover:bg-red-500/10 hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Plain-language guide for app secrets */}
                {(secret.description || secret.where_to_get) && (
                  <div className="mt-2 ml-6 flex items-start gap-1.5 text-[11px] text-zinc-400">
                    <Info className="mt-0.5 h-3 w-3 shrink-0 text-zinc-500" />
                    <div>
                      {secret.description && <span>{secret.description} </span>}
                      {secret.where_to_get && (
                        <span className="text-zinc-500">
                          Where to get it: {secret.where_to_get}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Inline Edit / Replace Value Input */}
                {isEditing && (
                  <div className="mt-2.5 ml-6 flex flex-wrap items-center gap-2">
                    <input
                      type="password"
                      value={editingVal}
                      onChange={(e) => setEditingVal(e.target.value)}
                      placeholder={`Enter new value for ${secret.key}...`}
                      className="h-8 flex-1 min-w-[220px] rounded border border-zinc-700 bg-[#09090b] px-2.5 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-zinc-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleReplaceSecret(secret.key)}
                      className="h-8 rounded bg-zinc-100 px-3 text-xs font-semibold text-zinc-950 hover:bg-white"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingKey(null);
                        setEditingVal("");
                      }}
                      className="h-8 rounded border border-zinc-800 px-2.5 text-xs text-zinc-400 hover:text-zinc-200"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

