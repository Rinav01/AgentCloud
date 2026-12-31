"use client";

import React, { useState } from "react";
import { ChevronDown, ChevronUp, Cpu, RotateCw } from "lucide-react";

export interface TechnicalDetailItem {
  label: string;
  value: string | number | null | undefined;
}

export interface TechnicalDetailsDrawerProps {
  title?: string;
  streamStatus?: "connecting" | "connected" | "disconnected" | "error" | string;
  streamError?: string | null;
  onReconnectStream?: () => void;
  items?: TechnicalDetailItem[];
  defaultOpen?: boolean;
  children?: React.ReactNode;
}

export default function TechnicalDetailsDrawer({
  title = "Technical details",
  streamStatus,
  streamError,
  onReconnectStream,
  items = [],
  defaultOpen = false,
  children,
}: TechnicalDetailsDrawerProps) {
  const [open, setOpen] = useState(defaultOpen);

  const statusNormalized = streamStatus?.toLowerCase();
  const isConnected = statusNormalized === "connected";

  const visibleItems = items.filter(
    (item) => item.value !== undefined && item.value !== null && item.value !== ""
  );

  return (
    <div
      data-testid="technical-details-drawer"
      className="overflow-hidden rounded-xl border border-zinc-800/90 bg-sunken"
    >
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-left text-xs transition-colors hover:bg-zinc-900/60 cursor-pointer"
      >
        <span className="flex items-center gap-2.5">
          <Cpu className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
          <span className="font-medium text-zinc-300">{title}</span>
          {/* Only a broken stream is worth flagging while closed; the page refreshes on its own otherwise. */}
          {statusNormalized === "error" && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs text-amber-200">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              <span>Live updates interrupted</span>
            </span>
          )}
        </span>

        <span className="inline-flex items-center gap-1 font-mono text-xs text-zinc-400">
          <span>{open ? "Hide" : "Show"}</span>
          {open ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </span>
      </button>

      {open && (
        <div className="space-y-3 border-t border-zinc-800/90 bg-canvas px-4 py-3.5 text-xs">
          {(streamStatus || onReconnectStream || streamError) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-surface px-3 py-2">
              <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                <span
                  className={`h-2 w-2 rounded-full ${
                    isConnected ? "bg-emerald-400" : "bg-indigo-400"
                  }`}
                />
                <span className="text-zinc-300">
                  Live updates: {isConnected ? "connected" : statusNormalized === "error" ? "interrupted" : "not connected (the page refreshes on its own)"}
                </span>
                {streamError && (
                  <span className="text-rose-400">({streamError})</span>
                )}
              </div>

              {onReconnectStream && (
                <button
                  type="button"
                  onClick={onReconnectStream}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 font-mono text-xs text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white cursor-pointer"
                >
                  <RotateCw className="h-3 w-3" />
                  <span>Reconnect</span>
                </button>
              )}
            </div>
          )}

          {visibleItems.length > 0 && (
            <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {visibleItems.map((item) => (
                <div
                  key={item.label}
                  className="rounded-lg border border-zinc-800/80 bg-surface px-3 py-2"
                >
                  <dt className="font-mono text-xs uppercase tracking-wider text-zinc-400">
                    {item.label}
                  </dt>
                  <dd className="mt-0.5 truncate font-mono text-xs text-zinc-200">
                    {String(item.value)}
                  </dd>
                </div>
              ))}
            </dl>
          )}

          {children}
        </div>
      )}
    </div>
  );
}
