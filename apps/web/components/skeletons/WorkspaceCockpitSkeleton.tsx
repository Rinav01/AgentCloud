import React from "react";
import Skeleton from "@/components/ui/Skeleton";

export default function WorkspaceCockpitSkeleton() {
  return (
    <div className="space-y-6">
      {/* Workspace Header Skeleton */}
      <div className="border-b border-zinc-800 pb-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-2">
            {/* Breadcrumb line */}
            <div className="flex items-center gap-2">
              <Skeleton className="h-3 w-16" variant="subtle" />
              <span className="text-zinc-700">/</span>
              <Skeleton className="h-3 w-36" variant="subtle" />
            </div>
            {/* Title + Status Badge */}
            <div className="flex items-center gap-3">
              <Skeleton className="h-7 w-52" />
              <Skeleton className="h-5 w-20 rounded-full" />
            </div>
            {/* Repo link & revision */}
            <div className="flex items-center gap-2 pt-1">
              <Skeleton className="h-3.5 w-48" variant="subtle" />
              <Skeleton className="h-4 w-18 rounded" />
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2">
            <Skeleton className="h-8 w-24 rounded" />
            <Skeleton className="h-8 w-28 rounded" />
          </div>
        </div>

        {/* 4 Pipeline Tabs */}
        <div className="mt-6 flex items-center gap-1 border-t border-zinc-800/80 pt-3">
          <Skeleton className="h-7 w-24 rounded" />
          <Skeleton className="h-7 w-28 rounded" />
          <Skeleton className="h-7 w-24 rounded" />
          <Skeleton className="h-7 w-20 rounded" />
        </div>
      </div>

      {/* Main Body Skeleton (3 Column metric cards) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-lg border border-zinc-800 bg-[#121215] p-4 space-y-3">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-8 w-16" />
          <Skeleton className="h-3 w-full" variant="subtle" />
        </div>
        <div className="rounded-lg border border-zinc-800 bg-[#121215] p-4 space-y-3">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-8 w-20" />
          <Skeleton className="h-3 w-full" variant="subtle" />
        </div>
        <div className="rounded-lg border border-zinc-800 bg-[#121215] p-4 space-y-3">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-8 w-24" />
          <Skeleton className="h-3 w-full" variant="subtle" />
        </div>
      </div>

      {/* Large Content Box (Logs or Scanner table) */}
      <div className="rounded-lg border border-zinc-800 bg-[#121215] p-5 space-y-3">
        <div className="flex justify-between items-center pb-3 border-b border-zinc-800">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-6 w-20 rounded" />
        </div>
        <Skeleton className="h-32 w-full rounded" variant="subtle" />
      </div>
    </div>
  );
}

