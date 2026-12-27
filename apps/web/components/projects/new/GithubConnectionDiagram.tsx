"use client";

import { motion } from "motion/react";
import { FolderGit2, KeyRound, ShieldCheck } from "lucide-react";
import { useMotionEngine } from "@/lib/motion-engine";

export type GithubConnectionPhase = "connecting" | "connected" | "explain";

const NODES = [
  {
    icon: FolderGit2,
    title: "Your GitHub",
    body: "You choose which repositories AgentCloud may see.",
  },
  {
    icon: KeyRound,
    title: "A short-lived key",
    body: "GitHub issues a key that expires within an hour. No password is stored.",
  },
  {
    icon: ShieldCheck,
    title: "AgentCloud",
    body: "Uses that key to fetch the repositories you chose, so it can build and test them.",
  },
] as const;

/**
 * How the GitHub connection works, in plain words.
 * "connecting" animates while the connection is being made (feedback for the click);
 * "connected" shows the finished link; "explain" is the static version behind a link.
 */
export default function GithubConnectionDiagram({ phase }: { phase: GithubConnectionPhase }) {
  const { reducedMotion } = useMotionEngine();
  const animate = phase === "connecting" && !reducedMotion;
  const wireColor = phase === "connected" ? "#34d399" : phase === "connecting" ? "#818cf8" : "#3f3f46";

  return (
    <div
      data-testid="github-connection-diagram"
      data-phase={phase}
      className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto_1fr_auto_1fr] sm:items-center"
    >
      {NODES.map((node, idx) => {
        const Icon = node.icon;
        const lit = phase === "connected" || (phase === "connecting" && idx === 0);
        return (
          <div key={node.title} className="contents">
            <div className="flex items-start gap-2.5 rounded-lg border border-zinc-800 bg-canvas p-3">
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border ${
                  lit ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" : "border-zinc-700 bg-zinc-900 text-zinc-300"
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-zinc-100">{node.title}</div>
                <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">{node.body}</p>
              </div>
            </div>
            {idx < NODES.length - 1 && (
              <svg aria-hidden="true" viewBox="0 0 40 8" className="hidden h-2 w-10 sm:block" fill="none">
                <line x1="0" y1="4" x2="40" y2="4" stroke={wireColor} strokeWidth="2" strokeOpacity="0.5" />
                {animate && (
                  <motion.line
                    x1="0"
                    y1="4"
                    x2="40"
                    y2="4"
                    stroke={wireColor}
                    strokeWidth="2"
                    strokeDasharray="6 6"
                    animate={{ strokeDashoffset: [24, 0] }}
                    transition={{ duration: 0.9, repeat: Infinity, ease: "linear" }}
                  />
                )}
              </svg>
            )}
          </div>
        );
      })}
    </div>
  );
}
