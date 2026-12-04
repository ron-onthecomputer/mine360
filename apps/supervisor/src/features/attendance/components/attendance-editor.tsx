import { zodResolver } from "@hookform/resolvers/zod";
import {
  applyServerErrors,
  problemMessage,
  useIdempotentSubmit,
  useUpdateAttendanceMutation,
} from "@mine360/api-client";
import { ATTENDANCE_STATUSES, AttendanceMarkForm, type Attendance, type UpdateAttendanceRequest } from "@mine360/schemas";
import {
  CHOICE_TILE_CLASS,
  Field,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
  NeedsConnectionButton,
  RadioGroup,
  RadioGroupItem,
  SaveStateIndicator,
  Textarea,
} from "@mine360/ui";
import { LoaderCircleIcon } from "lucide-react";
import { useId, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { ATTENDANCE_LABELS } from "./labels";

export interface AttendanceEditorProps {
  row: Attendance;
  /** Called after the server accepted the mark. */
  onSaved: () => void;
}

/**
 * Marks one person. Needs the server (INV-23): no optimistic update; the list refreshes only after
 * the server accepts. A failed save keeps its Idempotency-Key so Retry cannot double-save (INV-09).
 */
export function AttendanceEditor({ row, onSaved }: AttendanceEditorProps) {
  const id = useId();
  const submit = useIdempotentSubmit();
  const mutation = useUpdateAttendanceMutation();
  const [failure, setFailure] = useState<string | null>(null);

  const form = useForm<AttendanceMarkForm>({
    resolver: zodResolver(AttendanceMarkForm),
    defaultValues: { status: row.status ?? "present", reason: row.reason ?? "" },
  });
  const { errors, isSubmitting } = form.formState;
  const status = useWatch({ control: form.control, name: "status" });

  const save = form.handleSubmit(async (values) => {
    const reason = values.reason?.trim();
    const body: UpdateAttendanceRequest = reason ? { status: values.status, reason } : { status: values.status };
    const variables = { shiftId: row.shift_id, employeeId: row.employee.id, body };
    setFailure(null);
    try {
      // Same payload → same key on Retry; a changed payload is a new submission.
      await submit.run(variables, (idempotencyKey) => mutation.mutateAsync({ ...variables, idempotencyKey }));
      onSaved();
    } catch (error) {
      applyServerErrors(error, form.setError, { fields: ["status", "reason"] });
      const message = problemMessage(error);
      setFailure(`${message.title}. ${message.detail}`.trim());
    }
  });

  return (
    <form noValidate onSubmit={save} aria-label={`Mark ${row.employee.name}`} className="flex flex-col gap-3">
      <FieldSet>
        <FieldLegend className="text-sm font-semibold">Mark as</FieldLegend>
        <Controller
          control={form.control}
          name="status"
          render={({ field }) => (
            <RadioGroup value={field.value} onValueChange={field.onChange} className="grid grid-cols-2 gap-2">
              {ATTENDANCE_STATUSES.map((value) => (
                <FieldLabel
                  key={value}
                  htmlFor={`${id}-${value}`}
                  className={CHOICE_TILE_CLASS}
                >
                  <RadioGroupItem id={`${id}-${value}`} value={value} />
                  {ATTENDANCE_LABELS[value]}
                </FieldLabel>
              ))}
            </RadioGroup>
          )}
        />
      </FieldSet>

      <Field data-invalid={errors.reason ? true : undefined}>
        <FieldLabel htmlFor={`${id}-reason`}>Reason{status === "present" ? " (optional)" : " (required)"}</FieldLabel>
        <Textarea
          id={`${id}-reason`}
          rows={2}
          aria-invalid={errors.reason ? true : undefined}
          aria-describedby={errors.reason ? `${id}-reason-error` : undefined}
          {...form.register("reason")}
        />
        {errors.reason ? <FieldError id={`${id}-reason-error`}>{errors.reason.message}</FieldError> : null}
      </Field>

      <div className="flex flex-wrap items-center gap-3">
        <NeedsConnectionButton type="submit" size="lg" disabled={isSubmitting}>
          {isSubmitting ? (
            <>
              <LoaderCircleIcon aria-hidden="true" className="animate-spin" />
              Saving…
            </>
          ) : (
            "Save mark"
          )}
        </NeedsConnectionButton>
        <SaveStateIndicator
          state={submit.state === "saving" ? "saving" : submit.state === "failed" ? "failed" : "idle"}
          error={failure}
          onRetry={() => void save()}
        />
      </div>
    </form>
  );
}
