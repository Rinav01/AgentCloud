import React from "react";
import Skeleton from "@/components/ui/Skeleton";

interface RepositoryPickerSkeletonProps {
  count?: number;
}

export default function RepositoryPickerSkeleton({
  count = 4,
}: RepositoryPickerSkeletonProps) {
  return (
    <div className="space-y-2.5">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="flex items-center justify-between rounded-lg border border-zinc-800 bg-[#121215] p-3.5"
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <Skeleton className="h-4 w-4 rounded-full shrink-0" />
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <Skeleton className="h-4 w-44" />
                <Skeleton className="h-3.5 w-14 rounded" variant="subtle" />
              </div>
              <Skeleton className="h-3 w-64" variant="subtle" />
            </div>
          </div>
          <Skeleton className="h-6 w-16 rounded shrink-0 ml-4" />
        </div>
      ))}
    </div>
  );
}

