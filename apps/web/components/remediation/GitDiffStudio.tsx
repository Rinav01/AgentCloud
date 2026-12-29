"use client";

import { useState } from "react";
import { motion } from "motion/react";
import {
  FileCode,
  Copy,
  Check,
  Download,
  GitPullRequest,
  Columns2,
  Rows2,
} from "lucide-react";
import { RemediationChangeFile } from "@/lib/api/types";
import {
  BLUR_SWAP_TRANSITION,
  SPRING_SNAPPY,
  useMotionEngine,
} from "@/lib/motion-engine";
import { useToast } from "@/components/ui/ToastProvider";
import { downloadFile } from "@/lib/downloadFile";
import { buildPatch } from "@/lib/remediation/buildPatch";

interface GitDiffStudioProps {
  changes: RemediationChangeFile[];
  onOpenPr?: () => void;
  prPending?: boolean;
  prUrl?: string | null;
}

export default function GitDiffStudio({
  changes,
  onOpenPr,
  prPending = false,
  prUrl = null,
}: GitDiffStudioProps) {
  const { reducedMotion } = useMotionEngine();
  const { toast } = useToast();
  const [selectedFileIndex, setSelectedFileIndex] = useState(0);
  const [viewMode, setViewMode] = useState<"unified" | "split">("unified");
  const [copied, setCopied] = useState(false);

  const activeFile = changes[selectedFileIndex] || changes[0];
  const diffLines = activeFile?.diff ? activeFile.diff.split("\n") : [];

  const handleCopyDiff = async () => {
    if (!activeFile) return;
    try {
      await navigator.clipboard.writeText(activeFile.diff);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ tone: "error", title: "Couldn't copy the diff", description: "Your browser blocked clipboard access. Select the text and copy it manually." });
    }
  };

  const handleDownloadPatch = () => {
    const { patch, skipped } = buildPatch(changes);
    if (!patch) {
      toast({ tone: "error", title: "Nothing to download", description: "These changes can't be saved as a patch file." });
      return;
    }
    downloadFile("agentcloud-fix.patch", patch, "text/plain;charset=utf-8");
    toast({
      tone: skipped.length ? "warning" : "success",
      title: "Fix downloaded",
      description: skipped.length
        ? `Not included, change by hand: ${skipped.join(", ")}`
        : "In your repository, run: git apply agentcloud-fix.patch",
    });
  };

  // For split view: separate deletions/context on left, additions/context on right
  const leftSplitLines = diffLines.filter((l) => !l.startsWith("+") || l.startsWith("+++"));
  const rightSplitLines = diffLines.filter((l) => !l.startsWith("-") || l.startsWith("---"));

  return (
    <div
      data-testid="git-diff-studio"
      className="overflow-hidden rounded-lg border border-zinc-800 bg-surface"
    >
      {/* Top Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-sidebar px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
          <FileCode className="h-4 w-4 text-indigo-400" />
          <span>MODIFIED FILES ({changes.length})</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Unified / Split Mode Switch */}
          <div className="inline-flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("unified")}
              className={`relative inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors cursor-pointer ${
                viewMode === "unified"
                  ? "text-zinc-100"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {viewMode === "unified" && (
                <motion.span
                  layoutId="git-diff-view-mode"
                  aria-hidden="true"
                  transition={
                    reducedMotion
                      ? { duration: 0 }
                      : {
                          type: "spring",
                          stiffness: SPRING_SNAPPY.stiffness,
                          damping: SPRING_SNAPPY.damping,
                          mass: SPRING_SNAPPY.mass,
                        }
                  }
                  className="pointer-events-none absolute inset-0 rounded bg-zinc-800"
                />
              )}
              <Rows2 className="relative z-10 h-3 w-3" />
              <span className="relative z-10">Unified</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("split")}
              className={`relative inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors cursor-pointer ${
                viewMode === "split"
                  ? "text-zinc-100"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {viewMode === "split" && (
                <motion.span
                  layoutId="git-diff-view-mode"
                  aria-hidden="true"
                  transition={
                    reducedMotion
                      ? { duration: 0 }
                      : {
                          type: "spring",
                          stiffness: SPRING_SNAPPY.stiffness,
                          damping: SPRING_SNAPPY.damping,
                          mass: SPRING_SNAPPY.mass,
                        }
                  }
                  className="pointer-events-none absolute inset-0 rounded bg-zinc-800"
                />
              )}
              <Columns2 className="relative z-10 h-3 w-3" />
              <span className="relative z-10">Split</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopyDiff}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 text-xs text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3 text-zinc-400" />
                <span>Copy</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleDownloadPatch}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 text-xs text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
          >
            <Download className="h-3 w-3 text-zinc-400" />
            <span>Download fix</span>
          </button>

          {onOpenPr && changes.length > 0 && (
            <button
              type="button"
              onClick={onOpenPr}
              disabled={prPending}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2.5 text-xs font-medium text-indigo-300 transition-colors hover:bg-indigo-500/20 disabled:opacity-50"
            >
              <GitPullRequest className="h-3.5 w-3.5" />
              <span>{prUrl ? "PR Created" : "Open Pull Request"}</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Split Grid: File Tree on Left, Diff Engine on Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* Left File Tree (Horizontally scrollable pills on mobile, vertical sidebar on lg+) */}
        <div className="border-b border-zinc-800 bg-canvas/60 p-2 lg:col-span-3 lg:border-b-0 lg:border-r">
          <div className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:space-y-1 lg:overflow-visible lg:pb-0">
            {changes.map((file, idx) => {
              const active = idx === selectedFileIndex;
              return (
                <button
                  key={file.file_path}
                  type="button"
                  onClick={() => setSelectedFileIndex(idx)}
                  className={`relative flex shrink-0 items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left font-mono text-xs transition-colors lg:w-full cursor-pointer ${
                    active
                      ? "text-zinc-100"
                      : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="git-diff-active-file"
                      aria-hidden="true"
                      transition={
                        reducedMotion
                          ? { duration: 0 }
                          : {
                              type: "spring",
                              stiffness: SPRING_SNAPPY.stiffness,
                              damping: SPRING_SNAPPY.damping,
                              mass: SPRING_SNAPPY.mass,
                            }
                      }
                      className="pointer-events-none absolute inset-0 rounded-md bg-zinc-800/90"
                    />
                  )}
                  <span className="relative z-10 flex min-w-0 items-center gap-2">
                    <FileCode className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                    <span className="truncate">{file.file_path}</span>
                  </span>
                  <span className="relative z-10 flex shrink-0 items-center gap-1 text-xs">
                    <span className="text-emerald-400">+{file.insertions}</span>
                    {file.deletions > 0 && (
                      <span className="text-rose-400">-{file.deletions}</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Diff Panel */}
        <div className="lg:col-span-9">
          {!activeFile ? (
            <div className="flex flex-col items-center justify-center p-16 text-center text-xs text-zinc-400">
              <FileCode className="mb-2 h-7 w-7 text-zinc-500" />
              <div className="text-sm font-semibold text-zinc-200">No code changes</div>
              <p className="mt-1 text-zinc-400">
                The AI hasn&apos;t changed any files in this deployment.
              </p>
            </div>
          ) : (
            <motion.div
              key={`${activeFile.file_path}:${viewMode}`}
              initial={
                reducedMotion
                  ? false
                  : { opacity: 0, clipPath: "inset(0 0 8% 0)" }
              }
              animate={{ opacity: 1, clipPath: "inset(0 0 0% 0)" }}
              transition={BLUR_SWAP_TRANSITION}
            >
              {/* Active File Banner */}
              <div className="flex items-center justify-between border-b border-zinc-800 bg-surface px-4 py-2 font-mono text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-zinc-200">
                    {activeFile.file_path}
                  </span>
                  <span
                    className={`rounded border px-1.5 py-0.5 text-xs uppercase ${
                      activeFile.change_type === "added"
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                        : "border-blue-500/30 bg-blue-500/10 text-blue-400"
                    }`}
                  >
                    {activeFile.change_type}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-emerald-400">
                    +{activeFile.insertions} additions
                  </span>
                  <span className="text-zinc-600">•</span>
                  <span className="text-rose-400">
                    -{activeFile.deletions} deletions
                  </span>
                </div>
              </div>

          {/* Diff Lines Renderer */}
          {viewMode === "unified" ? (
            <div className="max-h-[420px] overflow-x-auto overflow-y-auto bg-canvas p-3 font-mono text-[12px] leading-[19px]">
              {diffLines.map((line, i) => {
                const isAdd = line.startsWith("+") && !line.startsWith("+++");
                const isDel = line.startsWith("-") && !line.startsWith("---");
                const isHunk = line.startsWith("@@");

                let rowClass = "text-zinc-300";
                if (isAdd) {
                  rowClass =
                    "bg-emerald-950/40 text-emerald-300 border-l-2 border-emerald-500";
                } else if (isDel) {
                  rowClass =
                    "bg-rose-950/40 text-rose-300 border-l-2 border-rose-500";
                } else if (isHunk) {
                  rowClass = "bg-blue-950/30 text-blue-400";
                }

                return (
                  <div
                    key={i}
                    className={`flex items-start gap-3 px-2 py-0.5 ${rowClass}`}
                  >
                    <span className="w-6 shrink-0 select-none text-right text-xs text-zinc-600">
                      {i + 1}
                    </span>
                    <span className="whitespace-pre-wrap break-all">{line}</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="max-h-[420px] overflow-x-auto overflow-y-auto bg-canvas">
              <div className="grid min-w-[540px] grid-cols-2 divide-x divide-zinc-800 font-mono text-[12px] leading-[19px]">
              {/* Left Column: Original / Deletions */}
              <div className="p-2">
                <div className="mb-1 border-b border-zinc-800 pb-1 text-xs uppercase text-zinc-400">
                  Original (Before)
                </div>
                {leftSplitLines.map((line, i) => {
                  const isDel = line.startsWith("-") && !line.startsWith("---");
                  return (
                    <div
                      key={i}
                      className={`flex items-start gap-2 px-1.5 py-0.5 ${
                        isDel
                          ? "border-l-2 border-rose-500 bg-rose-950/40 text-rose-300"
                          : "text-zinc-400"
                      }`}
                    >
                      <span className="w-5 shrink-0 select-none text-right text-xs text-zinc-600">
                        {i + 1}
                      </span>
                      <span className="whitespace-pre-wrap break-all">{line}</span>
                    </div>
                  );
                })}
              </div>

              {/* Right Column: Patched / Additions */}
              <div className="p-2">
                <div className="mb-1 border-b border-zinc-800 pb-1 text-xs uppercase text-zinc-400">
                  Patched (After AI Fix)
                </div>
                {rightSplitLines.map((line, i) => {
                  const isAdd = line.startsWith("+") && !line.startsWith("+++");
                  return (
                    <div
                      key={i}
                      className={`flex items-start gap-2 px-1.5 py-0.5 ${
                        isAdd
                          ? "border-l-2 border-emerald-500 bg-emerald-950/40 text-emerald-300"
                          : "text-zinc-300"
                      }`}
                    >
                      <span className="w-5 shrink-0 select-none text-right text-xs text-zinc-600">
                        {i + 1}
                      </span>
                      <span className="whitespace-pre-wrap break-all">{line}</span>
                    </div>
                  );
                })}
              </div>
              </div>
            </div>
          )}
            </motion.div>
          )}
        </div>
      </div>
    </div>
  );
}
