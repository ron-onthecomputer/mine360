import { problemMessage, useEquipmentList, useProblemReports } from "@mine360/api-client";
import { formatHarare } from "@mine360/domain";
import { useMe } from "@mine360/auth";
import { ProblemReportForm, useRememberedMachines } from "@mine360/offline";
import { Badge, cn, EmptyState, ErrorState, StoredFileLink, PageHeader, panelClass, ProblemKindBadge, Skeleton, toneClass } from "@mine360/ui";
import { CircleCheckIcon, MessageSquareWarningIcon, WrenchIcon } from "lucide-react";
import { ResolveProblem } from "../components/resolve-problem";

/**
 * Problem reports (SCP-08 "Report an equipment problem"). New reports are saved on the phone
 * first and sent by the outbox, so they work with no signal (INV-22). The list shows what the
 * server has for my sections, including employees' Safety stops.
 */
export function ProblemReportsPage() {
  const reports = useProblemReports({ limit: 100 }, { refetchInterval: 30_000 });
  const me = useMe();
  const equipment = useEquipmentList({ limit: 200 });
  const machines = useRememberedMachines(me?.id, equipment.data?.items);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Problem reports" description="Breakdowns, unsafe conditions and other problems. Works without signal." />
      <section aria-labelledby="report-problem-title" className={panelClass("card", "flex flex-col gap-3")}>
        <h2 id="report-problem-title" className="text-lg font-medium">
          Report a problem
        </h2>
        <ProblemReportForm machines={machines} />
      </section>
      <section aria-labelledby="reported-title" className="flex flex-col gap-3">
        <h2 id="reported-title" className="text-lg font-medium">
          Reported in your sections
        </h2>
        {reports.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : reports.error ? (
          <ErrorState title={problemMessage(reports.error).title} message={problemMessage(reports.error).detail} onRetry={() => void reports.refetch()} />
        ) : reports.data.items.length === 0 ? (
          <EmptyState icon={MessageSquareWarningIcon} title="Nothing reported" />
        ) : (
          <ul className="flex flex-col gap-3" aria-label="Problem reports">
            {reports.data.items.map((p) => (
              <li key={p.id} className={cn(panelClass("card", "flex flex-col gap-1"), p.kind === "safety_stop" && toneClass("danger"))}>
                <div className="flex flex-wrap items-center gap-2">
                  <ProblemKindBadge kind={p.kind} />
                  {p.equipment_code ? <span className="font-bold">{p.equipment_code}</span> : null}
                  <Badge variant={p.status === "open" ? "warning" : "outline"}>
                    {p.status === "open" ? <WrenchIcon aria-hidden="true" /> : <CircleCheckIcon aria-hidden="true" />}
                    {p.status === "open" ? "Open" : "Resolved"}
                  </Badge>
                </div>
                <p>{p.description}</p>
                <p className="text-sm text-muted-foreground">
                  {p.reported_by_name} · {formatHarare(p.occurred_at)}
                </p>
                {p.photo_url ? <StoredFileLink url={p.photo_url} label="Open photo" /> : null}
                <ResolveProblem report={p} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
