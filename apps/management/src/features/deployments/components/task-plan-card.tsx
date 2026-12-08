import { zodResolver } from "@hookform/resolvers/zod";
import { problemMessage, useSetTaskPlanMutation, useTaskPlan } from "@mine360/api-client";
import { usePermission } from "@mine360/auth";
import { EXCAVATOR_TASK_LABELS, formatHarare, harareLocalToIso, isoToHarareLocal } from "@mine360/domain";
import { EXCAVATOR_TASK_KINDS, TaskPlanForm, type Deployment } from "@mine360/schemas";
import {
  Button,
  ErrorState,
  fieldAria,
  FormRow,
  Input,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  panelClass,
  SaveStateIndicator,
  Skeleton,
  toast,
} from "@mine360/ui";
import { ListChecksIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { useActionSubmit } from "../../shared/hooks/use-action-submit";

const toFormPath = (path: string) => path.replace(/\[(\d+)\]/g, ".$1");

function TaskPlanEditor({ deployment, initial, onDone }: { deployment: Deployment; initial: TaskPlanForm["tasks"]; onDone: () => void }) {
  const windowFrom = isoToHarareLocal(deployment.planned_start_at);
  const windowTo = isoToHarareLocal(deployment.planned_finish_at);
  const form = useForm<TaskPlanForm>({
    resolver: zodResolver(TaskPlanForm),
    defaultValues: { window_from: windowFrom, window_to: windowTo, tasks: initial },
  });
  const { errors, isSubmitting } = form.formState;
  const tasks = useFieldArray({ control: form.control, name: "tasks" });
  const values = useWatch({ control: form.control, name: "tasks" });
  const mutation = useSetTaskPlanMutation();
  const action = useActionSubmit({ setError: form.setError, fields: [], mapField: toFormPath });

  const onSubmit = form.handleSubmit(async (v) => {
    const body = {
      tasks: v.tasks.map((t) => ({
        kind: t.kind,
        other_text: t.kind === "other" ? t.other_text?.trim() : undefined,
        from_at: harareLocalToIso(t.from_at),
        to_at: harareLocalToIso(t.to_at),
      })),
    };
    const saved = await action.run({ id: deployment.id, body }, (idempotencyKey) => mutation.mutateAsync({ deploymentId: deployment.id, body, idempotencyKey }));
    if (saved) {
      toast.success(`Task plan for ${deployment.primary_equipment.code} saved`);
      onDone();
    }
  });

  const nextFrom = () => values.at(-1)?.to_at ?? windowFrom;
  return (
    <form noValidate onSubmit={onSubmit} aria-label={`Task plan for ${deployment.primary_equipment.code}`} className="flex flex-col gap-4">
      {tasks.fields.map((field, i) => {
        const e = errors.tasks?.[i];
        const id = `task-${i}`;
        return (
          <div key={field.id} className={panelClass("well", "grid items-end gap-3 sm:grid-cols-[12rem_1fr_1fr_auto]")}>
            <FormRow id={`${id}-kind`} label="Task" error={e?.kind?.message}>
              <NativeSelect className="w-full" {...fieldAria(`${id}-kind`, e?.kind?.message, true)} {...form.register(`tasks.${i}.kind`)}>
                {EXCAVATOR_TASK_KINDS.map((k) => (
                  <NativeSelectOption key={k} value={k}>
                    {EXCAVATOR_TASK_LABELS[k]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </FormRow>
            <FormRow id={`${id}-from`} label="From" error={e?.from_at?.message}>
              <Input type="datetime-local" {...fieldAria(`${id}-from`, e?.from_at?.message, true)} {...form.register(`tasks.${i}.from_at`)} />
            </FormRow>
            <FormRow id={`${id}-to`} label="To" error={e?.to_at?.message}>
              <Input type="datetime-local" {...fieldAria(`${id}-to`, e?.to_at?.message, true)} {...form.register(`tasks.${i}.to_at`)} />
            </FormRow>
            <Button type="button" variant="ghost" size="icon" aria-label={`Remove task ${i + 1}`} onClick={() => tasks.remove(i)}>
              <Trash2Icon aria-hidden="true" />
            </Button>
            {values[i]?.kind === "other" ? (
              <div className="sm:col-span-4">
                <FormRow id={`${id}-other`} label="What is the task?" error={e?.other_text?.message}>
                  <Input autoComplete="off" {...fieldAria(`${id}-other`, e?.other_text?.message, true)} {...form.register(`tasks.${i}.other_text`)} />
                </FormRow>
              </div>
            ) : null}
          </div>
        );
      })}
      <Button type="button" variant="outline" className="self-start" onClick={() => tasks.append({ kind: "loading_tippers", other_text: "", from_at: nextFrom(), to_at: windowTo })}>
        <PlusIcon aria-hidden="true" />
        Add a task
      </Button>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Save task plan
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={() => void onSubmit()} />
      </div>
    </form>
  );
}

/**
 * ADD-48: what the excavator does when during its deployment (scraping, loading tippers,
 * stockpiling, road work or other), each in a window inside the planned hours. The Site manager sets
 * it after release and adjusts it during the shift; the operator sees it on Today.
 */
export function TaskPlanCard({ deployment }: { deployment: Deployment }) {
  const plan = useTaskPlan(deployment.id);
  const canEdit = usePermission("deployment.release") && deployment.status !== "returned" && deployment.status !== "cancelled";
  const [editing, setEditing] = useState(false);
  const tasks = plan.data?.tasks ?? [];

  return (
    <section aria-labelledby="task-plan-title" className={panelClass("card", "flex flex-col gap-3")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="task-plan-title" className="flex items-center gap-2 text-lg font-medium">
          <ListChecksIcon aria-hidden="true" className="size-5" />
          Task plan
        </h2>
        {canEdit && !editing && plan.data ? (
          <Button type="button" variant="outline" onClick={() => setEditing(true)}>
            <PencilIcon aria-hidden="true" />
            {tasks.length > 0 ? "Change tasks" : "Plan tasks"}
          </Button>
        ) : null}
      </div>
      {plan.isPending ? (
        <Skeleton className="h-24 w-full" aria-label="Loading the task plan" />
      ) : plan.error ? (
        <ErrorState title={problemMessage(plan.error).title} message={problemMessage(plan.error).detail} onRetry={() => void plan.refetch()} />
      ) : editing ? (
        <TaskPlanEditor
          deployment={deployment}
          initial={tasks.map((t) => ({ kind: t.kind, other_text: t.other_text ?? "", from_at: isoToHarareLocal(t.from_at), to_at: isoToHarareLocal(t.to_at) }))}
          onDone={() => setEditing(false)}
        />
      ) : tasks.length === 0 ? (
        <p className="text-muted-foreground">No tasks planned for {deployment.primary_equipment.code} yet.</p>
      ) : (
        <>
          <ol aria-label={`Tasks for ${deployment.primary_equipment.code}`} className="flex flex-col gap-1">
            {tasks.map((t) => (
              <li key={t.id} className="flex flex-wrap gap-x-3">
                <span className="tabular font-semibold">
                  {formatHarare(t.from_at, "time")}–{formatHarare(t.to_at, "time")}
                </span>
                <span>{t.kind === "other" ? (t.other_text ?? "Other") : EXCAVATOR_TASK_LABELS[t.kind]}</span>
              </li>
            ))}
          </ol>
          {plan.data?.set_by_name && plan.data.set_at ? (
            <p className="text-sm text-muted-foreground">
              Set by {plan.data.set_by_name}, {formatHarare(plan.data.set_at)}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
