"use client";

import type { ComponentType } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Command, X } from "lucide-react";
import { ModalSurface } from "@/lib/motion-engine";

export interface CommandPaletteItem {
  key: string;
  label: string;
  href?: string;
  onSelect?: () => void;
  category: string;
  icon: ComponentType<{ className?: string }>;
}

export interface CommandPaletteModalProps {
  isOpen: boolean;
  query: string;
  selectedIdx: number;
  items: CommandPaletteItem[];
  onQueryChange: (next: string) => void;
  onSelectedIdxChange: (next: number | ((prev: number) => number)) => void;
  onClose: () => void;
}

export function CommandPaletteModal({
  isOpen,
  query,
  selectedIdx,
  items,
  onQueryChange,
  onSelectedIdxChange,
  onClose,
}: CommandPaletteModalProps) {
  const router = useRouter();

  return (
    <ModalSurface
      isOpen={isOpen}
      instant={true}
      align="top"
      onBackdropClick={onClose}
      backdropClassName="fixed inset-0 z-50 flex justify-center bg-black/85 px-4"
      panelClassName="w-full max-w-lg overflow-hidden rounded-xl border border-zinc-700 bg-[#18181b] shadow-2xl"
    >
      <div className="flex items-center border-b border-zinc-800 px-3.5 py-2.5">
        <Command className="mr-2.5 h-4 w-4 shrink-0 text-zinc-400" />
        <input
          type="text"
          autoFocus
          value={query}
          onChange={(e) => {
            onQueryChange(e.target.value);
            onSelectedIdxChange(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              onSelectedIdxChange((i) =>
                items.length ? (i + 1) % items.length : 0
              );
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              onSelectedIdxChange((i) =>
                items.length ? (i - 1 + items.length) % items.length : 0
              );
            } else if (e.key === "Enter" && items.length > 0) {
              e.preventDefault();
              const picked = items[selectedIdx] || items[0];
              onClose();
              onQueryChange("");
              if (picked.onSelect) picked.onSelect();
              else if (picked.href) router.push(picked.href);
            }
          }}
          placeholder="Jump to a project, route, or action..."
          className="w-full bg-transparent text-[13px] text-zinc-100 placeholder-zinc-500 focus:outline-none"
        />
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="max-h-72 overflow-y-auto p-1.5">
        {items.length === 0 ? (
          <div className="py-8 text-center text-xs text-zinc-500">
            No matching projects, commands, or routes found.
          </div>
        ) : (
          items.map((cmd, idx) => {
            const Icon = cmd.icon;
            const active = idx === selectedIdx;
            return (
              <button
                key={cmd.key}
                type="button"
                onClick={() => {
                  onClose();
                  onQueryChange("");
                  if (cmd.onSelect) cmd.onSelect();
                  else if (cmd.href) router.push(cmd.href);
                }}
                className={`flex w-full items-center justify-between rounded-md px-3 py-2.5 text-left text-xs transition-colors cursor-pointer ${
                  active
                    ? "bg-zinc-800 text-white"
                    : "text-zinc-300 hover:bg-zinc-800 hover:text-white"
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  <span className="truncate">{cmd.label}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] text-zinc-500">
                  <span>{cmd.category}</span>
                  <ArrowRight className="h-3 w-3" />
                </span>
              </button>
            );
          })
        )}
      </div>

      <div className="flex items-center justify-between border-t border-zinc-800 bg-zinc-950/60 px-3.5 py-1.5 text-[11px] text-zinc-500">
        <span>↑/↓ select &middot; Enter jump</span>
        <span className="font-mono">ESC to close</span>
      </div>
    </ModalSurface>
  );
}
