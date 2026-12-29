"use client";

import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { PopoverSurface } from "@/lib/motion-engine";
import {
  preferencesApi,
  type NotificationListResponse,
} from "@/lib/api/preferencesApi";

export interface NotificationsPopoverProps {
  authenticated: boolean;
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
}

export function NotificationsPopover({
  authenticated,
  isOpen,
  onToggle,
  onClose,
}: NotificationsPopoverProps) {
  const router = useRouter();
  const queryClient = useQueryClient();

  const notifQuery = useQuery<NotificationListResponse>({
    queryKey: ["user", "notifications"],
    enabled: authenticated,
    queryFn: ({ signal }) => preferencesApi.listNotifications(25, signal),
    refetchInterval: authenticated ? 30_000 : false,
    refetchIntervalInBackground: false,
  });

  const notifications = notifQuery.data?.notifications ?? [];
  const unreadCount = notifQuery.data?.unread_count ?? 0;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={onToggle}
        aria-label="Open notifications"
        aria-expanded={isOpen}
        className="relative flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded-md border border-zinc-800 bg-surface text-zinc-300 transition-colors hover:border-zinc-700 hover:bg-zinc-900 hover:text-white cursor-pointer"
      >
        <Bell className="h-3.5 w-3.5" />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-indigo-500 px-1 font-mono text-[11px] font-bold text-white">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      <PopoverSurface
        isOpen={isOpen}
        role="dialog"
        aria-label="In-app notifications"
        className="absolute right-0 top-9 z-50 w-80 origin-top-right overflow-hidden rounded-xl border border-zinc-700 bg-raised shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-zinc-800 px-3.5 py-2.5">
          <span className="font-mono text-xs font-semibold text-zinc-200">
            Notifications
          </span>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={async () => {
                await preferencesApi.markAllNotificationsRead();
                queryClient.setQueryData<NotificationListResponse>(
                  ["user", "notifications"],
                  (old) => ({
                    notifications: (old?.notifications || []).map((n) => ({
                      ...n,
                      read: true,
                    })),
                    unread_count: 0,
                  })
                );
              }}
              className="font-mono text-[11px] text-indigo-300 hover:text-indigo-200 cursor-pointer"
            >
              Mark all read
            </button>
          )}
        </div>
        <div className="max-h-72 divide-y divide-zinc-800/70 overflow-y-auto">
          {notifications.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-zinc-500">
              You&apos;re all caught up. Deployment alerts &amp; support updates appear here.
            </div>
          ) : (
            notifications.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={async () => {
                  if (!n.read) {
                    await preferencesApi.markNotificationRead(n.id).catch(() => {});
                    queryClient.setQueryData<NotificationListResponse>(
                      ["user", "notifications"],
                      (old) => ({
                        notifications: (old?.notifications || []).map((x) =>
                          x.id === n.id ? { ...x, read: true } : x
                        ),
                        unread_count: Math.max(0, (old?.unread_count || 1) - 1),
                      })
                    );
                  }
                  onClose();
                  if (n.href) router.push(n.href);
                }}
                className={`flex w-full flex-col gap-1 px-3.5 py-2.5 text-left transition-colors hover:bg-zinc-900/70 cursor-pointer ${
                  n.read ? "opacity-70" : "bg-indigo-500/5"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-100">
                    {n.title}
                  </span>
                  {!n.read && (
                    <span className="h-2 w-2 shrink-0 rounded-full bg-indigo-400" />
                  )}
                </div>
                {n.body && (
                  <p className="whitespace-pre-line break-words text-[11px] leading-relaxed text-zinc-400">
                    {n.body}
                  </p>
                )}
              </button>
            ))
          )}
        </div>
      </PopoverSurface>
    </div>
  );
}
