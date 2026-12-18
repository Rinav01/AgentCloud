import { Suspense, type ReactNode } from "react";
import WorkspaceCockpitSkeleton from "@/components/skeletons/WorkspaceCockpitSkeleton";

export default function ProjectDetailLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
          <WorkspaceCockpitSkeleton />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}
