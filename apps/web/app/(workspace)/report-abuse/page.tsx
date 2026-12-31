import type { Metadata } from "next";
import AppShell from "@/components/layout/AppShell";
import ReportAbuseForm from "@/components/account/ReportAbuseForm";

export const metadata: Metadata = { title: "Report abuse" };

export default async function ReportAbusePage({
  searchParams,
}: {
  searchParams: Promise<{ request_id?: string | string[] }>;
}) {
  const { request_id } = await searchParams;
  return (
    <AppShell>
      <div className="mx-auto max-w-xl px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold text-zinc-100">Report an app</h1>
        <p className="mt-2 text-sm leading-relaxed text-zinc-400">
          Tell us about an app hosted here that is harmful, illegal or shares someone&apos;s private information. The
          administrators read every report. You don&apos;t need an account.
        </p>
        <ReportAbuseForm requestId={typeof request_id === "string" ? request_id.slice(0, 100) : ""} />
      </div>
    </AppShell>
  );
}
