import { BellIcon, CheckIcon, CircleAlertIcon, InfoIcon, TriangleAlertIcon, type LucideIcon } from "lucide-react";
import { Link } from "react-router";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

export interface BellNotification {
  id: string;
  title: string;
  body: string;
  severity: "info" | "warning" | "critical";
  /** Already formatted for Africa/Harare. */
  when: string;
  link?: string | null;
  acked: boolean;
}

export interface NotificationBellProps {
  items: BellNotification[];
  isLoading?: boolean;
  error?: string | null;
  /** Ids being acknowledged right now. */
  pendingIds?: ReadonlySet<string>;
  /** Acknowledging needs the server; the button is disabled while offline. */
  canAck?: boolean;
  onAck: (id: string) => void;
}

const SEVERITY: Record<BellNotification["severity"], { label: string; icon: LucideIcon; className: string }> = {
  critical: { label: "Critical", icon: CircleAlertIcon, className: "border-destructive/40 bg-danger-soft text-danger-soft-foreground" },
  warning: { label: "Warning", icon: TriangleAlertIcon, className: "border-warning/40 bg-warning-soft text-warning-soft-foreground" },
  info: { label: "Info", icon: InfoIcon, className: "border-info/40 bg-info-soft text-info-soft-foreground" },
};

/** Top-bar bell with a popover list; each unacknowledged item can be acknowledged. */
export function NotificationBell({ items, isLoading, error, pendingIds, canAck = true, onAck }: NotificationBellProps) {
  const unread = items.filter((n) => !n.acked).length;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-round" className="relative" aria-label={`Notifications, ${unread} not acknowledged`}>
          <BellIcon aria-hidden="true" />
          {unread > 0 ? (
            <span
              aria-hidden="true"
              className="absolute -top-0.5 -right-0.5 min-w-5 rounded-full bg-brand px-1 text-center text-xs font-bold text-brand-foreground"
            >
              {unread > 99 ? "99+" : unread}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 max-w-[calc(100vw-2rem)] gap-0 overflow-hidden p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <h2 className="text-base font-semibold">Notifications</h2>
          <span className="text-xs text-muted-foreground">{unread} not acknowledged</span>
        </div>
        {error ? (
          <p className="p-3 text-sm text-destructive">{error}</p>
        ) : isLoading ? (
          <p className="p-3 text-sm text-muted-foreground">Loading…</p>
        ) : items.length === 0 ? (
          <p className="p-3 text-sm text-muted-foreground">No notifications.</p>
        ) : (
          <div className="max-h-[min(28rem,70dvh)] overflow-y-auto overscroll-contain">
            <ul aria-label="Notifications" className="divide-y">
              {items.map((n) => {
                const s = SEVERITY[n.severity];
                return (
                  <li key={n.id} className={cn("flex flex-col gap-1 px-3 py-2", n.acked && "opacity-80")}>
                    <div className="flex items-center gap-2">
                      <span className={cn("inline-flex items-center gap-1 border px-1.5 text-xs font-semibold uppercase tracking-wide", s.className)}>
                        <s.icon aria-hidden="true" className="size-3" />
                        {s.label}
                      </span>
                      <time className="text-xs text-muted-foreground">{n.when}</time>
                    </div>
                    <p className="text-sm font-semibold">
                      {n.link ? (
                        <Link to={n.link} className="underline-offset-4 hover:underline">
                          {n.title}
                        </Link>
                      ) : (
                        n.title
                      )}
                    </p>
                    <p className="text-sm text-muted-foreground">{n.body}</p>
                    <div>
                      {n.acked ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-success-soft-foreground">
                          <CheckIcon aria-hidden="true" className="size-3" />
                          Acknowledged
                        </span>
                      ) : (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={!canAck || pendingIds?.has(n.id)}
                          onClick={() => onAck(n.id)}
                          aria-label={`Acknowledge: ${n.title}`}
                        >
                          {canAck ? (pendingIds?.has(n.id) ? "Saving…" : "Acknowledge") : "Needs connection"}
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
