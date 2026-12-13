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
} from "lucide-react";

interface AnsiTerminalProps {
  title?: string;
  logs: string[];
  maxHeightClass?: string;
}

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

  // Extract optional timestamp at start like "14:02:18.102" or "[14:02:18]"
  const tsMatch = clean.match(/^\[?(\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?)\]?\s+(.*)$/);
  const timestamp = tsMatch
    ? tsMatch[1]
    : `00:00:${String(idx % 60).padStart(2, "0")}.${String((idx * 137) % 1000).padStart(3, "0")}`;
  const remainder = tsMatch ? tsMatch[2] : clean;

  // Extract bracketed tag like [SANDBOX:INIT] or [PROBE:HEALTH]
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
  const [searchQuery, setSearchQuery] = useState("");
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [autoScroll, setAutoScroll] = useState(true);
  const [copied, setCopied] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);

  const parsedLines = useMemo(
    () => logs.map((line, idx) => parseLogLine(line, idx)),
    [logs]
  );

  // Filtered lines matching search query
  const filteredLines = useMemo(() => {
    if (!searchQuery.trim()) return parsedLines;
    const q = searchQuery.toLowerCase();
    return parsedLines.filter((l) => l.raw.toLowerCase().includes(q));
  }, [parsedLines, searchQuery]);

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
      // Fallback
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

  return (
    <div
      data-testid="ansi-terminal"
      className="overflow-hidden rounded-lg border border-zinc-800 bg-[#0c0c0e]"
    >
      {/* Sticky Top Control Bar */}
      <div className="flex flex-col gap-2 border-b border-zinc-800 bg-[#121215] px-3 py-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2 text-xs font-medium text-zinc-200">
          <TerminalIcon className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          <span className="truncate">{title}</span>
          <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
            {logs.length} lines
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {/* Search Input with Match Counter */}
          <div className="flex h-7 min-w-0 flex-1 items-center rounded-md border border-zinc-800 bg-[#09090b] px-2 sm:flex-initial">
            <Search className="mr-1.5 h-3 w-3 shrink-0 text-zinc-500" />
            <input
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
              <div className="ml-1 flex items-center gap-1 border-l border-zinc-800 pl-1.5 font-mono text-[10px] text-zinc-400">
                <span data-testid="terminal-match-counter">
                  [{matchCount > 0 ? activeMatchIdx + 1 : 0}/{matchCount}]
                </span>
                <button
                  type="button"
                  onClick={() => stepMatch(-1)}
                  aria-label="Previous match"
                  className="rounded p-0.5 hover:bg-zinc-800 hover:text-zinc-200"
                >
                  <ChevronUp className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => stepMatch(1)}
                  aria-label="Next match"
                  className="rounded p-0.5 hover:bg-zinc-800 hover:text-zinc-200"
                >
                  <ChevronDown className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>

          {/* Auto-Scroll Toggle */}
          <button
            type="button"
            onClick={() => setAutoScroll((prev) => !prev)}
            className={`h-7 rounded-md border px-2.5 font-mono text-[11px] font-medium transition-colors ${autoScroll
              ? "border-blue-500/30 bg-blue-500/10 text-blue-400"
              : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
              }`}
          >
            Auto-Scroll: {autoScroll ? "ON" : "OFF"}
          </button>

          {/* Copy All */}
          <button
            type="button"
            onClick={handleCopyAll}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 text-xs text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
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
            className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 text-xs text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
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
          <div className="py-12 text-center text-xs text-zinc-500">
            No matching log entries.
          </div>
        ) : (
          filteredLines.map((line, idx) => {
            const isHighlightedMatch =
              searchQuery.trim() !== "" && idx === activeMatchIdx;

            let levelBadge = "text-blue-400";
            if (line.level === "ERROR") levelBadge = "text-red-400 font-semibold";
            else if (line.level === "WARN") levelBadge = "text-indigo-400";
            else if (line.level === "PASS") levelBadge = "text-emerald-400";

            let msgColor = "text-zinc-300";
            if (line.level === "ERROR") msgColor = "text-red-300";
            else if (line.level === "WARN") msgColor = "text-indigo-200";
            else if (line.level === "PASS") msgColor = "text-emerald-300";

            return (
              <div
                key={line.index}
                className={`flex items-start gap-2.5 rounded px-1.5 py-0.5 transition-colors ${isHighlightedMatch
                  ? "bg-indigo-500/20 ring-1 ring-indigo-500/40"
                  : "hover:bg-zinc-900/60"
                  }`}
              >
                <span className="hidden w-6 shrink-0 select-none text-right text-[11px] text-zinc-600 sm:inline-block">
                  {line.index + 1}
                </span>
                <span className="hidden w-20 shrink-0 select-none text-[11px] text-zinc-500 md:inline-block">
                  {line.timestamp}
                </span>
                <span className={`w-11 shrink-0 select-none text-[11px] ${levelBadge}`}>
                  {line.level}
                </span>
                <span className={`min-w-0 flex-1 break-words sm:break-all ${msgColor}`}>
                  {line.tag && (
                    <span className="mr-1.5 text-zinc-400">{line.tag}</span>
                  )}
                  {line.message}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

