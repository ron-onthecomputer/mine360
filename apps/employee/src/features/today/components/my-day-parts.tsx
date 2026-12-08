import {
  problemMessage,
  useCompleteCrewTaskMutation,
  useConfirmAssignmentMutation,
  useConfirmMyCrewAssignmentMutation,
  useIdempotentSubmit,
} from "@mine360/api-client";
import { EXCAVATOR_TASK_LABELS, formatHarare } from "@mine360/domain";
import type { MyDay } from "@mine360/schemas";
import { Badge, EstimateFigure, NeedsConnectionButton, panelClass, SeverityBadge, toast } from "@mine360/ui";
import { CircleCheckIcon, CircleDashedIcon, ClockIcon, ListChecksIcon, LogInIcon, LogOutIcon } from "lucide-react";

const STATUS = {
  no_shift: { label: "No shift today", icon: ClockIcon, variant: "outline" },
  not_clocked_in: { label: "Not clocked in", icon: LogInIcon, variant: "warning" },
  on_shift: { label: "On shift", icon: CircleCheckIcon, variant: "success" },
  clocked_out: { label: "Clocked out", icon: LogOutIcon, variant: "secondary" },
} as const;

/** Name and shift status (docs/role-scope.md §3.1): icon + word, never colour alone. */
export function ShiftStatus({ name, status }: { name: string; status: MyDay["shift_status"] }) {
  const s = STATUS[status];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-base font-medium">{name}</span>
      <Badge variant={s.variant} data-status={status}>
        <s.icon aria-hidden="true" />
        {s.label}
      </Badge>
    </div>
  );
}

/** "Confirm my assignment" (SCP-12). Needs the server (INV-23); the same key on Retry (INV-09). */
export function AssignmentConfirmation({ deploymentId, confirmedAt }: { deploymentId: string; confirmedAt: string | null }) {
  const mutation = useConfirmAssignmentMutation();
  const submit = useIdempotentSubmit();
  if (confirmedAt) {
    return (
      <p className="flex items-center gap-2 font-semibold">
        <CircleCheckIcon aria-hidden="true" className="size-5" />
        You confirmed this assignment at {formatHarare(confirmedAt, "time")}
      </p>
    );
  }
  const confirm = async () => {
    try {
      await submit.run({ deploymentId }, (idempotencyKey) => mutation.mutateAsync({ deploymentId, idempotencyKey }));
      toast.success("Assignment confirmed");
    } catch (error) {
      toast.error(problemMessage(error).detail || "Not saved");
    }
  };
  return (
    <NeedsConnectionButton size="lg" className="self-start" onClick={() => void confirm()} disabled={mutation.isPending}>
      {submit.state === "failed" ? "Not saved — Retry" : "Confirm my assignment"}
    </NeedsConnectionButton>
  );
}

/** #24: confirm the machine or job the supervisor gave me on the crew list (INV-23, INV-09). */
export function CrewAssignmentConfirmation({ shiftId, confirmedAt }: { shiftId: string; confirmedAt: string | null }) {
  const mutation = useConfirmMyCrewAssignmentMutation();
  const submit = useIdempotentSubmit();
  if (confirmedAt) {
    return (
      <p className="flex items-center gap-2 font-semibold">
        <CircleCheckIcon aria-hidden="true" className="size-5" />
        You confirmed this assignment at {formatHarare(confirmedAt, "time")}
      </p>
    );
  }
  const confirm = async () => {
    try {
      await submit.run({ shiftId }, (idempotencyKey) => mutation.mutateAsync({ shiftId, idempotencyKey }));
      toast.success("Assignment confirmed");
    } catch (error) {
      toast.error(problemMessage(error).detail || "Not saved");
    }
  };
  return (
    <NeedsConnectionButton size="lg" className="self-start" onClick={() => void confirm()} disabled={mutation.isPending}>
      {submit.state === "failed" ? "Not saved — Retry" : "Confirm my assignment"}
    </NeedsConnectionButton>
  );
}

/** #41: tick a task from the supervisor. Needs the server (INV-23); the same key on Retry. */
function TickTask({ taskId, label }: { taskId: string; label: string }) {
  const mutation = useCompleteCrewTaskMutation();
  const submit = useIdempotentSubmit();
  const tick = async () => {
    try {
      await submit.run({ taskId }, (idempotencyKey) => mutation.mutateAsync({ taskId, idempotencyKey }));
      toast.success("Task done");
    } catch (error) {
      toast.error(problemMessage(error).detail || "Not saved");
    }
  };
  return (
    <NeedsConnectionButton
      variant="outline"
      className="ml-auto min-h-11"
      aria-label={`${submit.state === "failed" ? "Retry" : "Done"}: ${label}`}
      onClick={() => void tick()}
      disabled={mutation.isPending}
    >
      {submit.state === "failed" ? "Retry" : "Done"}
    </NeedsConnectionButton>
  );
}

