import { zodResolver } from "@hookform/resolvers/zod";
import { useCreateOreGradingMutation } from "@mine360/api-client";
import { formatHarare, ORE_GRADE_LABEL_TEXT } from "@mine360/domain";
import { OreGradingForm, type Geofence, type OreGrading } from "@mine360/schemas";
import {
  Badge,
  Button,
  fieldAria,
  FormRow,
  Input,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  panelClass,
  SaveStateIndicator,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  toast,
} from "@mine360/ui";
import { GemIcon, MountainIcon } from "lucide-react";
import { useForm } from "react-hook-form";
import { useActionSubmit } from "../../shared/hooks/use-action-submit";

/** High or Low, as icon and word (never colour alone). */
export function GradeBadge({ label }: { label: OreGrading["label"] }) {
  const Icon = label === "high" ? GemIcon : MountainIcon;
  return (
    <Badge variant={label === "high" ? "success" : "outline"}>
      <Icon aria-hidden="true" />
      {ORE_GRADE_LABEL_TEXT[label]}
    </Badge>
  );
}

/**
 * ADD-43: the geologist's grading of each work area for the day. Only the current grading of an
 * area counts for planning and release; earlier ones stay listed as replaced.
 */
export function GradingTable({ gradings, areas, date }: { gradings: OreGrading[]; areas: Geofence[]; date: string }) {
  const current = gradings.filter((g) => g.current);
  const ungraded = areas.filter((a) => !current.some((g) => g.work_area.id === a.id));
  const replaced = gradings.filter((g) => !g.current);
  return (
    <div className="flex flex-col gap-3">
      <Table>
        <TableCaption className="sr-only">Ore grading for {date}</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Work area</TableHead>
            <TableHead>Grade</TableHead>
            <TableHead className="text-right">Expected gold (g/t)</TableHead>
            <TableHead className="text-right">Sand / rock (%)</TableHead>
            <TableHead>Geologist</TableHead>
            <TableHead>Entered</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {current.map((g) => (
            <TableRow key={g.id}>
              <TableCell className="font-medium">{g.work_area.name}</TableCell>
              <TableCell>
                <GradeBadge label={g.label} />
              </TableCell>
              <TableCell className="text-right tabular-nums">{g.grade_g_per_t}</TableCell>
              <TableCell className="text-right tabular-nums">
                {g.sand_pct} / {g.rock_pct}
              </TableCell>
              <TableCell>{g.geologist_name}</TableCell>
              <TableCell className="text-sm">
                {g.entered_by_name}, {formatHarare(g.entered_at)}
                {g.note ? ` — "${g.note}"` : ""}
              </TableCell>
            </TableRow>
          ))}
          {ungraded.map((a) => (
            <TableRow key={a.id}>
              <TableCell className="font-medium">{a.name}</TableCell>
              <TableCell colSpan={5} className="font-semibold">
                Not graded — no machine can be released here until it is
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {replaced.length > 0 ? (
        <details>
          <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Replaced gradings ({replaced.length})</summary>
          <ul className="flex flex-col gap-1 text-sm">
            {replaced.map((g) => (
              <li key={g.id}>
                {g.work_area.name}: {ORE_GRADE_LABEL_TEXT[g.label]}, {g.grade_g_per_t} g/t, sand {g.sand_pct} % — {g.entered_by_name},{" "}
                {formatHarare(g.entered_at)}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/** ADD-43: the Site manager enters what the geologist said. Needs the server (INV-23). */
export function GradingForm({ date, areas, onDone }: { date: string; areas: Geofence[]; onDone: () => void }) {
  const form = useForm<OreGradingForm>({
    resolver: zodResolver(OreGradingForm),
    defaultValues: { work_area_id: areas[0]?.id ?? "", label: "high", geologist_name: "", note: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateOreGradingMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["work_area_id", "sand_pct", "grade_g_per_t", "label", "geologist_name", "note"] });
  const n = (name: "sand_pct" | "grade_g_per_t") => form.register(name, { valueAsNumber: true });

  const onSubmit = form.handleSubmit(async (v) => {
    const body = { date, ...v, note: v.note?.trim() || undefined };
    const saved = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
    if (saved) {
      toast.success(`${saved.work_area.name} graded ${ORE_GRADE_LABEL_TEXT[saved.label].toLowerCase()}`);
      onDone();
    }
  });

  return (
    <form noValidate onSubmit={onSubmit} aria-label="Enter an ore grading" className={panelClass("well", "flex flex-col gap-4")}>
      <div className="grid gap-4 sm:grid-cols-3">
        <FormRow id="og-area" label="Work area" error={errors.work_area_id?.message}>
          <NativeSelect className="w-full" {...fieldAria("og-area", errors.work_area_id?.message, true)} {...form.register("work_area_id")}>
            {areas.map((a) => (
              <NativeSelectOption key={a.id} value={a.id}>
                {a.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
        <FormRow id="og-label" label="Grade" error={errors.label?.message}>
          <NativeSelect className="w-full" {...fieldAria("og-label", errors.label?.message, true)} {...form.register("label")}>
            <NativeSelectOption value="high">High grade</NativeSelectOption>
            <NativeSelectOption value="low">Low grade</NativeSelectOption>
          </NativeSelect>
        </FormRow>
        <FormRow id="og-geologist" label="Geologist" error={errors.geologist_name?.message}>
          <Input autoComplete="off" {...fieldAria("og-geologist", errors.geologist_name?.message, true)} {...form.register("geologist_name")} />
        </FormRow>
        <FormRow id="og-grade" label="Expected gold (g/t)" error={errors.grade_g_per_t?.message}>
          <Input type="number" step="any" min={0} {...fieldAria("og-grade", errors.grade_g_per_t?.message, true)} {...n("grade_g_per_t")} />
        </FormRow>
        <FormRow id="og-sand" label="Sand (%)" error={errors.sand_pct?.message} hint="Rock % is worked out (100 − sand). For information.">
          <Input type="number" step="any" min={0} max={100} {...fieldAria("og-sand", errors.sand_pct?.message, true)} {...n("sand_pct")} />
        </FormRow>
      </div>
      <FormRow id="og-note" label="Note (optional)" error={errors.note?.message}>
        <Textarea rows={2} {...fieldAria("og-note", errors.note?.message)} {...form.register("note")} />
      </FormRow>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Save grading
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={() => void onSubmit()} />
      </div>
    </form>
  );
}
