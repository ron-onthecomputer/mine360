import { problemMessage, useInspections } from "@mine360/api-client";
import { formatHarare, harareLocalToIso, harareToday } from "@mine360/domain";
import { PRESTART_ITEMS } from "@mine360/schemas";
import { Badge, EmptyState, ErrorState, panelClass, Skeleton } from "@mine360/ui";
import { CircleCheckIcon, ListChecksIcon, WrenchIcon } from "lucide-react";
import { useSectionName } from "../../shared/hooks/use-section-name";

const ITEM_LABEL = Object.fromEntries(PRESTART_ITEMS.map((i) => [i.key, i.label])) as Record<string, string>;

/** Today's pre-start inspections, defects first. */
export function InspectionsList() {
  const today = harareToday();
  const inspections = useInspections({ from: harareLocalToIso(`${today}T00:00`), limit: 100 });
  const sectionName = useSectionName();
  if (inspections.isPending) return <Skeleton className="h-32 w-full" aria-label="Loading inspections" />;
  if (inspections.error) {
    return <ErrorState title={problemMessage(inspections.error).title} message={problemMessage(inspections.error).detail} onRetry={() => void inspections.refetch()} />;
  }
  const items = [...inspections.data.items].sort((a, b) => (a.result === b.result ? 0 : a.result === "defects" ? -1 : 1));
  if (items.length === 0) return <EmptyState icon={ListChecksIcon} title="No inspections today" />;
  return (
    <ul className="grid gap-3 lg:grid-cols-2" aria-label="Pre-start inspections today">
      {items.map((i) => (
        <li key={i.id} className={panelClass("card", "flex flex-col gap-1")}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold">{i.equipment.code}</span>
            <Badge variant={i.result === "pass" ? "success" : "destructive"}>
              {i.result === "pass" ? <CircleCheckIcon aria-hidden="true" /> : <WrenchIcon aria-hidden="true" />}
              {i.result === "pass" ? "Passed" : "Defects found"}
            </Badge>
          </div>
          {i.defects_note ? <p>{i.defects_note}</p> : null}
          {i.result === "defects" ? (
            <ul className="list-disc pl-5 text-sm">
              {i.items.filter((x) => !x.ok).map((x) => (
                <li key={x.key}>
                  {ITEM_LABEL[x.key] ?? x.key}
                  {x.note ? `: ${x.note}` : ""}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="text-sm text-muted-foreground">
            {sectionName(i.section_id)} · {i.inspected_by_name} · {formatHarare(i.inspected_at)}
          </p>
        </li>
      ))}
    </ul>
  );
}
