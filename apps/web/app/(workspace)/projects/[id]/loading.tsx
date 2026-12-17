import Navbar from "@/components/layout/Navbar";
import WorkspaceCockpitSkeleton from "@/components/skeletons/WorkspaceCockpitSkeleton";

export default function ProjectWorkspaceLoading() {
  return (
    <main className="min-h-screen bg-[#09090b] text-zinc-100" aria-busy="true">
      <Navbar />
      <div className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6">
        <div role="status" aria-live="polite" className="sr-only">
          Loading project workspace
        </div>
        <WorkspaceCockpitSkeleton />
      </div>
    </main>
  );
}
