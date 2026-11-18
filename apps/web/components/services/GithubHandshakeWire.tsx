'use client';

import React, { useState } from 'react';
import {
  CheckCircle2,
  GitBranch,
  Globe,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Unlink,
} from 'lucide-react';
import {
  DEMO_REPOS,
  emitServicePacket,
  type DemoRepoItem,
} from '@/lib/services/serviceSimStore';
import { hasAuthToken } from '@/lib/api/client';
import { servicesApi } from '@/lib/api/servicesApi';

export interface GithubHandshakeWireProps {
  connected?: boolean;
  onToggleConnect?: (next: boolean) => void;
  onConnect?: () => void;
  onDisconnect?: () => void;
  githubLogin?: string | null;
  installationId?: number | null;
  selectedRepoUrl?: string;
  onSelectRepo?: (repo: DemoRepoItem) => void;
  compact?: boolean;
}

export function GithubHandshakeWire({
  connected: controlledConnected,
  onToggleConnect,
  onConnect,
  onDisconnect,
  githubLogin,
  installationId,
  selectedRepoUrl,
  onSelectRepo,
  compact = false,
}: GithubHandshakeWireProps) {
  const [internalConnected, setInternalConnected] = useState(true);
  const [exchanging, setExchanging] = useState(false);
  const [selectedId, setSelectedId] = useState<number>(DEMO_REPOS[0].id);
  const [repos, setRepos] = useState<DemoRepoItem[]>(DEMO_REPOS);
  const [tokenExpiry, setTokenExpiry] = useState<string>('TTL 58m');

  const isConnected = controlledConnected ?? internalConnected;

  React.useEffect(() => {
    if (!hasAuthToken()) {
      return;
    }

    let cancelled = false;
    servicesApi
      .listGithubRepositories()
      .then((liveRepos) => {
        if (!cancelled && Array.isArray(liveRepos) && liveRepos.length > 0) {
          setRepos(liveRepos);
        }
      })
      .catch(() => {
        // Fallback to DEMO_REPOS when not authenticated with live GitHub App
      });

    servicesApi
      .getGithubTokenStatus()
      .then((tok) => {
        if (!cancelled && tok?.expires_at) {
          setTokenExpiry(`exp ${new Date(tok.expires_at).toLocaleTimeString()}`);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, []);

  const handleToggle = () => {
    if (!isConnected) {
      if (onConnect) {
        onConnect();
        return;
      }
      window.location.href = '/github/install';
      return;
    }
    if (onDisconnect) {
      onDisconnect();
      return;
    }
    setExchanging(true);
    const next = !isConnected;
    emitServicePacket(
      ['web', 'api', 'github', 'api', 'web'],
      'github',
      'Revoke Installation Session'
    );
    setTimeout(() => {
      setExchanging(false);
      setInternalConnected(next);
      onToggleConnect?.(next);
    }, 420);
  };

  const handlePickRepo = (repo: DemoRepoItem) => {
    setSelectedId(repo.id);
    emitServicePacket(
      ['web', 'api', 'github', 'api', 'web'],
      'github',
      `Selected ${repo.full_name} (${repo.default_branch})`
    );
    onSelectRepo?.(repo);
  };

  return (
    <div className="space-y-5">
      {/* Handshake Wire Card */}
      <div className="rounded-md border border-zinc-800 bg-[#121215] p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-xl">
            <div className="inline-flex items-center gap-2 rounded border border-zinc-800 bg-[#09090b] px-2.5 py-1 text-[11px] font-mono uppercase tracking-wider text-zinc-300">
              <KeyRound className="h-3.5 w-3.5 text-emerald-400" />
              Service 01 · GitHub App Authentication
            </div>
            <h3 className="text-lg font-semibold text-zinc-100 tracking-tight">
              Short-Lived RS256 JWT &rarr; Scoped Installation Token Handshake
            </h3>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Instead of long-lived personal access tokens, AgentCloud signs a 60-second RS256 JWT with its GitHub App private key and exchanges it for an installation token scoped strictly to your selected repositories.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleToggle}
              disabled={exchanging}
              className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-mono font-medium transition-colors cursor-pointer ${
                isConnected
                  ? 'border border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800'
                  : 'bg-zinc-100 text-zinc-950 hover:bg-white'
              }`}
            >
              {exchanging ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                  Negotiating JWT...
                </>
              ) : isConnected ? (
                <>
                  <Unlink className="h-3.5 w-3.5 text-zinc-400" />
                  Simulate Disconnect
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5 text-zinc-900" />
                  Connect GitHub App
                </>
              )}
            </button>
          </div>
        </div>

        {/* Animated 3-Node Handshake Wire (Ported from .handshake in demo HTML) */}
        <div className="mt-6 rounded-md border border-zinc-800/90 bg-[#09090b] p-5">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 max-w-3xl mx-auto">
            {/* Node 1: GitHub App */}
            <div className="flex items-center gap-3">
              <div
                className={`flex h-12 w-12 items-center justify-center rounded-xl border transition-colors ${
                  isConnected
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                }`}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <circle cx="6" cy="6" r="2.5" />
                  <circle cx="18" cy="6" r="2.5" />
                  <circle cx="6" cy="18" r="2.5" />
                  <path d="M6 8.5v7M18 8.5c0 4-3 5-9 5" />
                </svg>
              </div>
              <div>
                <div className="text-xs font-semibold text-zinc-100">GitHub App</div>
                <div className="text-[11px] font-mono text-zinc-500">App ID #98412 · RS256</div>
              </div>
            </div>

            {/* Wire 1 */}
            <div className="relative flex-1 w-full sm:w-auto h-0.5 my-2 sm:my-0">
              <div
                className={`w-full h-full transition-colors ${
                  isConnected
                    ? 'bg-emerald-500/80'
                    : 'border-t-2 border-dashed border-zinc-700'
                }`}
              />
              <span
                className={`absolute -top-1 h-2.5 w-2.5 rounded-full animate-service-wire ${
                  isConnected
                    ? 'bg-emerald-400 shadow-[0_0_10px_#10b981]'
                    : 'bg-indigo-400 shadow-[0_0_8px_#6366f1]'
                }`}
              />
            </div>

            {/* Node 2: Installation Token / JWT */}
            <div className="flex items-center gap-3">
              <div
                className={`flex h-12 w-12 items-center justify-center rounded-xl border font-mono text-xs font-bold transition-colors ${
                  isConnected
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                    : 'border-indigo-500/30 bg-indigo-500/10 text-indigo-400'
                }`}
              >
                {isConnected ? <CheckCircle2 className="h-5 w-5" /> : 'JWT'}
              </div>
              <div>
                <div className="text-xs font-semibold text-zinc-100">
                  {isConnected ? 'Installation Token' : 'Signed Bearer JWT'}
                </div>
                <div className="text-[11px] font-mono text-zinc-500">
                  {isConnected
                    ? `${githubLogin ? `@${githubLogin} · ` : ''}ghs_9f8a...31c0 · ${tokenExpiry}`
                    : 'Awaiting exchange...'}
                </div>
              </div>
            </div>

            {/* Wire 2 */}
            <div className="relative flex-1 w-full sm:w-auto h-0.5 my-2 sm:my-0">
              <div
                className={`w-full h-full transition-colors ${
                  isConnected
                    ? 'bg-emerald-500/80'
                    : 'border-t-2 border-dashed border-zinc-700'
                }`}
              />
              <span
                className={`absolute -top-1 h-2.5 w-2.5 rounded-full animate-service-wire ${
                  isConnected
                    ? 'bg-emerald-400 shadow-[0_0_10px_#10b981]'
                    : 'bg-indigo-400 shadow-[0_0_8px_#6366f1]'
                }`}
                style={{ animationDelay: '0.4s' }}
              />
            </div>

            {/* Node 3: AgentCloud Sandbox */}
            <div className="flex items-center gap-3">
              <div
                className={`flex h-12 w-12 items-center justify-center rounded-xl border transition-colors ${
                  isConnected
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                }`}
              >
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <div className="text-xs font-semibold text-zinc-100">AgentCloud</div>
                <div className="text-[11px] font-mono text-zinc-500">
                  {isConnected ? 'Read-Only Clone Ready' : 'Standby'}
                </div>
              </div>
            </div>
          </div>

          {/* Token Metadata Footer Strip */}
          <div className="mt-5 pt-4 border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-3 text-[11px] font-mono text-zinc-400">
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  isConnected ? 'bg-emerald-400' : 'bg-indigo-400'
                }`}
              />
              <span>
                Status:{' '}
                <strong className="text-zinc-200">
                  {isConnected
                    ? 'INSTALLATION_ACTIVE (contents:read, metadata:read)'
                    : 'HANDSHAKE_PENDING'}
                </strong>
              </span>
            </div>
            <div>
              Endpoint:{' '}
              <code className="text-zinc-300">
                GET /github/token · GET /github/repositories
              </code>
            </div>
          </div>
        </div>
      </div>

      {/* Connected Repository Picker Grid */}
      {!compact && isConnected && (
        <div className="rounded-md border border-zinc-800 bg-[#121215] p-6">
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h4 className="text-sm font-semibold text-zinc-100">
                Authorized Installation Repositories
              </h4>
              <p className="text-xs text-zinc-400">
                Select a repository from the active installation to bind to the Scanner &amp; Sandbox pipeline.
              </p>
            </div>
            <span className="rounded border border-zinc-800 bg-[#09090b] px-2.5 py-1 text-[11px] font-mono text-zinc-300">
              {repos.length} repositories accessible
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {repos.map((repo) => {
              const isSelected =
                selectedRepoUrl === repo.html_url ||
                (!selectedRepoUrl && selectedId === repo.id);

              return (
                <div
                  key={repo.id}
                  onClick={() => handlePickRepo(repo)}
                  className={`rounded-md border p-4 transition-all cursor-pointer flex flex-col justify-between ${
                    isSelected
                      ? 'border-emerald-500/60 bg-emerald-500/[0.05]'
                      : 'border-zinc-800 bg-[#09090b] hover:border-zinc-700'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2 font-mono text-xs font-semibold text-zinc-100 truncate">
                        {repo.private ? (
                          <Lock className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                        ) : (
                          <Globe className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                        )}
                        <span className="truncate">{repo.full_name}</span>
                      </div>
                      <span className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] font-mono text-zinc-400">
                        <GitBranch className="h-2.5 w-2.5" />
                        {repo.default_branch}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400 line-clamp-2 mb-3">
                      {repo.description}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-zinc-800/80 text-[11px] font-mono">
                    <span className="text-zinc-400">{repo.language}</span>
                    <span
                      className={
                        isSelected ? 'text-emerald-400 font-semibold' : 'text-zinc-500'
                      }
                    >
                      {isSelected ? '● Bound to Pipeline' : 'Select Repo →'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

