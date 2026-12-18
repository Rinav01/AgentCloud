import { Suspense } from "react";
import { redirect } from "next/navigation";
import AdminDashboardClient from "@/components/admin/AdminDashboardClient";
import { getServerSessionUser } from "@/lib/auth/serverSession";

async function AdminGate() {
  const user = await getServerSessionUser();
  if (!user) {
    redirect("/login?next=/admin");
  }
  if ((user.role || "").toLowerCase() !== "admin") {
    redirect("/projects");
  }
  return <AdminDashboardClient />;
}

export default function AdminPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#09090b] text-xs text-zinc-400">
          Verifying administrator session...
        </div>
      }
    >
      <AdminGate />
    </Suspense>
  );
}
