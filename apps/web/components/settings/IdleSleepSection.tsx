"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { useToast } from "@/components/ui/ToastProvider";

export const idlePolicyKey = (id: string) => ["deployments", id, "idle-policy"] as const;

/** Lets a live app be stopped while nobody is using it. Off unless the owner turns it on. */
export default function IdleSleepSection({ deploymentId }: { deploymentId: string }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const { data } = useQuery({
    queryKey: idlePolicyKey(deploymentId),
    queryFn: () => deploymentsApi.getIdlePolicy(deploymentId),
    retry: false,
  });

  if (!data?.available) return null;

  const toggle = async (next: boolean) => {
    setSaving(true);
    try {
      queryClient.setQueryData(idlePolicyKey(deploymentId), await deploymentsApi.setIdlePolicy(deploymentId, next));
    } catch (err) {
      toast({ tone: "error", title: "Couldn't change the sleep setting", description: err instanceof Error ? err.message : "Please try again." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-lg border border-zinc-800 bg-surface p-5">
      <label className="flex cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          checked={data.sleep_when_idle}
          disabled={saving}
          onChange={(e) => void toggle(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-indigo-500"
        />
        <span>
          <span className="block text-sm font-semibold text-zinc-100">Sleep when idle</span>
          <span className="mt-1 block text-xs text-zinc-400">
            Stops the app after a while with no visitors and starts it on the next visit, which takes
            longer to load. Leave this off for bots, scheduled jobs and queue workers.
          </span>
        </span>
      </label>
    </div>
  );
}
