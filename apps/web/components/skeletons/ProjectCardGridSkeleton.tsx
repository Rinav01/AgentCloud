import React from "react";
import Skeleton from "@/components/ui/Skeleton";

interface ProjectCardGridSkeletonProps {
  count?: number;
}

export default function ProjectCardGridSkeleton({
  count = 6,
}: ProjectCardGridSkeletonProps) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="flex flex-col justify-between rounded-lg border border-zinc-800 bg-[#121215] p-4"
        >
          <div>
            {/* Header: Title + Status */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <Skeleton className="h-6 w-6 rounded shrink-0" />
                <Skeleton className="h-4 w-32" />
              </div>
              <Skeleton className="h-5 w-20 rounded-full" />
            </div>

            {/* Description lines */}
            <div className="mt-3 space-y-1.5">
              <Skeleton className="h-3 w-full" variant="subtle" />
              <Skeleton className="h-3 w-4/5" variant="subtle" />
            </div>

            {/* Repository Info */}
            <div className="mt-4 flex items-center gap-2 pt-3 border-t border-zinc-800/80">
              <Skeleton className="h-3.5 w-3.5 rounded-full" />
              <Skeleton className="h-3.5 w-36" />
            </div>
          </div>

          {/* Footer Bar */}
          <div className="mt-4 flex items-center justify-between border-t border-zinc-800/80 pt-3">
            <Skeleton className="h-3 w-20" variant="subtle" />
            <Skeleton className="h-6 w-16 rounded" />
          </div>
        </div>
      ))}
    </div>
  );
}

