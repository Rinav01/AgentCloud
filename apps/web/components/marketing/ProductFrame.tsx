import React from "react";
import { cn } from "@/lib/utils";

interface ProductFrameProps {
  /** Left side of the title bar — usually a project or file name. */
  title: React.ReactNode;
  /** Right side of the title bar — e.g. a status. */
  meta?: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  children: React.ReactNode;
}

/** Neutral window chrome used to present product UI on marketing pages. */
export function ProductFrame({ title, meta, className, bodyClassName, children }: ProductFrameProps) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border border-line bg-surface shadow-[0_24px_80px_-24px_rgba(0,0,0,0.7)]",
        className
      )}
    >
      <div className="flex h-10 items-center justify-between gap-4 border-b border-line-subtle px-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex shrink-0 gap-1.5" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
            <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
            <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
          </div>
          <div className="truncate text-xs text-zinc-400">{title}</div>
        </div>
        {meta && <div className="shrink-0 text-xs text-zinc-500">{meta}</div>}
      </div>
      <div className={cn("p-5", bodyClassName)}>{children}</div>
    </div>
  );
}

export default ProductFrame;
