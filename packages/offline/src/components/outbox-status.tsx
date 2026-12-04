import { Badge, cn } from "@mine360/ui";
import { CircleAlertIcon, CircleCheckIcon, ClockIcon, InboxIcon, LoaderCircleIcon } from "lucide-react";
import { Link } from "react-router";
import { OUTBOX_STATUS_LABELS } from "../labels";
import type { OutboxStatus } from "../outbox-db";
import { useOutbox } from "../outbox-context";

/** One item's status as icon + words (never colour alone). */
export function OutboxStatusBadge({ status, className }: { status: OutboxStatus; className?: string }) {
  const view = {
    pending: { variant: "warning", icon: ClockIcon },
    sending: { variant: "info", icon: LoaderCircleIcon },
    sent: { variant: "success", icon: CircleCheckIcon },
    rejected: { variant: "destructive", icon: CircleAlertIcon },
  } as const;
  const { variant, icon: Icon } = view[status];
  return (
    <Badge variant={variant} data-status={status} className={className}>
      <Icon aria-hidden="true" className={status === "sending" ? "animate-spin" : undefined} />
      <span>{OUTBOX_STATUS_LABELS[status]}</span>
    </Badge>
  );
}

export interface OutboxStatusChipProps {
  /** The outbox page. Default "/outbox". */
  to?: string;
  className?: string;
}

/**
 * Top-bar chip (INV-22): "Waiting to send (n)", or "Needs attention (n)" when something was
 * rejected. With nothing waiting it shrinks to an icon link to the outbox. 44 px touch target.
 */
export function OutboxStatusChip({ to = "/outbox", className }: OutboxStatusChipProps) {
  const { counts } = useOutbox();
  const { waiting, rejected } = counts;
  const label =
    waiting > 0
      ? `Waiting to send (${waiting})`
      : rejected > 0
        ? `Needs attention (${rejected})`
        : null;
  const tone = rejected > 0 ? "border-destructive/50 bg-danger-soft text-danger-soft-foreground" : "border-warning/40 bg-warning-soft text-warning-soft-foreground";

  return (
    <Link
      to={to}
      data-waiting={waiting}
      data-rejected={rejected}
      aria-label={label ? `Outbox: ${label}${waiting > 0 && rejected > 0 ? `, ${rejected} need attention` : ""}` : "Outbox: nothing waiting to send"}
      className={cn(
        "inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 border px-2 text-xs font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring",
        label ? tone : "border-transparent text-muted-foreground hover:bg-accent",
        className,
      )}
    >
      {rejected > 0 ? <CircleAlertIcon aria-hidden="true" className="size-4" /> : <InboxIcon aria-hidden="true" className="size-4" />}
      {label ? <span aria-hidden="true">{label}</span> : null}
    </Link>
  );
}
