import { zodResolver } from "@hookform/resolvers/zod";
import { problemMessage, useDownloadEquipmentReportMutation } from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { harareLocalToIso, harareToday } from "@mine360/domain";
import { ReportPeriodForm } from "@mine360/schemas";
import { Alert, AlertDescription, AlertTitle, Button, EmptyState, fieldAria, FormRow, Input, NeedsConnectionButton } from "@mine360/ui";
import { DownloadIcon, FileCheck2Icon, LockIcon } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { addDays } from "../../shared/lib/dates";

const PRESETS = [
  { label: "Today", days: 1 },
  { label: "Last 7 days", days: 7 },
  { label: "Last 30 days", days: 30 },
] as const;

function saveFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A UTF-8 byte-order mark at the start of the file (Excel needs it). */
const BOM = new RegExp(`^${String.fromCharCode(0xfeff)}`);

/** The first rows of the server's CSV: they state the period and the record limit (INV-26). */
async function headerLines(blob: Blob): Promise<string[]> {
  const text = await blob.text();
  return text
    .replace(BOM, "")
    .split(/\r?\n/)
    .slice(0, 2)
    .map((line) => line.replace(/"/g, "").replace(",", ": "));
}

function ReportsForm() {
  const today = harareToday();
  const form = useForm<ReportPeriodForm>({
    resolver: zodResolver(ReportPeriodForm),
    defaultValues: { from: addDays(today, -6), to: today, max: today },
  });
  const { errors } = form.formState;
  const download = useDownloadEquipmentReportMutation();
  const [done, setDone] = useState<{ file: string; lines: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const onSubmit = form.handleSubmit(async ({ from, to }) => {
    setDone(null);
    setError(null);
    const params = { from: harareLocalToIso(`${from}T00:00`), to: harareLocalToIso(`${addDays(to, 1)}T00:00`), format: "csv" as const };
    try {
      const blob = await download.mutateAsync({ params });
      const file = `mine360-equipment-${from}-to-${to}.csv`;
      saveFile(blob, file);
      setDone({ file, lines: await headerLines(blob) });
    } catch (e) {
      const message = problemMessage(e);
      setError(message.detail || message.title);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex max-w-2xl flex-col gap-4">
      <h2 className="text-lg font-medium">Equipment report (CSV)</h2>
      <p className="text-sm text-muted-foreground">
        One row per deployment: each time with its sources, expected, camera-estimated and measured output, and planned fuel. The file starts
        with the period and the record limit.
      </p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Quick periods">
        {PRESETS.map((p) => (
          <Button
            key={p.label}
            type="button"
            variant="outline"
            onClick={() => {
              form.setValue("from", addDays(today, -(p.days - 1)), { shouldValidate: true });
              form.setValue("to", today, { shouldValidate: true });
            }}
          >
            {p.label}
          </Button>
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormRow id="report-from" label="First day" error={errors.from?.message} hint="Africa/Harare">
          <Input type="date" max={today} {...fieldAria("report-from", errors.from?.message, true)} {...form.register("from")} />
        </FormRow>
        <FormRow id="report-to" label="Last day (included)" error={errors.to?.message} hint="Africa/Harare">
          <Input type="date" max={today} {...fieldAria("report-to", errors.to?.message, true)} {...form.register("to")} />
        </FormRow>
      </div>
      <NeedsConnectionButton type="submit" className="self-start" disabled={download.isPending}>
        <DownloadIcon aria-hidden="true" />
        {download.isPending ? "Preparing…" : "Download CSV"}
      </NeedsConnectionButton>
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
      {done ? (
        <Alert variant="success">
          <FileCheck2Icon aria-hidden="true" />
          <AlertTitle>Downloaded {done.file}</AlertTitle>
          <AlertDescription>
            <ul>
              {done.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
    </form>
  );
}

/** The Reports tab: period picker and the server's equipment CSV. */
export function ReportsPage() {
  return (
    <RequirePermission
      perm="report.export"
      fallback={<EmptyState icon={LockIcon} title="Exports are not available to your role" description="Ask the Project Manager for the report." />}
    >
      <ReportsForm />
    </RequirePermission>
  );
}
