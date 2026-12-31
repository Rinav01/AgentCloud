"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  Copy,
  Check,
  Download,
  ChevronUp,
  ChevronDown,
  Terminal as TerminalIcon,
  AlertCircle,
  WrapText,
} from "lucide-react";
import { useToast } from "@/components/ui/ToastProvider";

interface AnsiTerminalProps {
  title?: string;
  logs: string[];
  maxHeightClass?: string;
}

type LogLevelFilter = "ALL" | "ERROR" | "WARN" | "PASS";

interface ParsedLogLine {
  index: number;
  raw: string;
  timestamp: string;
  level: "INFO" | "WARN" | "ERROR" | "PASS";
  tag: string;
  message: string;
}

// Strip raw ANSI control sequences so DOM stays clean & XSS-safe
function stripAnsi(input: string): string {
  return input.replace(/\x1b\[[0-9;]*m/g, "");
}

function parseLogLine(rawLine: string, idx: number): ParsedLogLine {
  const clean = stripAnsi(rawLine);

  const tsMatch = clean.match(/^\[?(\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?)\]?\s+(.*)$/);
  const timestamp = tsMatch
    ? tsMatch[1]
    : `00:00:${String(idx % 60).padStart(2, "0")}.${String((idx * 137) % 1000).padStart(3, "0")}`;
  const remainder = tsMatch ? tsMatch[2] : clean;

  const tagMatch = remainder.match(/^(\[[A-Z0-9:_ -]+\])\s*(.*)$/i);
  const tag = tagMatch ? tagMatch[1] : "";
  const message = tagMatch ? tagMatch[2] : remainder;

  const upper = clean.toUpperCase();
  let level: ParsedLogLine["level"] = "INFO";
  if (
    upper.includes("ERROR") ||
    upper.includes("FAIL") ||
    upper.includes("EXCEPTION") ||
    upper.includes("TIMEOUT")
  ) {
    level = "ERROR";
  } else if (upper.includes("WARN")) {
    level = "WARN";
  } else if (
    upper.includes("200 OK") ||
    upper.includes("PASSED") ||
    upper.includes("SUCCESS") ||
    upper.includes("READY")
  ) {
    level = "PASS";
  }

  return {
    index: idx,
    raw: clean,
    timestamp,
    level,
    tag,
    message,
  };
}

export default function AnsiTerminal({
  title = "Test Runner Output",
  logs,
  maxHeightClass = "h-[360px]",
}: AnsiTerminalProps) {
  const { toast } = useToast();
  const [searchQuery, setSearchQuery] = useState("");
  const [levelFilter, setLevelFilter] = useState<LogLevelFilter>("ALL");
  const [wrapLines, setWrapLines] = useState(true);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [activeErrorCursor, setActiveErrorCursor] = useState(-1);
  const [focusedErrorLineIndex, setFocusedErrorLineIndex] = useState<number | null>(
    null
  );
  const [autoScroll, setAutoScroll] = useState(true);
  const [copied, setCopied] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const parsedLines = useMemo(
    () => logs.map((line, idx) => parseLogLine(line, idx)),
    [logs]
  );

  const { errorCount, warnCount, passCount } = useMemo(() => {
    let errors = 0;
    let warns = 0;
    let passes = 0;
    for (const line of parsedLines) {
      if (line.level === "ERROR") errors += 1;
      else if (line.level === "WARN") warns += 1;
      else if (line.level === "PASS") passes += 1;
    }
    return { errorCount: errors, warnCount: warns, passCount: passes };
  }, [parsedLines]);

  const filteredLines = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return parsedLines.filter((line) => {
      if (levelFilter !== "ALL" && line.level !== levelFilter) return false;
      if (q && !line.raw.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [parsedLines, searchQuery, levelFilter]);

  const visibleErrorLines = useMemo(
    () => filteredLines.filter((l) => l.level === "ERROR"),
    [filteredLines]
  );

  const matchCount = searchQuery.trim() ? filteredLines.length : 0;

  useEffect(() => {
    if (autoScroll && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [filteredLines, autoScroll]);

  const handleScroll = () => {
    if (!containerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
    const isAtBottom = scrollHeight - scrollTop - clientHeight < 24;
    if (!isAtBottom && autoScroll) {
      setAutoScroll(false);
    }
  };

  const handleCopyAll = async () => {
    try {
      await navigator.clipboard.writeText(logs.map(stripAnsi).join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ tone: "error", title: "Couldn't copy the logs", description: "Your browser blocked clipboard access. Select the text and copy it manually." });
    }
  };

  const handleDownload = () => {
    const blob = new Blob([logs.map(stripAnsi).join("\n")], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.toLowerCase().replace(/\s+/g, "-")}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const stepMatch = (delta: number) => {
    if (matchCount === 0) return;
    setActiveMatchIdx((prev) => (prev + delta + matchCount) % matchCount);
  };

  const jumpToNextError = () => {
    if (visibleErrorLines.length === 0) return;
    const nextCursor = (activeErrorCursor + 1) % visibleErrorLines.length;
    const target = visibleErrorLines[nextCursor];
    setActiveErrorCursor(nextCursor);
    setFocusedErrorLineIndex(target.index);
    setAutoScroll(false);
    const el = lineRefs.current.get(target.index);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  };

  return (
    <div
      data-testid="ansi-terminal"
      className="overflow-hidden rounded-xl border border-line bg-sidebar"
    >
      {/* Top Control Bar */}
      <div className="flex flex-col gap-2 border-b border-line bg-surface px-3 py-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs font-medium text-zinc-200">
          <TerminalIcon className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          <span className="truncate">{title}</span>
          <span className="shrink-0 rounded border border-line bg-elevated px-1.5 py-0.5 font-mono text-xs text-zinc-400 tabular-nums">
            {logs.length} lines
          </span>

          {/* Level Filter Chips */}
          <div
            role="group"
            aria-label="Filter logs by severity"
            className="flex items-center gap-1 rounded-md border border-line bg-canvas p-0.5 font-mono text-xs"
          >
            {(
              [
                { key: "ALL" as const, label: "All", count: parsedLines.length },
                { key: "ERROR" as const, label: "Error", count: errorCount },
                { key: "WARN" as const, label: "Warn", count: warnCount },
                { key: "PASS" as const, label: "Pass", count: passCount },
              ] as const
            ).map((chip) => {
              const active = levelFilter === chip.key;
              return (
                <button
                  key={chip.key}
                  type="button"
                  onClick={() => {
                    setLevelFilter(chip.key);
                    setActiveMatchIdx(0);
                    setActiveErrorCursor(-1);
                    setFocusedErrorLineIndex(null);
                  }}
                  aria-pressed={active}
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors cursor-pointer ${
                    active
                      ? "bg-line font-semibold text-zinc-100"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <span>{chip.label}</span>
                  {chip.key !== "ALL" && chip.count > 0 && (
                    <span
                      className={`tabular-nums ${
                        chip.key === "ERROR"
                          ? "text-rose-400"
                          : chip.key === "WARN"
                            ? "text-amber-400"
                            : "text-emerald-400"
                      }`}
                    >
                      {chip.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {/* Search Input with Match Counter */}
          <div className="flex h-7 min-w-0 flex-1 items-center rounded-md border border-line bg-canvas px-2 sm:flex-initial">
            <Search className="mr-1.5 h-3 w-3 shrink-0 text-zinc-400" />
            <input
              aria-label="Search the log"
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setActiveMatchIdx(0);
              }}
              placeholder="Filter logs..."
              className="w-full min-w-[90px] bg-transparent font-mono text-xs text-zinc-200 placeholder-zinc-500 focus:outline-none sm:w-36"
            />
            {searchQuery.trim() !== "" && (
              <div className="ml-1 flex items-center gap-1 border-l border-line pl-1.5 font-mono text-xs text-zinc-400 tabular-nums">
                <span data-testid="terminal-match-counter">
                  [{matchCount > 0 ? activeMatchIdx + 1 : 0}/{matchCount}]
                </span>
                <button
                  type="button"
                  onClick={() => stepMatch(-1)}
                  aria-label="Previous match"
                  className="rounded p-0.5 hover:bg-zinc-800 hover:text-zinc-200 cursor-pointer"
                >
                  <ChevronUp className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => stepMatch(1)}
                  aria-label="Next match"
                  className="rounded p-0.5 hover:bg-zinc-800 hover:text-zinc-200 cursor-pointer"
                >
                  <ChevronDown className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>

          {/* Next Error Jump */}
          {visibleErrorLines.length > 0 && (
            <button
              type="button"
              data-testid="terminal-next-error"
              onClick={jumpToNextError}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-500/35 bg-rose-500/10 px-2 font-mono text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20 cursor-pointer"
            >
              <AlertCircle className="h-3 w-3" />
              <span>Next Error</span>
            </button>
          )}

          {/* Wrap Toggle */}
          <button
            type="button"
            onClick={() => setWrapLines((w) => !w)}
            aria-pressed={wrapLines}
            title="Toggle line wrapping"
            className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 font-mono text-xs transition-colors cursor-pointer ${
              wrapLines
                ? "border-line bg-elevated text-zinc-200"
                : "border-line bg-canvas text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <WrapText className="h-3 w-3" />
            <span className="hidden sm:inline">Wrap</span>
          </button>

          {/* Auto-Scroll Toggle */}
          <button
            type="button"
            onClick={() => setAutoScroll((prev) => !prev)}
            className={`h-7 rounded-md border px-2.5 font-mono text-xs font-medium transition-colors cursor-pointer ${
              autoScroll
                ? "border-blue-500/30 bg-blue-500/10 text-blue-300"
                : "border-line bg-elevated text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Auto-Scroll: {autoScroll ? "ON" : "OFF"}
          </button>

          {/* Copy All */}
          <button
            type="button"
            onClick={handleCopyAll}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-elevated px-2 text-xs text-zinc-300 transition-colors hover:border-line-hover hover:text-white cursor-pointer"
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

          {/* Download Log */}
          <button
            type="button"
            onClick={handleDownload}
            aria-label="Download log"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-elevated px-2 text-xs text-zinc-300 transition-colors hover:border-line-hover hover:text-white cursor-pointer"
          >
            <Download className="h-3 w-3 text-zinc-400" />
          </button>
        </div>
      </div>

      {/* Log Stream Body */}
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className={`${maxHeightClass} overflow-y-auto p-3 font-mono text-[12px] leading-[18px]`}
      >
        {filteredLines.length === 0 ? (
          <div className="py-12 text-center text-xs text-zinc-400">
            No matching log entries.
          </div>
        ) : (
          filteredLines.map((line, idx) => {
            const isHighlightedMatch =
              (searchQuery.trim() !== "" && idx === activeMatchIdx) ||
              focusedErrorLineIndex === line.index;

            let levelBadge = "text-blue-400";
            if (line.level === "ERROR") levelBadge = "text-rose-400 font-semibold";
            else if (line.level === "WARN") levelBadge = "text-amber-400";
            else if (line.level === "PASS") levelBadge = "text-emerald-400";

            let msgColor = "text-zinc-300";
            if (line.level === "ERROR") msgColor = "text-rose-300";
            else if (line.level === "WARN") msgColor = "text-amber-200";
            else if (line.level === "PASS") msgColor = "text-emerald-300";

            const rowHighlightClass =
              focusedErrorLineIndex === line.index
                ? "bg-rose-500/15 ring-1 ring-rose-500/40"
                : isHighlightedMatch
                  ? "bg-indigo-500/20 ring-1 ring-indigo-500/40"
                  : "hover:bg-raised";

            return (
              <div
                key={line.index}
                ref={(el) => {
                  if (el) lineRefs.current.set(line.index, el);
                  else lineRefs.current.delete(line.index);
                }}
                className={`ac-term-line-in flex items-start gap-2.5 rounded px-1.5 py-0.5 transition-colors ${rowHighlightClass}`}
              >
                <span className="hidden w-6 shrink-0 select-none text-right text-xs text-zinc-600 tabular-nums sm:inline-block">
                  {line.index + 1}
                </span>
                <span className="hidden w-20 shrink-0 select-none text-xs text-zinc-400 tabular-nums md:inline-block">
                  {line.timestamp}
                </span>
                <span className={`w-11 shrink-0 select-none text-xs ${levelBadge}`}>
                  {line.level}
                </span>
                <span
                  className={`min-w-0 flex-1 ${
                    wrapLines ? "break-words sm:break-all" : "whitespace-pre"
                  } ${msgColor}`}
                >
                  {line.tag && (
                    <span className="mr-1.5 text-zinc-400">{line.tag}</span>
                  )}
                  {line.message}
                </span>
              </div>
            );
          })
        )}
        {filteredLines.length > 0 && (
          <div
            aria-hidden="true"
            className="mt-1 flex items-center gap-2 px-1.5 py-0.5 text-zinc-600 select-none"
          >
            <span className="hidden w-6 shrink-0 sm:inline-block" />
            <span className="hidden w-20 shrink-0 md:inline-block" />
            <span className="w-11 shrink-0 text-xs text-zinc-600">$</span>
            <span className="inline-block h-[12px] w-[6px] bg-zinc-500/70 ac-term-cursor" />
          </div>
        )}
      </div>
    </div>
  );
}
