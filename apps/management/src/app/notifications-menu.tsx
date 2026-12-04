import { useAckNotificationMutation, useNotifications } from "@mine360/api-client";
import { formatHarare } from "@mine360/domain";
import { NotificationBell, toast, useOnlineStatus } from "@mine360/ui";
import { useState } from "react";

/** The top-bar bell wired to GET /notifications and POST /notifications/{id}/ack. */
export function NotificationsMenu() {
  const notifications = useNotifications({ limit: 50 }, { refetchInterval: 60_000 });
  const ack = useAckNotificationMutation();
  const online = useOnlineStatus();
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());

  const items = (notifications.data?.items ?? []).map((n) => ({
    id: n.id,
    title: n.title,
    body: n.body,
    severity: n.severity,
    when: formatHarare(n.created_at),
    link: n.link,
    acked: Boolean(n.acked_at),
  }));

  const onAck = (notificationId: string) => {
    setPending((ids) => new Set(ids).add(notificationId));
    // Acknowledging needs the server and is never optimistic (INV-23).
    ack.mutate(
      { notificationId },
      {
        onError: (error) => toast.error(`Not saved: ${error.detail || error.title}`),
        onSettled: () =>
          setPending((ids) => {
            const next = new Set(ids);
            next.delete(notificationId);
            return next;
          }),
      },
    );
  };

  return (
    <NotificationBell
      items={items}
      isLoading={notifications.isPending}
      error={notifications.isError ? "Notifications could not be loaded." : null}
      pendingIds={pending}
      canAck={online}
      onAck={onAck}
    />
  );
}
