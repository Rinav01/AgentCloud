import { Suspense } from "react";
import { redirect } from "next/navigation";
import MetricsDashboardClient from "@/components/observability/MetricsDashboardClient";
import { getServerSessionUser } from "@/lib/auth/serverSession";

async function MetricsGate() {
  const user = await getServerSessionUser();
  if (!user) {
    redirect("/login?next=/metrics");
  }
  if ((user.role || "").toLowerCase() !== "admin") {
    redirect("/projects");
  }
  return <MetricsDashboardClient />;
}

export default function MetricsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#09090b] text-xs text-zinc-400">
          Verifying administrator session...
        </div>
      }
    >
      <MetricsGate />
    </Suspense>
  );
}
