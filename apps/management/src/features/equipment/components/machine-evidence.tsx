import { useInspections, useProblemReports } from "@mine360/api-client";
import { formatHarare, harareLocalToIso } from "@mine360/domain";
import type { Deployment } from "@mine360/schemas";
import { Badge, panelClass, ProblemKindBadge, Skeleton, StoredFileLink } from "@mine360/ui";
import { CircleCheckIcon, WrenchIcon } from "lucide-react";
import { addDays } from "../../shared/lib/dates";

/**
 * #10 (SCP-02): one machine's evidence for the day behind its figures: every pre-start check of
 * the primary and support machines, and the problem reports against them with their photos.
 * Times and sources are in the row above (INV-01/02).
 */
export function MachineEvidence({ deployment, date }: { deployment: Deployment; date: string }) {
  const period = { from: harareLocalToIso(`${date}T00:00`), to: harareLocalToIso(`${addDays(date, 1)}T00:00`) };
  const inspections = useInspections({ ...period, limit: 200 });
  const problems = useProblemReports({ limit: 200 });
  const ids = new Set([deployment.primary_equipment.id, ...deployment.support_equipment.map((s) => s.id)]);
  const codes = new Set([deployment.primary_equipment.code, ...deployment.support_equipment.map((s) => s.code)]);
  const checks = (inspections.data?.items ?? []).filter((i) => ids.has(i.equipment.id));
  const reports = (problems.data?.items ?? []).filter(
    (p) => p.equipment_code && codes.has(p.equipment_code) && p.occurred_at >= period.from && p.occurred_at < period.to,
  );
  return (
    <section aria-label="Evidence for this machine" className="grid gap-3 lg:grid-cols-2">
      <div className={panelClass("card", "flex flex-col gap-2")}>
        <h3 className="text-base font-medium">Pre-start inspections</h3>
        {inspections.isPending ? (
          <Skeleton className="h-12 w-full" />
        ) : checks.length === 0 ? (
          <p className="text-sm text-muted-foreground">No inspection recorded this day.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {checks.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-2">
                <span className="font-mono font-semibold">{i.equipment.code}</span>
                {i.result === "pass" ? (
                  <Badge variant="success">
                    <CircleCheckIcon aria-hidden="true" />
                    Passed
                  </Badge>
                ) : (
                  <Badge variant="warning">
                    <WrenchIcon aria-hidden="true" />
                    Defects
                  </Badge>
                )}
                <span className="text-muted-foreground">
                  {formatHarare(i.inspected_at, "time")} by {i.inspected_by_name}
                </span>
                {i.defects_note ? <span className="basis-full">{i.defects_note}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className={panelClass("card", "flex flex-col gap-2")}>
        <h3 className="text-base font-medium">Problem reports</h3>
        {problems.isPending ? (
          <Skeleton className="h-12 w-full" />
        ) : reports.length === 0 ? (
          <p className="text-sm text-muted-foreground">No problem reported against these machines this day.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {reports.map((p) => (
              <li key={p.id} className="flex flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2">
                  <ProblemKindBadge kind={p.kind} />
                  <span className="font-mono font-semibold">{p.equipment_code}</span>
                  <span className="text-muted-foreground">
                    {formatHarare(p.occurred_at, "time")} · {p.reported_by_name} · {p.status === "open" ? "Open" : "Resolved"}
                  </span>
                </span>
                <span>{p.description}</span>
                {p.photo_url ? <StoredFileLink url={p.photo_url} label="Open the photo" /> : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
