import Navbar from "@/components/layout/Navbar";
import ProjectCardGridSkeleton from "@/components/skeletons/ProjectCardGridSkeleton";
import Skeleton from "@/components/ui/Skeleton";

export default function ProjectsLoading() {
  return (
    <main className="min-h-screen bg-[#09090b] text-zinc-100" aria-busy="true">
      <Navbar />
      <div className="mx-auto max-w-[1380px] px-4 pb-20 pt-10 sm:px-6 lg:px-10">
        <div role="status" aria-live="polite" className="sr-only">
          Loading your projects
        </div>
        <Skeleton className="h-6 w-56 rounded-full" variant="subtle" />
        <Skeleton className="mt-4 h-10 w-full max-w-xl" />
        <Skeleton className="mt-3 h-4 w-full max-w-lg" variant="subtle" />
        <div className="mt-8">
          <ProjectCardGridSkeleton count={6} />
        </div>
      </div>
    </main>
  );
}
