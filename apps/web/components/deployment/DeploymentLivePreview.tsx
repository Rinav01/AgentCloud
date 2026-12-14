"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ExternalLink,
  Globe,
  RefreshCw,
  ShieldAlert,
  ShieldBan,
} from "lucide-react";
import {
  deploymentsApi,
  type PreviewPreflightResult,
} from "@/lib/api/deploymentsApi";
import type { DeploymentState, Project } from "@/lib/api/types";

export const VIRTUAL_WIDTH = 1280;
export const VIRTUAL_HEIGHT = 800;
export const LOAD_TIMEOUT_MS = 10000;
export const CLIENT_PREFLIGHT_TTL_MS = 120_000;

interface CachedPreflightEntry {
  result: PreviewPreflightResult;
  expiresAt: number;
}

const clientPreflightCache = new Map<string, CachedPreflightEntry>();

export function clearClientPreflightCache(): void {
  clientPreflightCache.clear();
}

function getCachedPreflight(key: string): PreviewPreflightResult | null {
  const entry = clientPreflightCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    clientPreflightCache.delete(key);
    return null;
  }
  return entry.result;
}

function setCachedPreflight(
  key: string,
  result: PreviewPreflightResult
): void {
  if (clientPreflightCache.size >= 100) {
    const firstKey = clientPreflightCache.keys().next().value;
    if (firstKey) clientPreflightCache.delete(firstKey);
  }
  const ttlMs =
    result.status === "unknown" ? 20_000 : CLIENT_PREFLIGHT_TTL_MS;
  clientPreflightCache.set(key, {
    result,
    expiresAt: Date.now() + ttlMs,
  });
}

export type PreviewUrlValidation =
  | {
      isValid: true;
      href: string;
      displayHost: string;
      isSameOrigin: boolean;
    }
  | {
      isValid: false;
      href?: undefined;
      displayHost?: undefined;
      isSameOrigin: false;
      reason: "missing" | "invalid" | "unsafe-scheme" | "credentials";
    };

/**
 * Validates that a deployment URL uses http/https, contains no embedded
 * credentials, and is distinct from the host dashboard origin (preventing
 * recursive self-framing and same-origin sandbox bypass).
 */
export function validatePreviewUrl(
  rawUrl?: string | null,
  currentOrigin?: string | null
): PreviewUrlValidation {
  if (typeof rawUrl !== "string") {
    return { isValid: false, isSameOrigin: false, reason: "missing" };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { isValid: false, isSameOrigin: false, reason: "missing" };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { isValid: false, isSameOrigin: false, reason: "invalid" };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { isValid: false, isSameOrigin: false, reason: "unsafe-scheme" };
  }

  if (!parsed.hostname) {
    return { isValid: false, isSameOrigin: false, reason: "invalid" };
  }

  if (parsed.username || parsed.password) {
    return { isValid: false, isSameOrigin: false, reason: "credentials" };
  }

  const hostOrigin =
    currentOrigin !== undefined
      ? currentOrigin
      : typeof window !== "undefined"
        ? window.location.origin
        : null;

  const isSameOrigin = Boolean(hostOrigin && parsed.origin === hostOrigin);
  const displayHost =
    parsed.host + (parsed.pathname !== "/" ? parsed.pathname : "");

  return {
    isValid: true,
    href: parsed.toString(),
    displayHost,
    isSameOrigin,
  };
}

export interface DeploymentLivePreviewProps {
  projectId: string;
  deploymentId?: string;
  projectName: string;
  url?: string | null;
  status: Project["status"];
  state?: DeploymentState;
  updated?: string;
}

