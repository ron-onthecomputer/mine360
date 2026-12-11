import { useCrewTasks } from "@mine360/api-client";
import { ErrorState, Skeleton } from "@mine360/ui";
import { TaskTimingBadge } from "../../crew/components/task-timing";
import { taskWhereWhen } from "../../crew/lib/task";

/**
 * ADD-75: people's timed tasks happening now, then the ones past their finish and not ticked, then
 * the next ones. Untimed tasks stay on the crew page. Timing comes from the server.
 */
export function TasksNow({ shiftId }: { shiftId: string | null | undefined }) {
  const tasks = useCrewTasks(shiftId, undefined, { refetchInterval: 60_000 });
  if (!shiftId) return null;
  if (tasks.isPending) return <Skeleton className="h-16 w-full" aria-label="Loading people's tasks" />;
  if (tasks.error) return <ErrorState message="People's tasks could not be loaded." onRetry={() => void tasks.refetch()} />;
  const order = { in_progress: 0, overdue: 1, scheduled: 2 } as const;
  const timed = (tasks.data ?? [])
    .flatMap((t) => (t.timing === "in_progress" || t.timing === "overdue" || t.timing === "scheduled" ? [{ t, rank: order[t.timing] }] : []))
    .sort((a, b) => a.rank - b.rank || (a.t.starts_at ?? "").localeCompare(b.t.starts_at ?? ""))
    .slice(0, 8);
  return (
    <section aria-label="People's timed tasks" className="flex flex-col gap-2">
      <h3 className="font-semibold">People's timed tasks</h3>
      {timed.length === 0 ? (
        <p className="text-sm text-muted-foreground">No timed task is due now or later today.</p>
      ) : (
        <ul className="flex flex-col divide-y">
          {timed.map(({ t }) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span className="flex flex-col">
                <span className="font-semibold">
                  {t.employee?.name ?? "Whole crew"}: {t.title}
                </span>
                <span className="text-muted-foreground">{taskWhereWhen(t)}</span>
              </span>
              <TaskTimingBadge task={t} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
