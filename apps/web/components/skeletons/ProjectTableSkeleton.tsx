import React from "react";
import Skeleton from "@/components/ui/Skeleton";

interface ProjectTableSkeletonProps {
  rows?: number;
}

export default function ProjectTableSkeleton({ rows = 5 }: ProjectTableSkeletonProps) {
  return (
    <div className="overflow-x-auto rounded-lg border border-zinc-800 bg-[#121215]">
      <table className="w-full border-collapse text-left text-[13px]">
        <thead>
          <tr className="border-b border-zinc-800 bg-[#0c0c0e] text-[11px] font-medium uppercase tracking-wider text-zinc-400">
            <th className="px-4 py-2.5">Project</th>
            <th className="px-4 py-2.5">Repository</th>
            <th className="px-4 py-2.5">Revision</th>
            <th className="px-4 py-2.5">Status</th>
            <th className="px-4 py-2.5">Updated</th>
            <th className="px-4 py-2.5 text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800/80">
          {Array.from({ length: rows }).map((_, i) => (
            <tr key={i} className="hover:bg-zinc-900/30">
              {/* Project Name & Description */}
              <td className="px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <Skeleton className="h-6 w-6 rounded shrink-0" />
                  <div className="space-y-1.5 min-w-0">
                    <Skeleton className="h-4 w-36" />
                    <Skeleton className="h-3 w-48" variant="subtle" />
                  </div>
                </div>
              </td>

              {/* Repository */}
              <td className="px-4 py-3">
                <div className="flex items-center gap-1.5">
                  <Skeleton className="h-3.5 w-3.5 rounded-full shrink-0" />
                  <Skeleton className="h-3.5 w-32" />
                </div>
              </td>

              {/* Revision / Commit */}
              <td className="px-4 py-3">
                <Skeleton className="h-4.5 w-20 rounded" />
              </td>

              {/* Status Badge */}
              <td className="px-4 py-3">
                <Skeleton className="h-5 w-22 rounded-full" />
              </td>

              {/* Updated Time */}
              <td className="px-4 py-3">
                <Skeleton className="h-3.5 w-16" variant="subtle" />
              </td>

              {/* Actions */}
              <td className="px-4 py-3 text-right">
                <div className="flex items-center justify-end gap-1.5">
                  <Skeleton className="h-7 w-7 rounded" />
                  <Skeleton className="h-7 w-7 rounded" />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

