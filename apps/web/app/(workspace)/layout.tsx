import { Suspense, type ReactNode } from "react";
import AppShell from "@/components/layout/AppShell";

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#09090b]" />}>
      <AppShell>{children}</AppShell>
    </Suspense>
  );
}
