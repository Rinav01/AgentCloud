import AgentCloudLogo from "@/components/ui/AgentCloudLogo";

interface BrandedLoaderProps {
  message?: string;
  hint?: string;
  /** "screen" fills the viewport; "inline" fits inside a container. */
  variant?: "screen" | "inline";
}

/**
 * AgentCloud branded loading state: animated logo with an accessible status message.
 * Used by route-level loading.tsx files and Suspense fallbacks.
 */
export default function BrandedLoader({
  message = "Loading…",
  hint,
  variant = "screen",
}: BrandedLoaderProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={`flex flex-col items-center justify-center gap-4 bg-[#09090b] text-center ${
        variant === "screen" ? "min-h-screen" : "min-h-[320px] py-16"
      }`}
    >
      <AgentCloudLogo size={variant === "screen" ? 96 : 64} animation="loading" />
      <div className="space-y-1">
        <p className="font-mono text-xs uppercase tracking-[0.24em] text-zinc-300">{message}</p>
        {hint && <p className="text-xs text-zinc-500">{hint}</p>}
      </div>
      <div className="h-1 w-40 overflow-hidden rounded-full bg-zinc-800">
        <div className="h-full w-full -translate-x-full animate-shimmer-wave bg-indigo-400/70" />
      </div>
    </div>
  );
}
