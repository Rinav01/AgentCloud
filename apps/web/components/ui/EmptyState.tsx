import React from "react";
import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  icon?: React.ReactNode;
  illustration?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  secondaryAction?: React.ReactNode;
  className?: string;
}

export function EmptyState({
  icon,
  illustration,
  title,
  description,
  action,
  secondaryAction,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-xl border border-dashed border-[#24262f] bg-[#111216] px-6 py-12 text-center",
        className
      )}
    >
      {illustration && (
        <div className="mb-5 w-full max-w-[260px] rounded-xl border border-[#24262f] bg-[#09090b] px-3 py-1">
          {illustration}
        </div>
      )}
      {!illustration && icon && (
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-[#24262f] bg-[#181920] text-zinc-400">
          {icon}
        </div>
      )}
      <h3 className="font-heading text-base font-semibold tracking-tight text-zinc-100">
        {title}
      </h3>
      <p className="mt-1.5 max-w-md text-xs leading-relaxed text-zinc-400">
        {description}
      </p>
      {(action || secondaryAction) && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          {action}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}

export default EmptyState;
