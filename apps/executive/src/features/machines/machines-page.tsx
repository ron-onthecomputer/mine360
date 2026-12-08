import { problemMessage, useMachineDay } from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { EQUIPMENT_CATEGORY_LABELS, formatMissing, formatQty, harareLocalToIso } from "@mine360/domain";
import type { MachineDayRow } from "@mine360/schemas";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useCsvExport,
  type CsvColumn,
} from "@mine360/ui";
import { DownloadIcon, TriangleAlertIcon, TruckIcon, UserXIcon } from "lucide-react";
import { PeriodSwitch } from "../shared/period-switch";
import { addDays, usePeriod } from "../shared/period";

const category = (c: string) => EQUIPMENT_CATEGORY_LABELS[c as keyof typeof EQUIPMENT_CATEGORY_LABELS] ?? c;
const SOURCE = { release: "release", crew_list: "crew list" } as const;

/** Who ran it: the operator from the release, a driver from the crew list (ADD-24), or nobody recorded. */
function whoText(row: MachineDayRow): string {
  if (row.people.length > 0) return row.people.map((p) => `${p.name} (${SOURCE[p.source]})`).join(", ");
  return row.used ? "Nobody recorded" : "Not used";
}

/** Over its planned litres for the day (ADD-58). Display only: both figures come from the server. */
const beyondPlan = (row: MachineDayRow) => row.fuel_planned_l !== null && row.fuel_issued_l > row.fuel_planned_l;

function measuredText(row: MachineDayRow): string {
  if (row.measured_t !== null) return formatQty(row.measured_t, "t") ?? "—";
  if (row.not_measured_reason) return formatMissing(row.not_measured_reason);
  return row.deployments > 0 ? "Not measured yet" : "—";
}

const CSV: CsvColumn<MachineDayRow>[] = [
  { header: "Machine", value: (r) => r.equipment.code },
  { header: "Type", value: (r) => category(r.equipment.category) },
  { header: "Section", value: (r) => r.section?.name ?? "" },
  { header: "Who ran it", value: whoText },
  { header: "Releases", value: (r) => String(r.deployments) },
  { header: "Hours worked (h)", value: (r) => (r.hours_worked === null ? "" : String(r.hours_worked)) },
  { header: "Fuel issued (L)", value: (r) => String(r.fuel_issued_l) },
  { header: "Fuel planned (L)", value: (r) => (r.fuel_planned_l === null ? "No plan" : String(r.fuel_planned_l)) },
  { header: "Expected (t)", value: (r) => (r.expected_t === null ? "" : String(r.expected_t)) },
  { header: "Measured (t)", value: measuredText },
  { header: "Fed to the plant (t)", value: (r) => (r.plant_fed_t === null ? "" : String(r.plant_fed_t)) },
];

/** ADD-55: each machine of a day, with who ran it, its section, hours, fuel and output. */
export function MachinesPage() {
  const [period, setPeriod] = usePeriod("day");
  const day = period.from;
  const machines = useMachineDay({ date: day });
  const exportCsv = useCsvExport();
  const rows = machines.data?.rows ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Machines"
        description="Who ran each machine on a day: the operator from the release or the driver from the crew list. Expected and measured output stay apart."
        actions={
          machines.data ? (
            <RequirePermission perm="report.export">
              <Button
                variant="outline"
                onClick={() =>
                  exportCsv(`mine360-machines-${day}`, {
                    title: "Mine360 machines and who ran them",
                    period: { from: harareLocalToIso(`${day}T00:00`), to: harareLocalToIso(`${addDays(day, 1)}T00:00`) },
                    limitApplied: null,
                    columns: CSV,
                    rows,
                  })
                }
              >
                <DownloadIcon aria-hidden="true" />
                Export CSV
              </Button>
            </RequirePermission>
          ) : null
        }
      />
      <PeriodSwitch period={{ ...period, view: "day" }} onChange={(_view, date) => setPeriod("day", date)} dayOnly />
      {machines.isPending ? (
        <Skeleton className="h-80 w-full" aria-label="Loading the machines" />
      ) : machines.isError ? (
        <ErrorState message={problemMessage(machines.error).detail} onRetry={() => void machines.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState icon={TruckIcon} title="No machines in the register" />
      ) : (
        <div className="overflow-x-auto">
          <Table aria-label="Machines and who ran them">
            <TableHeader>
              <TableRow>
                <TableHead>Machine</TableHead>
                <TableHead>Section</TableHead>
                <TableHead>Who ran it</TableHead>
                <TableHead className="text-right">Hours worked (h)</TableHead>
                <TableHead className="text-right">Fuel issued / planned (L)</TableHead>
                <TableHead className="text-right">Expected (t)</TableHead>
                <TableHead className="text-right">Measured (t)</TableHead>
                <TableHead className="text-right">Fed to the plant (t)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.equipment.id} data-unused={row.used ? undefined : "true"}>
                  <TableHead scope="row">
                    <span className="block font-semibold">{row.equipment.code}</span>
                    <span className="text-xs font-normal text-muted-foreground">{category(row.equipment.category)}</span>
                  </TableHead>
                  <TableCell>{row.section?.name ?? "—"}</TableCell>
                  <TableCell>
                    {row.people.length > 0 ? (
                      <ul className="flex flex-col gap-0.5">
                        {row.people.map((p) => (
                          <li key={p.id}>
                            {p.name} <span className="text-xs text-muted-foreground">({SOURCE[p.source]})</span>
                          </li>
                        ))}
                      </ul>
                    ) : row.used ? (
                      <Badge variant="outline" className="gap-1 border-warning text-warning-soft-foreground dark:text-warning">
                        <UserXIcon aria-hidden="true" />
                        Nobody recorded
                      </Badge>
                    ) : (
                      <span className="text-muted-foreground">Not used</span>
                    )}
                  </TableCell>
                  <TableCell className="tabular text-right">{row.hours_worked === null ? "—" : row.hours_worked}</TableCell>
                  <TableCell className="tabular text-right">
                    {row.fuel_issued_l} / {row.fuel_planned_l === null ? "no plan" : row.fuel_planned_l}
                    {beyondPlan(row) ? (
                      <span className="ml-1 inline-flex items-center gap-0.5 text-xs font-semibold text-warning-soft-foreground dark:text-warning">
                        <TriangleAlertIcon aria-hidden="true" className="size-3.5" />
                        beyond plan
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="tabular text-right">{row.expected_t ?? "—"}</TableCell>
                  <TableCell className="tabular text-right">{measuredText(row)}</TableCell>
                  <TableCell className="tabular text-right">{row.plant_fed_t ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
