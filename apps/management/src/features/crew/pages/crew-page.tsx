import { zodResolver } from "@hookform/resolvers/zod";
import {
  applyServerErrors,
  problemMessage,
  useAssignCrewMutation,
  useConfirmCrewListMutation,
  useCreateCrewTaskMutation,
  useCrewList,
  useCrewTasks,
  useEquipmentList,
  useIdempotentSubmit,
} from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { formatHarare, harareLocalToIso } from "@mine360/domain";
import { CrewAssignForm, CrewTaskForm, type CrewRow } from "@mine360/schemas";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorState,
  fieldAria,
  FormRow,
  Input,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  PageHeader,
  panelClass,
  Skeleton,
  toast,
} from "@mine360/ui";
import { CalendarXIcon, CircleCheckIcon, CircleDashedIcon, ClipboardListIcon, ListTodoIcon, PencilIcon } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { TaskTimingBadge } from "../components/task-timing";
import { taskWhereWhen } from "../lib/task";
import { useTodayShift } from "../../shared/hooks/use-today-shift";

const ATTENDANCE_WORDS = { present: "Present", late: "Late", absent: "Absent", leave: "On leave" } as const;

function AssignDialog({ shiftId, sectionId, row, onClose }: { shiftId: string; sectionId: string; row: CrewRow; onClose: () => void }) {
  const machines = useEquipmentList({ limit: 200 });
  const mine = (machines.data?.items ?? []).filter((m) => m.section_id === sectionId);
  const current = row.assignment?.source === "crew_list" ? row.assignment : null;
  const form = useForm<CrewAssignForm>({
    resolver: zodResolver(CrewAssignForm),
    defaultValues: { equipment_id: current?.equipment?.id ?? "", task: current?.task ?? "" },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useAssignCrewMutation();
  const submit = useIdempotentSubmit();
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { section_id: sectionId, equipment_id: v.equipment_id || null, ...(v.task ? { task: v.task } : {}) };
    const variables = { shiftId, employeeId: row.employee.id, body };
    try {
      await submit.run(variables, (idempotencyKey) => mutation.mutateAsync({ ...variables, idempotencyKey }));
      toast.success(`${row.employee.name}'s assignment saved. They confirm it on their phone.`);
      onClose();
    } catch (error) {
      applyServerErrors(error, form.setError, { fields: ["equipment_id", "task"] });
    }
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Assign {row.employee.name}</DialogTitle>
            <DialogDescription>{row.job ?? "No job title"}. Give a machine, a job, or both.</DialogDescription>
          </DialogHeader>
          <FormRow id="crew-machine" label="Machine" error={errors.equipment_id?.message}>
            <NativeSelect className="w-full" {...fieldAria("crew-machine", errors.equipment_id?.message)} {...form.register("equipment_id")}>
              <NativeSelectOption value="">No machine</NativeSelectOption>
              {mine.map((m) => (
                <NativeSelectOption key={m.id} value={m.id}>
                  {m.code}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FormRow>
          <FormRow id="crew-task" label="Job for the shift" error={errors.task?.message} hint="For example: Haul to the wash plant, Clear the haul road">
            <Input {...fieldAria("crew-task", errors.task?.message)} {...form.register("task")} />
          </FormRow>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <NeedsConnectionButton type="submit" disabled={isSubmitting}>
              Save assignment
            </NeedsConnectionButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AssignmentCell({ row }: { row: CrewRow }) {
  const a = row.assignment;
  if (!a) return <span className="text-sm text-muted-foreground">Nothing assigned</span>;
  const what = [a.equipment?.code, a.task].filter(Boolean).join(" · ");
  return (
    <span className="flex flex-wrap items-center gap-2 text-sm">
      <span className="font-semibold">{what}</span>
      <Badge variant="outline">{a.source === "release" ? "From the release" : "Crew list"}</Badge>
      {a.confirmed_at ? (
        <Badge variant="success">
          <CircleCheckIcon aria-hidden="true" />
          Confirmed {formatHarare(a.confirmed_at, "time")}
        </Badge>
      ) : (
        <Badge variant="warning">
          <CircleDashedIcon aria-hidden="true" />
          Not confirmed yet
        </Badge>
      )}
    </span>
  );
}

/** #24: every present worker gets a machine or a job; the supervisor confirms the list. */
function CrewListPanel({ shiftId, sectionId, sectionName }: { shiftId: string; sectionId: string; sectionName: string }) {
  const crew = useCrewList(shiftId, sectionId);
  const confirm = useConfirmCrewListMutation();
  const submit = useIdempotentSubmit();
  const [editing, setEditing] = useState<CrewRow | null>(null);
  if (crew.isPending) return <Skeleton className="h-48 w-full" />;
  if (crew.isError) return <ErrorState message={problemMessage(crew.error).detail} onRetry={() => void crew.refetch()} />;
  const list = crew.data;
  const onConfirm = async () => {
    try {
      await submit.run({ shiftId, sectionId }, (idempotencyKey) => confirm.mutateAsync({ shiftId, sectionId, idempotencyKey }));
      toast.success(`${sectionName} crew list confirmed`);
    } catch (error) {
      toast.error(problemMessage(error).detail);
    }
  };
  return (
    <section aria-label={`${sectionName} crew list`} className={panelClass("card", "flex flex-col gap-3")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-medium">{sectionName} crew list</h2>
        {list.confirmed_at ? (
          <Badge variant="success">
            <CircleCheckIcon aria-hidden="true" />
            Confirmed by {list.confirmed_by_name} at {formatHarare(list.confirmed_at, "time")}
          </Badge>
        ) : (
          <RequirePermission perm="attendance.mark">
            <NeedsConnectionButton onClick={() => void onConfirm()} disabled={confirm.isPending}>
              <CircleCheckIcon aria-hidden="true" />
              {submit.state === "failed" ? "Not saved — Retry" : "Confirm the crew list"}
            </NeedsConnectionButton>
          </RequirePermission>
        )}
      </div>
      <ul aria-label="Crew" className="flex flex-col divide-y">
        {list.items.map((row) => (
          <li key={row.employee.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="flex min-w-48 flex-col">
              <span className="font-semibold">{row.employee.name}</span>
              <span className="text-sm text-muted-foreground">
                {row.job ?? "No job title"} · {row.attendance_status ? ATTENDANCE_WORDS[row.attendance_status] : "Attendance not marked"}
              </span>
            </span>
            <AssignmentCell row={row} />
            {row.assignment?.source !== "release" ? (
              <RequirePermission perm="attendance.mark">
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  aria-label={`${row.assignment ? "Change" : "Assign"} ${row.employee.name}`}
                  onClick={() => setEditing(row)}
                >
                  <PencilIcon aria-hidden="true" />
                  {row.assignment ? "Change" : "Assign"}
                </Button>
              </RequirePermission>
            ) : null}
          </li>
        ))}
      </ul>
      {editing ? <AssignDialog shiftId={shiftId} sectionId={sectionId} row={editing} onClose={() => setEditing(null)} /> : null}
    </section>
  );
}

/** #41: tasks for one worker or the whole crew; the worker ticks them done. No photo proof. */
function TasksPanel({ shiftId, sectionId, sectionName }: { shiftId: string; sectionId: string; sectionName: string }) {
  const tasks = useCrewTasks(shiftId, sectionId);
  const crew = useCrewList(shiftId, sectionId);
  const machines = useEquipmentList({ limit: 200 });
  const form = useForm<CrewTaskForm>({ resolver: zodResolver(CrewTaskForm), defaultValues: { employee_id: "", title: "", location: "", equipment_id: "", starts_at: "", ends_at: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateCrewTaskMutation();
  const submit = useIdempotentSubmit();
  const onSubmit = form.handleSubmit(async (v) => {
    const body = {
      section_id: sectionId,
      title: v.title,
      ...(v.employee_id ? { employee_id: v.employee_id } : {}),
      ...(v.location?.trim() ? { location: v.location.trim() } : {}),
      ...(v.equipment_id ? { equipment_id: v.equipment_id } : {}),
      // ADD-75: a timed task sends both times (Harare local → UTC).
      ...(v.starts_at && v.ends_at ? { starts_at: harareLocalToIso(v.starts_at), ends_at: harareLocalToIso(v.ends_at) } : {}),
    };
    try {
      await submit.run({ shiftId, body }, (idempotencyKey) => mutation.mutateAsync({ shiftId, body, idempotencyKey }));
      toast.success("Task given");
      form.reset({ employee_id: v.employee_id, title: "", location: "", equipment_id: "", starts_at: "", ends_at: "" });
      submit.reset();
    } catch (error) {
      applyServerErrors(error, form.setError, { fields: ["employee_id", "title", "location", "equipment_id", "starts_at", "ends_at"] });
    }
  });
  const items = tasks.data ?? [];
  return (
    <section aria-label={`${sectionName} tasks`} className={panelClass("card", "flex flex-col gap-3")}>
      <h2 className="flex items-center gap-2 text-lg font-medium">
        <ListTodoIcon aria-hidden="true" className="size-5" />
        {sectionName} tasks
      </h2>
      <RequirePermission perm="task.assign">
        <form onSubmit={onSubmit} noValidate aria-label="Give a task" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[14rem_1fr_1fr_10rem] lg:items-end">
          <FormRow id="task-for" label="For" error={errors.employee_id?.message}>
            <NativeSelect className="w-full" {...fieldAria("task-for", errors.employee_id?.message)} {...form.register("employee_id")}>
              <NativeSelectOption value="">The whole crew</NativeSelectOption>
              {(crew.data?.items ?? []).map((r) => (
                <NativeSelectOption key={r.employee.id} value={r.employee.id}>
                  {r.employee.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FormRow>
          <FormRow id="task-title" label="Task" error={errors.title?.message}>
            <Input {...fieldAria("task-title", errors.title?.message)} {...form.register("title")} />
          </FormRow>
          <FormRow id="task-where" label="Where (optional)" error={errors.location?.message}>
            <Input autoComplete="off" {...fieldAria("task-where", errors.location?.message)} {...form.register("location")} />
          </FormRow>
          <FormRow id="task-machine" label="Machine (optional)" error={errors.equipment_id?.message}>
            <NativeSelect className="w-full" {...fieldAria("task-machine", errors.equipment_id?.message)} {...form.register("equipment_id")}>
              <NativeSelectOption value="">No machine</NativeSelectOption>
              {(machines.data?.items ?? []).map((m) => (
                <NativeSelectOption key={m.id} value={m.id}>
                  {m.code}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FormRow>
          <FormRow id="task-start" label="Starts (optional)" error={errors.starts_at?.message}>
            <Input type="datetime-local" {...fieldAria("task-start", errors.starts_at?.message)} {...form.register("starts_at")} />
          </FormRow>
          <FormRow id="task-end" label="Finishes (optional)" error={errors.ends_at?.message}>
            <Input type="datetime-local" {...fieldAria("task-end", errors.ends_at?.message)} {...form.register("ends_at")} />
          </FormRow>
          <NeedsConnectionButton type="submit" disabled={isSubmitting}>
            Give task
          </NeedsConnectionButton>
        </form>
      </RequirePermission>
      {tasks.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No tasks given this shift.</p>
      ) : (
        <ul aria-label="Tasks" className="flex flex-col divide-y">
          {items.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="flex flex-col">
                <span className="font-semibold">{t.title}</span>
                {taskWhereWhen(t) ? <span className="text-sm">{taskWhereWhen(t)}</span> : null}
                <span className="text-sm text-muted-foreground">
                  {t.employee ? `For ${t.employee.name}` : "For the whole crew"} · given by {t.created_by_name} at {formatHarare(t.created_at, "time")}
                </span>
              </span>
              <TaskTimingBadge task={t} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Crew list and tasks for today's shift (#24, #41). */
export function CrewPage() {
  const { shift, mySectionIds, sectionName, isPending, error, refetch } = useTodayShift();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Crew list and tasks"
      />
      {isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : error ? (
        <ErrorState title={problemMessage(error).title} message={problemMessage(error).detail} onRetry={() => void refetch()} />
      ) : !shift ? (
        <EmptyState icon={CalendarXIcon} title="No shift planned for today" />
      ) : mySectionIds.length === 0 ? (
        <EmptyState icon={ClipboardListIcon} title="You have no sections" />
      ) : (
        mySectionIds.map((id) => (
          <div key={id} className="flex flex-col gap-4">
            <CrewListPanel shiftId={shift.id} sectionId={id} sectionName={sectionName(id)} />
            <TasksPanel shiftId={shift.id} sectionId={id} sectionName={sectionName(id)} />
          </div>
        ))
      )}
    </div>
  );
}
