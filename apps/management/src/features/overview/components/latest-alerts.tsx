import { useNotifications } from "@mine360/api-client";
import { formatHarare } from "@mine360/domain";
import type { Notification } from "@mine360/schemas";
import { Badge, EmptyState, ErrorState, Skeleton } from "@mine360/ui";
import { BellIcon, CircleAlertIcon, InfoIcon, TriangleAlertIcon } from "lucide-react";
import { Link } from "react-router";
import { managementLink } from "../../shared/lib/links";

const SEVERITY = {
  critical: { label: "Critical", icon: CircleAlertIcon, variant: "destructive" },
  warning: { label: "Warning", icon: TriangleAlertIcon, variant: "warning" },
  info: { label: "Info", icon: InfoIcon, variant: "info" },
} as const;

function AlertRow({ n }: { n: Notification }) {
  const { label, icon: Icon, variant } = SEVERITY[n.severity];
  const to = managementLink(n.link);
  return (
    <li className="flex flex-col gap-1 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={variant}>
          <Icon aria-hidden="true" />
          {label}
        </Badge>
        <span className="text-xs text-muted-foreground tabular-nums">{formatHarare(n.created_at)}</span>
        {n.acked_at ? <span className="text-xs text-muted-foreground">· acknowledged</span> : null}
      </div>
      <p className="font-semibold">{to ? <Link to={to} className="underline underline-offset-4">{n.title}</Link> : n.title}</p>
      <p className="text-sm text-muted-foreground">{n.body}</p>
    </li>
  );
}

/** The newest alerts, linked to the page that shows the record. */
export function LatestAlerts() {
  const alerts = useNotifications({ limit: 6 });
  if (alerts.isPending) return <Skeleton className="h-48 w-full" aria-label="Loading alerts" />;
  if (alerts.error) return <ErrorState message={alerts.error.message} onRetry={() => void alerts.refetch()} />;
  if (alerts.data.items.length === 0) return <EmptyState icon={BellIcon} title="No alerts" />;
  return (
    <ul className="divide-y divide-border">
      {alerts.data.items.map((n) => (
        <AlertRow key={n.id} n={n} />
      ))}
    </ul>
  );
}