/** Today's tasks; the server decides what is done. Tasks from the supervisor are ticked here (#41). */
export function TasksCard({ tasks }: { tasks: MyDay["tasks"] }) {
  const done = tasks.filter((t) => t.done).length;
  return (
    <section aria-labelledby="tasks-title" className={panelClass("card", "flex flex-col gap-2")}>
      <h2 id="tasks-title" className="text-base font-medium">
        Tasks for today ({done} of {tasks.length} done)
      </h2>
      <ul className="flex flex-col gap-2">
        {tasks.map((t) => (
          <li key={t.key} className="flex min-h-11 items-center gap-3">
            {t.done ? (
              <CircleCheckIcon aria-hidden="true" className="size-6 shrink-0 text-success" />
            ) : (
              <CircleDashedIcon aria-hidden="true" className="size-6 shrink-0 text-muted-foreground" />
            )}
            <span className="flex flex-col">
              <span className={t.done ? "text-muted-foreground line-through" : "font-medium"}>{t.label}</span>
              {t.assigned_by_name ? (
                <span className="text-sm text-muted-foreground">
                  From {t.assigned_by_name}
                  {t.done_at ? ` · done by ${t.done_by_name ?? "you"} at ${formatHarare(t.done_at, "time")}` : ""}
                </span>
              ) : null}
            </span>
            <span className="sr-only">{t.done ? "(done)" : "(to do)"}</span>
            {t.id && !t.done ? <TickTask taskId={t.id} label={t.label} /> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** ADD-48: what my machine does when today, as the Site manager planned it. */
export function TaskPlanCard({ tasks }: { tasks: NonNullable<MyDay["task_plan"]> }) {
  return (
    <section aria-labelledby="task-plan-title" className={panelClass("card", "flex flex-col gap-2")}>
      <h2 id="task-plan-title" className="flex items-center gap-2 text-base font-medium">
        <ListChecksIcon aria-hidden="true" className="size-5" />
        My machine's plan
      </h2>
      <ol className="flex flex-col gap-1">
        {tasks.map((t) => (
          <li key={t.id} className="flex min-h-11 items-center gap-3">
            <span className="tabular font-semibold">
              {formatHarare(t.from_at, "time")}–{formatHarare(t.to_at, "time")}
            </span>
            <span>{t.kind === "other" ? (t.other_text ?? "Other") : EXCAVATOR_TASK_LABELS[t.kind]}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * My production progress, where it applies. Camera estimate, expected and measured stay separate
 * (INV-11); the camera feed is simulated in this MVP (INV-25).
 */
export function ProgressCard({ progress }: { progress: NonNullable<MyDay["progress"]> }) {
  return (
    <section aria-labelledby="progress-title" className={panelClass("card", "flex flex-col gap-3")}>
      <h2 id="progress-title" className="text-base font-medium">
        My progress · {progress.equipment_code}
      </h2>
      {progress.cycles_accepted !== null ? (
        <p>
          <span className="tabular text-2xl font-normal">{progress.cycles_accepted}</span> bucket cycles counted by the camera
          {progress.cycles_expected !== null ? ` (plan ${progress.cycles_expected})` : ""}
        </p>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-3">
        <EstimateFigure label="Expected output" value={progress.expected_t} />
        <EstimateFigure label="Camera estimate" value={progress.camera_estimate_t} />
        <EstimateFigure label="Measured output" value={progress.measured_t} missingPrefix="Not measured" />
      </div>
    </section>
  );
}

/** Alerts about my machine or my work only (no finances, no other people's records). */
export function MyAlertsCard({ alerts }: { alerts: MyDay["alerts"] }) {
  if (alerts.length === 0) return null;
  return (
    <section aria-labelledby="my-alerts-title" className={panelClass("card", "flex flex-col gap-2")}>
      <h2 id="my-alerts-title" className="text-base font-medium">
        Alerts for you
      </h2>
      <ul className="flex flex-col gap-3">
        {alerts.map((a) => (
          <li key={a.id} className="flex flex-col gap-1">
            <span className="flex flex-wrap items-center gap-2">
              <SeverityBadge severity={a.severity} />
              <span className="text-xs tabular-nums text-muted-foreground">{formatHarare(a.created_at)}</span>
            </span>
            <span className="font-semibold">{a.title}</span>
            <span className="text-sm text-muted-foreground">{a.body}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
