'use client';

import React, { useMemo, useState } from 'react';
import { FileText } from 'lucide-react';

interface ParsedDiffFile {
  name: string;
  lines: string[];
  add: number;
  del: number;
}

export function SandboxDiffViewer({ diffText }: { diffText: string }) {
  const files: ParsedDiffFile[] = useMemo(() => {
    if (!diffText) return [];
    const out: ParsedDiffFile[] = [];
    let cur: ParsedDiffFile | null = null;

    diffText.split('\n').forEach((line) => {
      if (line.startsWith('diff --git')) {
        const m = line.match(/b\/(.+)$/);
        cur = { name: m ? m[1] : line, lines: [], add: 0, del: 0 };
        out.push(cur);
      } else if (cur) {
        cur.lines.push(line);
        if (line.startsWith('+') && !line.startsWith('+++')) cur.add++;
        if (line.startsWith('-') && !line.startsWith('---')) cur.del++;
      }
    });
    return out;
  }, [diffText]);

  const [selectedIdx, setSelectedIdx] = useState(0);
  const currentFile = files[selectedIdx] || files[0];

  if (files.length === 0) return null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 rounded-lg border border-zinc-800 bg-[#09090b] overflow-hidden shadow-inner">
      <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-zinc-800 p-3 space-y-1.5 bg-[#121215]">
        <div className="flex items-center justify-between px-2 py-1 text-[11px] font-mono uppercase tracking-wider text-zinc-400">
          <span>Synthesized Files</span>
          <span className="rounded bg-zinc-800 px-1.5 py-0.2 text-[10px] text-zinc-300">
            {files.length} files
          </span>
        </div>
        {files.map((f, i) => {
          const total = Math.max(1, f.add + f.del);
          const isSel = i === selectedIdx;
          return (
            <button
              key={f.name}
              type="button"
              onClick={() => setSelectedIdx(i)}
              className={`w-full text-left rounded border p-2.5 transition-colors cursor-pointer ${
                isSel
                  ? 'border-emerald-500/60 bg-emerald-500/10 shadow-sm'
                  : 'border-zinc-800/80 bg-[#09090b] hover:border-zinc-700'
              }`}
            >
              <div className="flex items-center gap-2">
                <FileText className={`h-3.5 w-3.5 shrink-0 ${isSel ? 'text-emerald-400' : 'text-zinc-400'}`} />
                <span className="font-mono text-xs text-zinc-100 truncate font-medium">
                  {f.name}
                </span>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] font-mono">
                <div className="flex items-center gap-2">
                  <span className="text-emerald-400">+{f.add}</span>
                  <span className="text-rose-400">-{f.del}</span>
                </div>
                <div className="flex h-1.5 w-20 overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className="bg-emerald-500"
                    style={{ width: `${(f.add / total) * 100}%` }}
                  />
                  <div
                    className="bg-rose-500"
                    style={{ width: `${(f.del / total) * 100}%` }}
                  />
                </div>
              </div>
            </button>
          );
        })}
      </div>

      <div className="lg:col-span-8 p-4 font-mono text-xs overflow-x-auto max-h-[380px] overflow-y-auto space-y-0.5 bg-[#09090b]">
        {currentFile.lines.map((ln, idx) => {
          let rowClass = 'text-zinc-400';
          if (ln.startsWith('+++') || ln.startsWith('---') || ln.startsWith('index')) {
            rowClass = 'text-zinc-500';
          } else if (ln.startsWith('@@')) {
            rowClass = 'text-indigo-400 bg-indigo-500/10 py-0.5 font-semibold';
          } else if (ln.startsWith('+')) {
            rowClass = 'text-emerald-300 bg-emerald-500/10 font-medium';
          } else if (ln.startsWith('-')) {
            rowClass = 'text-rose-300 bg-rose-500/10 line-through decoration-rose-500/50';
          }
          return (
            <div key={idx} className={`px-2 py-0.5 rounded-xs whitespace-pre ${rowClass}`}>
              {ln}
            </div>
          );
        })}
      </div>
    </div>
  );
}
