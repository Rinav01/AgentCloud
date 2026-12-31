"use client";

import { useQuery } from "@tanstack/react-query";
import { idlePolicyKey } from "@/components/settings/IdleSleepSection";
import { deploymentsApi } from "@/lib/api/deploymentsApi";

/** Says why an idle app shows no usage: it is asleep, not broken. */
export default function SleepingNotice({ deploymentId }: { deploymentId: string }) {
  const { data } = useQuery({
    queryKey: idlePolicyKey(deploymentId),
    queryFn: () => deploymentsApi.getIdlePolicy(deploymentId),
    retry: false,
    refetchInterval: 15000,
  });
  if (!data?.sleeping) return null;
  return (
    <p role="status" data-testid="sleeping-notice" className="rounded-lg border border-zinc-800 bg-surface px-4 py-3 text-xs text-zinc-300">
      Sleeping to save resources. It wakes on the next visit.
    </p>
  );
}
