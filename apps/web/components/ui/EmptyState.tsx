import React from "react";
import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  icon?: React.ReactNode;
  illustration?: React.ReactNode;
  /** Wrap the illustration in the small bordered frame (default). Turn off for components with their own card. */
  illustrationFramed?: boolean;
  title: string;
  description: string;
  action?: React.ReactNode;
  secondaryAction?: React.ReactNode;
  className?: string;
}

export function EmptyState({
  icon,
  illustration,
  illustrationFramed = true,
  title,
  description,
  action,
  secondaryAction,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-xl border border-dashed border-line bg-surface px-6 py-12 text-center",
        className
      )}
    >
      {illustration &&
        (illustrationFramed ? (
          <div className="mb-5 w-full max-w-[260px] rounded-xl border border-line bg-canvas px-3 py-1">
            {illustration}
          </div>
        ) : (
          <div className="mb-6 flex w-full justify-center">{illustration}</div>
        ))}
      {!illustration && icon && (
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-elevated text-zinc-400">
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
