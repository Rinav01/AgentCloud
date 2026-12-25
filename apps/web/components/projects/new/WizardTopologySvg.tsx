"use client";

import React from "react";
import { motion } from "motion/react";
import { CheckCircle2, GitBranch, Layers, ShieldCheck } from "lucide-react";
import { useMotionEngine } from "@/lib/motion-engine";

export interface WizardTopologySvgProps {
  step: 1 | 2 | 3 | 4;
  archMode: "MONO" | "DUAL";
  targetRepo?: string;
  targetFrontendRepo?: string;
  branch: string;
  frontendBranch: string;
  /** The stack is always auto-detected now; kept optional for the diagram label. */
  frameworkPreset?: string;
  requireManualGate: boolean;
  onJumpStep?: (step: 1 | 2 | 3 | 4) => void;
  canAdvanceFromStep1?: boolean;
}

export default function WizardTopologySvg({
  step,
  archMode,
  targetRepo,
  targetFrontendRepo,
  branch,
  frontendBranch,
  frameworkPreset = "AUTO",
  requireManualGate,
  onJumpStep,
  canAdvanceFromStep1 = false,
}: WizardTopologySvgProps) {
  const { reducedMotion: prefersReduced } = useMotionEngine();

  const shortRepo = (slug?: string, fallback = "Select repo") => {
    if (!slug) return fallback;
    const clean = slug.replace(/^https?:\/\/github\.com\//, "");
    const name = clean.includes("/") ? clean.split("/")[1] : clean;
    return name.slice(0, 13);
  };

  const presetLabel: Record<string, string> = {
    AUTO: "AUTO-DETECT",
    FASTAPI: "FASTAPI",
    NEXTJS: "NEXT.JS",
    DOCKER: "DOCKERFILE",
  };

  return (
    <aside
      data-testid="wizard-topology-blueprint"
      className="rounded-2xl border border-zinc-800 bg-surface p-4 sm:p-5 shadow-xl"
    >
      <div className="flex items-center justify-between border-b border-zinc-800/80 pb-3">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-200">
            Live Deployment Blueprint
          </span>
        </div>
        <span className="rounded border border-zinc-800 bg-canvas px-2 py-0.5 font-mono text-[10px] text-zinc-400">
          {archMode === "DUAL" ? "Dual-Repo Bridge" : "Single / Monorepo"}
        </span>
      </div>

      {/* Animated SVG Architecture Blueprint */}
      <div className="mt-3 overflow-hidden rounded-xl border border-zinc-800/90 bg-canvas p-2">
        <svg
          viewBox="0 0 340 186"
          className="h-auto w-full select-none"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          role="img"
          aria-label={`Live ${archMode === "DUAL" ? "dual repository" : "monorepo"} deployment topology`}
        >
          <defs>
            <linearGradient id="wizBlue" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#60a5fa" stopOpacity="0.2" />
              <stop offset="60%" stopColor="#60a5fa" stopOpacity="1" />
              <stop offset="100%" stopColor="#818cf8" stopOpacity="0.95" />
            </linearGradient>
            <linearGradient id="wizEmerald" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#818cf8" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#34d399" stopOpacity="1" />
            </linearGradient>
          </defs>

          {/* Subtle Grid */}
          <g stroke="#1e1e26" strokeWidth="0.7" strokeDasharray="3 5" opacity="0.7">
            <line x1="0" y1="48" x2="340" y2="48" />
            <line x1="0" y1="93" x2="340" y2="93" />
            <line x1="0" y1="138" x2="340" y2="138" />
          </g>

          {archMode === "MONO" ? (
            <g>
              {/* Single Repo -> Sandbox -> Gate -> Live */}
              <path d="M 84 93 H 286" stroke="#27272a" strokeWidth="2" />
              {targetRepo && (
                <motion.path
                  d="M 84 93 H 182"
                  stroke="url(#wizBlue)"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  initial={prefersReduced ? false : { pathLength: 0.2 }}
                  animate={
                    prefersReduced
                      ? { pathLength: 1 }
                      : { pathLength: [0, 1], opacity: [0.4, 1, 0.4] }
                  }
                  transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
                />
              )}
              <motion.path
                d="M 182 93 H 286"
                stroke="url(#wizEmerald)"
                strokeWidth="2.2"
                strokeDasharray="5 4"
                animate={prefersReduced ? {} : { strokeDashoffset: [18, 0] }}
                transition={{ duration: 1.3, repeat: Infinity, ease: "linear" }}
              />

              {/* Repo Source Box */}
              <g transform="translate(50, 93)">
                <rect
                  x="-38"
                  y="-22"
                  width="76"
                  height="44"
                  rx="9"
                  fill="#111216"
                  stroke={targetRepo ? "#34d399" : "#3f3f46"}
                  strokeWidth="1.5"
                />
                <text
                  x="0"
                  y="-3"
                  textAnchor="middle"
                  fill="#fafafa"
                  fontSize="8"
                  fontWeight="bold"
                  fontFamily="monospace"
                >
                  {shortRepo(targetRepo, "SOURCE")}
                </text>
                <text
                  x="0"
                  y="9"
                  textAnchor="middle"
                  fill={targetRepo ? "#34d399" : "#71717a"}
                  fontSize="7.5"
                  fontFamily="monospace"
                >
                  {branch || "main"}
                </text>
              </g>
            </g>
          ) : (
            <g>
              {/* Dual Repo: Backend (y=52) + Frontend (y=134) -> Unified Sandbox (164, 93) */}
              <path
                d="M 86 52 C 118 52, 124 93, 148 93 M 86 134 C 118 134, 124 93, 148 93 M 196 93 H 286"
                stroke="#27272a"
                strokeWidth="1.9"
              />
              {targetRepo && (
                <motion.path
                  d="M 86 52 C 118 52, 124 93, 148 93"
                  stroke="#60a5fa"
                  strokeWidth="2.2"
                  initial={prefersReduced ? false : { pathLength: 0.2 }}
                  animate={
                    prefersReduced
                      ? { pathLength: 1 }
                      : { pathLength: [0, 1], opacity: [0.35, 1, 0.35] }
                  }
                  transition={{ duration: 2.1, repeat: Infinity }}
                />
              )}
              {targetFrontendRepo && (
                <motion.path
                  d="M 86 134 C 118 134, 124 93, 148 93"
                  stroke="#818cf8"
                  strokeWidth="2.2"
                  initial={prefersReduced ? false : { pathLength: 0.2 }}
                  animate={
                    prefersReduced
                      ? { pathLength: 1 }
                      : { pathLength: [0, 1], opacity: [0.35, 1, 0.35] }
                  }
                  transition={{ duration: 2.1, delay: 0.35, repeat: Infinity }}
                />
              )}
              <motion.path
                d="M 196 93 H 286"
                stroke="url(#wizEmerald)"
                strokeWidth="2.2"
                strokeDasharray="5 4"
                animate={prefersReduced ? {} : { strokeDashoffset: [18, 0] }}
                transition={{ duration: 1.3, repeat: Infinity, ease: "linear" }}
              />

              {/* Backend Repo Node */}
              <g transform="translate(50, 52)">
                <rect
                  x="-38"
                  y="-19"
                  width="76"
                  height="38"
                  rx="8"
                  fill="#111216"
                  stroke={targetRepo ? "#60a5fa" : "#3f3f46"}
                  strokeWidth="1.4"
                />
                <text x="0" y="-2" textAnchor="middle" fill="#fafafa" fontSize="7.8" fontWeight="bold" fontFamily="monospace">
                  {shortRepo(targetRepo, "BACKEND")}
                </text>
                <text x="0" y="9" textAnchor="middle" fill="#60a5fa" fontSize="7" fontFamily="monospace">
                  API · {branch}
                </text>
              </g>

              {/* Frontend Repo Node */}
              <g transform="translate(50, 134)">
                <rect
                  x="-38"
                  y="-19"
                  width="76"
                  height="38"
                  rx="8"
                  fill="#111216"
                  stroke={targetFrontendRepo ? "#818cf8" : "#3f3f46"}
                  strokeWidth="1.4"
                />
                <text x="0" y="-2" textAnchor="middle" fill="#fafafa" fontSize="7.8" fontWeight="bold" fontFamily="monospace">
                  {shortRepo(targetFrontendRepo, "FRONTEND")}
                </text>
                <text x="0" y="9" textAnchor="middle" fill="#a5b4fc" fontSize="7" fontFamily="monospace">
                  UI · {frontendBranch}
                </text>
              </g>
            </g>
          )}

          {/* Center Sandbox + Runtime Preset Enclave */}
          <g transform="translate(172, 93)">
            <rect
              x="-30"
              y="-26"
              width="60"
              height="52"
              rx="10"
              fill="#12131a"
              stroke={step === 3 ? "#60a5fa" : "#52525b"}
              strokeWidth="1.6"
            />
            <text x="0" y="-4" textAnchor="middle" fill="#fafafa" fontSize="8" fontWeight="bold" fontFamily="monospace">
              {presetLabel[frameworkPreset] || "AUTO-DETECT"}
            </text>
            <text x="0" y="8" textAnchor="middle" fill="#60a5fa" fontSize="7" fontFamily="monospace">
              512MB SBX
            </text>
          </g>

          {/* Gatekeeper Node */}
          <g transform="translate(242, 93)">
            <circle
              r="15"
              fill="#111216"
              stroke={requireManualGate ? "#818cf8" : "#34d399"}
              strokeWidth="1.5"
            />
            <text
              x="0"
              y="3"
              textAnchor="middle"
              fill={requireManualGate ? "#c7d2fe" : "#6ee7b7"}
              fontSize="7"
              fontWeight="bold"
              fontFamily="monospace"
            >
              {requireManualGate ? "GATE" : "AUTO"}
            </text>
          </g>

          {/* Live Production Ingress Node */}
          <g transform="translate(302, 93)">
            {!prefersReduced && step === 4 && (
              <motion.circle
                r="24"
                stroke="#34d399"
                strokeWidth="1.1"
                animate={{ scale: [0.85, 1.25], opacity: [0.7, 0] }}
                transition={{ duration: 1.9, repeat: Infinity }}
              />
            )}
            <circle r="20" fill="#0b1612" stroke="#34d399" strokeWidth="1.7" />
            <text x="0" y="-1" textAnchor="middle" fill="#fafafa" fontSize="8" fontWeight="bold" fontFamily="monospace">
              LIVE
            </text>
            <text x="0" y="9" textAnchor="middle" fill="#34d399" fontSize="7" fontFamily="monospace">
              HTTPS
            </text>
          </g>
        </svg>
      </div>

      {/* Live Summary Rows */}
      <div className="mt-3.5 divide-y divide-zinc-800/80 rounded-xl border border-zinc-800/90 bg-canvas text-xs">
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <span className="flex items-center gap-1.5 text-zinc-400">
            <Layers className="h-3.5 w-3.5 text-zinc-500" />
            <span>Source</span>
          </span>
          <button
            type="button"
            onClick={() => onJumpStep?.(1)}
            className="max-w-[165px] truncate font-mono text-[11px] text-zinc-200 hover:text-white cursor-pointer"
          >
            {targetRepo || "Not selected"}
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <span className="flex items-center gap-1.5 text-zinc-400">
            <GitBranch className="h-3.5 w-3.5 text-zinc-500" />
            <span>Branch</span>
          </span>
          <button
            type="button"
            disabled={!canAdvanceFromStep1}
            onClick={() => canAdvanceFromStep1 && onJumpStep?.(2)}
            className="font-mono text-[11px] text-zinc-200 hover:text-white disabled:cursor-default cursor-pointer"
          >
            {branch || "main"}
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <span className="flex items-center gap-1.5 text-zinc-400">
            <ShieldCheck className="h-3.5 w-3.5 text-zinc-500" />
            <span>Launch Policy</span>
          </span>
          <button
            type="button"
            disabled={!canAdvanceFromStep1}
            onClick={() => canAdvanceFromStep1 && onJumpStep?.(3)}
            className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-400 hover:text-emerald-300 disabled:cursor-default cursor-pointer"
          >
            <CheckCircle2 className="h-3 w-3" />
            <span>{requireManualGate ? "Sign-Off Gate" : "Auto-Promote"}</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
