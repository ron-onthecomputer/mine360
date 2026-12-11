import { problemMessage, useProblemReports } from "@mine360/api-client";
import { formatHarare } from "@mine360/domain";
import { Badge, cn, EmptyState, ErrorState, panelClass, ProblemKindBadge, Skeleton, StoredFileLink, toneClass } from "@mine360/ui";
import { CircleCheckIcon, MessageSquareWarningIcon, WrenchIcon } from "lucide-react";
import { ProblemLoss } from "../../shared/components/problem-loss";
import { ResolveProblem } from "../../shared/components/resolve-problem";
import { useSectionName } from "../../shared/hooks/use-section-name";

/** Problem reports, breakdowns, unsafe conditions and Safety stops (SCP-13). */
export function ProblemReportsList() {
  const reports = useProblemReports({ limit: 100 }, { refetchInterval: 30_000 });
  const sectionName = useSectionName();
  if (reports.isPending) return <Skeleton className="h-32 w-full" aria-label="Loading problem reports" />;
  if (reports.error) {
    return <ErrorState title={problemMessage(reports.error).title} message={problemMessage(reports.error).detail} onRetry={() => void reports.refetch()} />;
  }
  if (reports.data.items.length === 0) return <EmptyState icon={MessageSquareWarningIcon} title="No problems reported" />;
  return (
    <ul className={panelClass("list", "flex flex-col")} aria-label="Problem reports">
      {reports.data.items.map((p) => (
        <li key={p.id} className={cn("flex flex-col gap-1 p-4", p.kind === "safety_stop" && toneClass("danger"))}>
          <div className="flex flex-wrap items-center gap-2">
            <ProblemKindBadge kind={p.kind} />
            {p.equipment_code ? <span className="font-semibold">{p.equipment_code}</span> : null}
            <Badge variant={p.status === "open" ? "warning" : "outline"}>
              {p.status === "open" ? <WrenchIcon aria-hidden="true" /> : <CircleCheckIcon aria-hidden="true" />}
              {p.status === "open" ? "Open" : "Resolved"}
            </Badge>
          </div>
          <p>{p.description}</p>
          <p className="text-sm text-muted-foreground">
            {sectionName(p.section_id)} · {p.reported_by_name} · happened {formatHarare(p.occurred_at)} · received {formatHarare(p.received_at)}
            {p.lat != null && p.lon != null ? ` · location ${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}` : ""}
          </p>
          {p.photo_url ? <StoredFileLink url={p.photo_url} label="Open photo" /> : null}
          <ProblemLoss report={p} />
          <ResolveProblem report={p} />
        </li>
      ))}
    </ul>
  );
}
