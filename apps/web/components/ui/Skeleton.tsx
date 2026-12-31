import React from "react";
import { cn } from "@/lib/utils";

interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: "default" | "subtle" | "dark";
}

export function Skeleton({
  className,
  variant = "default",
  ...props
}: SkeletonProps) {
  const bgClasses =
    variant === "subtle"
      ? "bg-zinc-800/30"
      : variant === "dark"
      ? "bg-zinc-950/80"
      : "bg-zinc-800/60";

  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-md border border-zinc-800/40",
        bgClasses,
        className
      )}
      {...props}
    >
      {/* Moving Shimmer Laser Highlight */}
      <div
        className="pointer-events-none absolute inset-0 -translate-x-full bg-zinc-100/[0.04] animate-shimmer-wave"
      />
    </div>
  );
}

export default Skeleton;

