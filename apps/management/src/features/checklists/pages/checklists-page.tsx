import { problemMessage, useCrewChecklists } from "@mine360/api-client";
import { formatHarare } from "@mine360/domain";
import type { ChecklistRow, Checklist } from "@mine360/schemas";
import { Badge, EmptyState, ErrorState, PageHeader, panelClass, Skeleton } from "@mine360/ui";
import { CalendarXIcon, CircleCheckIcon, CircleDashedIcon, TriangleAlertIcon } from "lucide-react";
import { useTodayShift } from "../../shared/hooks/use-today-shift";

function Done({ label, list }: { label: string; list: Checklist | null }) {
  return list ? (
    <Badge variant="success">
      <CircleCheckIcon aria-hidden="true" />
      {label} {formatHarare(list.completed_at, "time")}
    </Badge>
  ) : (
    <Badge variant="outline">
      <CircleDashedIcon aria-hidden="true" />
      {label}: not done
    </Badge>
  );
}

function Row({ row }: { row: ChecklistRow }) {
  return (
    <li className="flex flex-col gap-2 py-3" data-concerns={row.concerns.length}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">{row.employee.name}</span>
        <span className="flex flex-wrap gap-2">
          <Done label="Start" list={row.start_of_shift} />
          <Done label="End" list={row.end_of_shift} />
        </span>
      </div>
      {row.concerns.length > 0 ? (
        <ul aria-label={`${row.employee.name}: answers of No`} className="flex flex-col gap-1">
          {row.concerns.map((c) => (
            <li key={c} className="flex items-center gap-2 text-sm font-medium text-warning-soft-foreground">
              <TriangleAlertIcon aria-hidden="true" className="size-4 shrink-0" />
              {c}
            </li>
          ))}
        </ul>
      ) : null}
      {row.end_of_shift?.handover_to_name ? <p className="text-sm text-muted-foreground">Handed over to {row.end_of_shift.handover_to_name}</p> : null}
    </li>
  );
}

function SectionChecklists({ shiftId, sectionId, sectionName }: { shiftId: string; sectionId: string; sectionName: string }) {
  const rows = useCrewChecklists(shiftId, sectionId);
  if (rows.isPending) return <Skeleton className="h-40 w-full" />;
  if (rows.isError) return <ErrorState message={problemMessage(rows.error).detail} onRetry={() => void rows.refetch()} />;
  const items = rows.data;
  const started = items.filter((r) => r.start_of_shift).length;
  const concerns = items.filter((r) => r.concerns.length > 0);
  // Every "No" first, then who has not done the checklist.
  const sorted = [...items].sort((a, b) => b.concerns.length - a.concerns.length || Number(Boolean(a.start_of_shift)) - Number(Boolean(b.start_of_shift)));
  return (
    <section aria-label={`${sectionName} checklists`} className={panelClass("card", "flex flex-col gap-2")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-medium">{sectionName}</h2>
        <p className="text-sm">
          <span className="tabular font-semibold">
            {started} of {items.length}
          </span>{" "}
          did the start-of-shift checklist
          {concerns.length > 0 ? ` · ${concerns.length} with a "No"` : ""}
        </p>
      </div>
      <ul aria-label="Crew checklists" className="flex flex-col divide-y">
        {sorted.map((r) => (
          <Row key={r.employee.id} row={r} />
        ))}
      </ul>
    </section>
  );
}

/** ADD-18: who completed their checklists, who has not, and every "No". */
export function ChecklistsPage() {
  const { shift, mySectionIds, sectionName, isPending, error, refetch } = useTodayShift();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Checklists" description="Start- and end-of-shift safety checklists of your crew. Every “No” is listed first." />
      {isPending ? (
        <Skeleton className="h-48 w-full" />
      ) : error ? (
        <ErrorState title={problemMessage(error).title} message={problemMessage(error).detail} onRetry={() => void refetch()} />
      ) : !shift ? (
        <EmptyState icon={CalendarXIcon} title="No shift planned for today" />
      ) : (
        mySectionIds.map((id) => <SectionChecklists key={id} shiftId={shift.id} sectionId={id} sectionName={sectionName(id)} />)
      )}
    </div>
  );
}
