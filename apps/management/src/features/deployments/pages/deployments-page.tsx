import { problemMessage, useDeployments } from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { formatHarare, nextDeploymentAction } from "@mine360/domain";
import { DEPLOYMENT_STATUSES, DeploymentStatus } from "@mine360/schemas";
import { ACTION_TILE_CLASS, Button, EmptyState, ErrorState, PageHeader, Skeleton, StatusBadge } from "@mine360/ui";
import { ChevronRightIcon, SendIcon, TruckIcon } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { useTodayShift } from "../../shared/hooks/use-today-shift";

const FILTER_LABELS: Record<DeploymentStatus | "all", string> = {
  all: "All",
  released: "Released",
  departed: "Departed",
  working: "Working",
  paused: "Paused",
  finished: "Finished",
  returned: "Returned",
  cancelled: "Cancelled",
};

export function DeploymentsPage() {
  const [params, setParams] = useSearchParams();
  const parsed = DeploymentStatus.safeParse(params.get("status"));
  const status = parsed.success ? parsed.data : undefined;
  const deployments = useDeployments({ status, limit: 200 });
  const { sectionName } = useTodayShift();
  const items = [...(deployments.data?.items ?? [])].sort((a, b) => b.planned_start_at.localeCompare(a.planned_start_at));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Deployments"
        description="Machines released in your sections, newest first."
        actions={
          <RequirePermission perm="deployment.release">
            <Button asChild size="lg">
              <Link to="/deployments/release">
                <SendIcon aria-hidden="true" />
                Release a machine
              </Link>
            </Button>
          </RequirePermission>
        }
      />
      <nav aria-label="Filter by status" className="-mx-1 overflow-x-auto px-1">
        <ul className="flex gap-2 pb-1">
          {(["all", ...DEPLOYMENT_STATUSES] as const).map((value) => {
            const active = (status ?? "all") === value;
            return (
              <li key={value}>
                <Button
                  variant={active ? "default" : "outline"}
                  aria-pressed={active}
                  onClick={() => setParams(value === "all" ? {} : { status: value }, { replace: true })}
                >
                  {FILTER_LABELS[value]}
                </Button>
              </li>
            );
          })}
        </ul>
      </nav>

      {deployments.isPending ? (
        <Skeleton className="h-48 w-full" />
      ) : deployments.isError ? (
        <ErrorState
          title={problemMessage(deployments.error).title}
          message={problemMessage(deployments.error).detail}
          onRetry={() => void deployments.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState icon={TruckIcon} title={status ? `No ${FILTER_LABELS[status].toLowerCase()} deployments` : "No deployments yet"} />
      ) : (
        <ul aria-label="Deployments" className="flex flex-col gap-2">
          {items.map((d) => (
            <li key={d.id}>
              <Link
                to={`/deployments/${d.id}`}
                className={ACTION_TILE_CLASS}
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-base font-medium">{d.primary_equipment.code}</span>
                    <StatusBadge status={d.status} />
                  </div>
                  <span className="text-sm">
                    {d.operator.name} · {sectionName(d.section_id)}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    Planned {formatHarare(d.planned_start_at)}–{formatHarare(d.planned_finish_at)} · Next: {nextDeploymentAction(d.status).label}
                  </span>
                </div>
                <ChevronRightIcon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