function PreviewShimmer({
  projectName,
  label,
}: {
  projectName: string;
  label: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="preview-shimmer"
      className="flex h-full w-full flex-col justify-between bg-[#0c0d12] p-4"
    >
      <span className="sr-only">
        Loading homepage preview for {projectName}
      </span>
      <div className="space-y-3 animate-pulse">
        <div className="flex items-center justify-between gap-3">
          <div className="h-3.5 w-28 rounded bg-[#1b1d26]" />
          <div className="flex gap-1.5">
            <div className="h-3.5 w-12 rounded bg-[#171922]" />
            <div className="h-3.5 w-12 rounded bg-[#171922]" />
          </div>
        </div>
        <div className="space-y-2 pt-3">
          <div className="h-5 w-3/4 rounded bg-[#1b1d26]" />
          <div className="h-3 w-1/2 rounded bg-[#161820]" />
        </div>
        <div className="grid grid-cols-3 gap-2.5 pt-2">
          <div className="h-16 rounded-md border border-[#1e2029] bg-[#14151b]" />
          <div className="h-16 rounded-md border border-[#1e2029] bg-[#14151b]" />
          <div className="h-16 rounded-md border border-[#1e2029] bg-[#14151b]" />
        </div>
      </div>
      <div className="flex items-center justify-between font-mono text-[10px] text-zinc-500">
        <span>{label}</span>
        <span className="tabular-nums">HTTPS</span>
      </div>
    </div>
  );
}

