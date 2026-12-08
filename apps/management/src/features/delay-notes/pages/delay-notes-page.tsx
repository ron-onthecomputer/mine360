import { useDelayNotes, useDeployments } from "@mine360/api-client";
import { formatHarare } from "@mine360/domain";
import { DelayNoteForm, OutboxList, type DelayNoteDeploymentOption } from "@mine360/offline";
import { Badge, EmptyState, ErrorState, PageHeader, panelClass, Skeleton } from "@mine360/ui";
import { Clock3Icon } from "lucide-react";
import { useMemo } from "react";
import { useSearchParams } from "react-router";
import { useTodayShift } from "../../shared/hooks/use-today-shift";

const STATUS_WORDS = {
  released: "Released",
  departed: "Departed",
  working: "Working",
  paused: "Paused",
  finished: "Finished",
  returned: "Returned",
  cancelled: "Cancelled",
} as const;

/**
 * Delay notes (INV-22): saved on the phone first and sent by the outbox, so they work with no
 * signal in the pit. `?deployment=` pre-selects one (link from a deployment page).
 */
export function DelayNotesPage() {
  const { shift, mySectionIds, sectionName, isPending, error, refetch } = useTodayShift();
  const deployments = useDeployments({ shift_id: shift?.id, limit: 200 }, { enabled: Boolean(shift) });
  const notes = useDelayNotes({ limit: 100 });
  const [params] = useSearchParams();

  const options: DelayNoteDeploymentOption[] = useMemo(
    () =>
      (deployments.data?.items ?? [])
        .filter((d) => d.status !== "cancelled" && mySectionIds.includes(d.section_id))
        .sort((a, b) => a.primary_equipment.code.localeCompare(b.primary_equipment.code))
        .map((d) => ({
          id: d.id,
          label: `${d.primary_equipment.code} · ${d.operator.name} · ${STATUS_WORDS[d.status]} · ${sectionName(d.section_id)}`,
        })),
    [deployments.data, mySectionIds, sectionName],
  );
  const preselect = params.get("deployment") ?? undefined;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Delay notes" description="Note what held a machine up. Works without signal: the note is saved on this phone and sends by itself." />
      {isPending || (shift && deployments.isPending) ? (
        <Skeleton className="h-64 w-full" aria-label="Loading today's deployments" />
      ) : error || deployments.error ? (
        <ErrorState
          message={(error ?? deployments.error)?.message}
          onRetry={() => {
            void refetch();
            void deployments.refetch();
          }}
        />
      ) : options.length === 0 ? (
        <EmptyState icon={Clock3Icon} title="No deployments in your sections today" description="Delay notes are written against a deployment." />
      ) : (
        <DelayNoteForm key={preselect ?? "none"} deployments={options} defaultDeploymentId={options.some((o) => o.id === preselect) ? preselect : undefined} />
      )}
      <section aria-labelledby="sent-notes-title" className="flex flex-col gap-3">
        <h2 id="sent-notes-title" className="text-lg font-medium">
          Delay notes in your sections
        </h2>
        {notes.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : notes.error ? (
          <ErrorState message={notes.error.message} onRetry={() => void notes.refetch()} />
        ) : notes.data.items.length === 0 ? (
          <EmptyState icon={Clock3Icon} title="No delay notes received" />
        ) : (
          <ul className="flex flex-col gap-3" aria-label="Delay notes">
            {notes.data.items.map((n) => (
              <li key={n.id} className={panelClass("card", "flex flex-col gap-1")}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold">{n.equipment_code}</span>
                  {n.late ? <Badge variant="warning">Received late</Badge> : null}
                </div>
                <p>{n.reason}</p>
                <p className="text-sm text-muted-foreground">
                  {n.reported_by_name} · happened {formatHarare(n.occurred_at)} · received {formatHarare(n.received_at)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
      <OutboxList endpoints={["delay-notes"]} title="Your delay notes on this phone" emptyText="No delay notes saved on this phone yet." />
    </div>
  );
}