function ScaledIframeStage({
  projectName,
  href,
  onRetry,
}: {
  projectName: string;
  href: string;
  onRetry: () => void;
}) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(400);
  const [phase, setPhase] = useState<"loading" | "loaded" | "error">("loading");

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const updateWidth = () => {
      const nextWidth = el.getBoundingClientRect().width;
      if (nextWidth > 0) {
        setContainerWidth(nextWidth);
      }
    };

    const rafId =
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame(updateWidth)
        : 0;

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver((entries) => {
        const entryWidth = entries[0]?.contentRect?.width;
        if (entryWidth && entryWidth > 0) {
          setContainerWidth(entryWidth);
        } else {
          updateWidth();
        }
      });
      observer.observe(el);
    }

    return () => {
      if (rafId && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
      }
      observer?.disconnect();
    };
  }, []);

  useEffect(() => {
    if (phase !== "loading") return;
    const timer = setTimeout(() => {
      setPhase("error");
    }, LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [phase]);

  useEffect(() => {
    const node = iframeRef.current;
    if (!node || phase === "error") return;
    const handleIframeError = () => setPhase("error");
    node.addEventListener("error", handleIframeError);
    return () => node.removeEventListener("error", handleIframeError);
  }, [phase]);

  const scale =
    containerWidth > 0 ? containerWidth / VIRTUAL_WIDTH : 400 / VIRTUAL_WIDTH;

  return (
    <div
      ref={stageRef}
      data-testid="deployment-preview-stage"
      className="relative aspect-[16/10] w-full overflow-hidden bg-[#09090b]"
    >
      {phase !== "error" ? (
        <>
          {/*
            Security posture: untrusted user deployments run in an isolated
            sandboxed iframe. allow-same-origin is paired strictly with our
            !isSameOrigin guard so cross-origin app scripts work without
            accessing the AgentCloud origin. Forms, popups, top-navigation,
            modals, downloads, pointer-lock, and referrer leakage are disabled.
          */}
          <iframe
            ref={iframeRef}
            title={`Live homepage preview of ${projectName}`}
            src={href}
            sandbox="allow-scripts allow-same-origin"
            referrerPolicy="no-referrer"
            loading="lazy"
            tabIndex={-1}
            allow="camera 'none'; microphone 'none'; geolocation 'none'; payment 'none'; usb 'none'"
            onLoad={() => setPhase("loaded")}
            onError={() => setPhase("error")}
            className={`pointer-events-none block border-0 bg-white transition-opacity duration-200 ${
              phase === "loaded" ? "opacity-100" : "opacity-0"
            }`}
            style={{
              width: `${VIRTUAL_WIDTH}px`,
              height: `${VIRTUAL_HEIGHT}px`,
              transform: `scale(${scale})`,
              transformOrigin: "top left",
            }}
          />

          {phase === "loading" && (
            <div className="absolute inset-0">
              <PreviewShimmer
                projectName={projectName}
                label="Loading 1280×800 viewport..."
              />
            </div>
          )}
        </>
      ) : (
        <div
          data-testid="preview-fallback"
          className="flex h-full w-full flex-col items-center justify-center gap-3 px-5 text-center"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#24262f] bg-[#14151b] text-zinc-400">
            <ShieldAlert className="h-4 w-4" />
          </div>
          <div className="space-y-1">
            <p className="text-xs font-medium text-zinc-200">
              Embedded preview could not load
            </p>
            <p className="max-w-[280px] text-[11px] leading-relaxed text-zinc-400">
              The application timed out or failed to render inside the preview
              frame.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#24262f] bg-[#14151b] px-2.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-[#3b3e4c] hover:text-white cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Retry Preview</span>
            </button>
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-indigo-400/30 bg-indigo-500/15 px-2.5 text-[11px] font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25"
            >
              <span>Open in New Tab</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

function EmbeddablePreview({
  deploymentId,
  cacheKey,
  projectName,
  href,
  forceRefresh,
  onRecheck,
}: {
  deploymentId: string;
  cacheKey: string;
  projectName: string;
  href: string;
  forceRefresh: boolean;
  onRecheck: () => void;
}) {
  const initialCached = !forceRefresh ? getCachedPreflight(cacheKey) : null;
  const [preflight, setPreflight] = useState<{
    status: "checking" | "ready" | "error";
    result: PreviewPreflightResult | null;
    errorDetail?: string;
  }>(() =>
    initialCached
      ? { status: "ready", result: initialCached }
      : { status: "checking", result: null }
  );

  useEffect(() => {
    if (initialCached) return;
    let cancelled = false;

    deploymentsApi
      .getPreviewPreflight(deploymentId, { refresh: forceRefresh })
      .then((res) => {
        if (cancelled) return;
        setCachedPreflight(cacheKey, res);
        setPreflight({ status: "ready", result: res });
      })
      .catch(() => {
        if (cancelled) return;
        setPreflight({
          status: "error",
          result: null,
          errorDetail:
            "Could not verify whether this deployment allows embedded previews.",
        });
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, deploymentId, forceRefresh, initialCached]);

  if (preflight.status === "checking") {
    return (
      <>
        <div className="aspect-[16/10] w-full overflow-hidden bg-[#09090b]">
          <PreviewShimmer
            projectName={projectName}
            label="Verifying preview embedding policy..."
          />
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-[#1e2029] bg-[#0e0f13] px-3 py-1.5 text-[11px] text-zinc-500">
          <span className="truncate">Checking response headers...</span>
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] text-zinc-300 transition-colors hover:text-white"
          >
            <span>Open in new tab</span>
            <ExternalLink className="h-2.5 w-2.5" />
          </a>
        </div>
      </>
    );
  }

  const res = preflight.result;
  if (res && res.status === "allowed" && res.embeddable) {
    const iframeSrc = res.final_url || href;
    return (
      <>
        <ScaledIframeStage
          projectName={projectName}
          href={iframeSrc}
          onRetry={onRecheck}
        />
        <div className="flex items-center justify-between gap-2 border-t border-[#1e2029] bg-[#0e0f13] px-3 py-1.5 text-[11px] text-zinc-500">
          <span className="truncate tabular-nums">
            1280×800 live preview · Sandboxed cross-origin frame
          </span>
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] text-zinc-300 transition-colors hover:text-white"
          >
            <span>Open in new tab</span>
            <ExternalLink className="h-2.5 w-2.5" />
          </a>
        </div>
      </>
    );
  }

  if (res && res.status === "blocked") {
    const restrictionLabel = res.x_frame_options
      ? `X-Frame-Options: ${res.x_frame_options}`
      : res.frame_ancestors
        ? `CSP frame-ancestors: ${res.frame_ancestors}`
        : "Embedding Blocked";

    return (
      <>
        <div
          data-testid="preview-blocked"
          className="flex aspect-[16/10] w-full flex-col items-center justify-center gap-3 bg-[#09090b] px-5 text-center"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-amber-500/25 bg-amber-500/10 text-amber-300">
            <ShieldBan className="h-4 w-4" />
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-zinc-100">
              Embedded preview blocked by application policy
            </p>
            <p className="max-w-[300px] text-[11px] leading-relaxed text-zinc-400">
              {res.detail ||
                "The deployed application does not permit embedded previews in an iframe."}
            </p>
            <span className="inline-block max-w-full truncate rounded border border-[#24262f] bg-[#14151b] px-2 py-0.5 font-mono text-[10px] text-amber-200/90">
              {restrictionLabel}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-indigo-400/30 bg-indigo-500/15 px-3 text-[11px] font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25"
            >
              <span>Open in New Tab</span>
              <ExternalLink className="h-3 w-3" />
            </a>
            <button
              type="button"
              onClick={onRecheck}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#24262f] bg-[#14151b] px-2.5 text-[11px] font-medium text-zinc-300 transition-colors hover:border-[#3b3e4c] hover:text-white cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Recheck</span>
            </button>
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-[#1e2029] bg-[#0e0f13] px-3 py-1.5 text-[11px] text-zinc-500">
          <span className="truncate">
            Security policy respected · Launch externally
          </span>
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] text-zinc-300 transition-colors hover:text-white"
          >
            <span>Open in new tab</span>
            <ExternalLink className="h-2.5 w-2.5" />
          </a>
        </div>
      </>
    );
  }

  // Graceful fallback for status === "unknown" or preflight request error
  return (
    <>
      <div
        data-testid="preview-fallback"
        className="flex aspect-[16/10] w-full flex-col items-center justify-center gap-3 bg-[#09090b] px-5 text-center"
      >
        <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#24262f] bg-[#14151b] text-zinc-400">
          <ShieldAlert className="h-4 w-4" />
        </div>
        <div className="space-y-1">
          <p className="text-xs font-medium text-zinc-200">
            Preview status could not be verified
          </p>
          <p className="max-w-[290px] text-[11px] leading-relaxed text-zinc-400">
            {res?.detail ||
              preflight.errorDetail ||
              "Unable to verify embedding headers for this deployment right now."}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={onRecheck}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#24262f] bg-[#14151b] px-2.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-[#3b3e4c] hover:text-white cursor-pointer"
          >
            <RefreshCw className="h-3 w-3" />
            <span>Retry Check</span>
          </button>
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-indigo-400/30 bg-indigo-500/15 px-2.5 text-[11px] font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25"
          >
            <span>Open in New Tab</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-[#1e2029] bg-[#0e0f13] px-3 py-1.5 text-[11px] text-zinc-500">
        <span className="truncate">
          Embedding unverified · Open app directly to inspect
        </span>
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] text-zinc-300 transition-colors hover:text-white"
        >
          <span>Open in new tab</span>
          <ExternalLink className="h-2.5 w-2.5" />
        </a>
      </div>
    </>
  );
}

export default function DeploymentLivePreview({
  projectId,
  deploymentId,
  projectName,
  url,
  status,
  state,
  updated,
}: DeploymentLivePreviewProps) {
  const validated = useMemo(() => validatePreviewUrl(url), [url]);
  const effectiveDeploymentId = deploymentId || "";
  const activeCacheKey = validated.isValid
    ? `${effectiveDeploymentId}:${validated.href}:${updated ?? ""}`
    : `${effectiveDeploymentId}:none`;

  const [reloadState, setReloadState] = useState<{ key: string; count: number }>({
    key: "",
    count: 0,
  });

  const reloadCount =
    reloadState.key === activeCacheKey ? reloadState.count : 0;

  const triggerReload = () => {
    setReloadState((prev) => ({
      key: activeCacheKey,
      count: prev.key === activeCacheKey ? prev.count + 1 : 1,
    }));
  };

  const isUrlEligible =
    status === "Deployed" && validated.isValid && !validated.isSameOrigin;

  const displayAddress = validated.isValid
    ? validated.displayHost
    : "No live URL";

  return (
    <div
      data-testid="deployment-live-preview"
      className="overflow-hidden rounded-lg border border-[#24262f] bg-[#0b0c10]"
    >
      {/* Browser-style Chrome Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-[#1e2029] bg-[#14151b] px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div className="flex shrink-0 items-center gap-1" aria-hidden="true">
            <span className="h-2 w-2 rounded-full bg-zinc-700/80" />
            <span className="h-2 w-2 rounded-full bg-zinc-700/80" />
            <span className="h-2 w-2 rounded-full bg-zinc-700/80" />
          </div>
          <div
            title={validated.isValid ? validated.href : displayAddress}
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded border border-[#24262f] bg-[#0b0c10] px-2 py-0.5 font-mono text-[11px] text-zinc-300"
          >
            <Globe className="h-3 w-3 shrink-0 text-zinc-500" />
            <span className="truncate">{displayAddress}</span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isUrlEligible && effectiveDeploymentId && (
            <button
              type="button"
              onClick={triggerReload}
              aria-label="Reload preview"
              title="Reload preview"
              className="flex h-6 w-6 items-center justify-center rounded border border-[#24262f] bg-[#0b0c10] text-zinc-400 transition-colors hover:border-[#3b3e4c] hover:text-white cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" />
            </button>
          )}
          {validated.isValid && (
            <a
              href={validated.href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open deployment in new tab"
              title="Open in new tab"
              className="flex h-6 w-6 items-center justify-center rounded border border-[#24262f] bg-[#0b0c10] text-zinc-400 transition-colors hover:border-[#3b3e4c] hover:text-white"
            >
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      </div>

      {/* Preflight-Gated Preview Viewport or Graceful Fallback */}
      {isUrlEligible ? (
        effectiveDeploymentId ? (
          <EmbeddablePreview
            key={`${projectId}:${activeCacheKey}:${reloadCount}`}
            deploymentId={effectiveDeploymentId}
            cacheKey={activeCacheKey}
            projectName={projectName}
            href={validated.href}
            forceRefresh={reloadCount > 0}
            onRecheck={triggerReload}
          />
        ) : (
          <div
            data-testid="preview-fallback"
            className="flex aspect-[16/10] w-full flex-col items-center justify-center gap-2.5 bg-[#09090b] px-5 text-center"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#24262f] bg-[#14151b] text-zinc-400">
              <ShieldAlert className="h-4 w-4" />
            </div>
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-zinc-200">
                Preview verification unavailable
              </p>
              <p className="max-w-[280px] text-[11px] leading-relaxed text-zinc-400">
                Missing deployment identifier to verify embedding policy.
              </p>
              <a
                href={validated.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-indigo-400/30 bg-indigo-500/15 px-2.5 text-[11px] font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25"
              >
                <span>Open in New Tab</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        )
      ) : (
        <div
          data-testid="preview-unavailable"
          className="flex aspect-[16/10] w-full flex-col items-center justify-center gap-2.5 bg-[#09090b] px-5 text-center"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#24262f] bg-[#14151b] text-zinc-400">
            <Globe className="h-4 w-4" />
          </div>
          {status !== "Deployed" ? (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-zinc-200">
                Live homepage preview becomes available once this deployment is
                live.
              </p>
              <span className="inline-block rounded-full border border-[#24262f] bg-[#14151b] px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-zinc-400">
                {String(state || status).replace(/_/g, " ")}
              </span>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-xs font-medium text-zinc-200">
                Preview unavailable for this deployment URL.
              </p>
              {validated.isValid && (
                <a
                  href={validated.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-indigo-400/30 bg-indigo-500/15 px-2.5 text-[11px] font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25"
                >
                  <span>Open in New Tab</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
