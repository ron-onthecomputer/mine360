import { formatHarare, formatQty } from "@mine360/domain";
import { FORECAST_HOURS, type DashboardSummary, type ReportSummary } from "@mine360/schemas";
import {
  AssumptionsButton,
  CountStat,
  EstimateFigure,
  EvidenceLink,
  FigureRow,
  NativeSelect,
  NativeSelectOption,
  SectionCard,
  SimulatedBadge,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@mine360/ui";
import { CctvIcon, FuelIcon, ScaleIcon, TriangleAlertIcon } from "lucide-react";
import { Link } from "react-router";

export interface ProductionResourcesProps {
  summary: DashboardSummary;
  hours: number;
  onHoursChange: (hours: number) => void;
  /** Today's report figures (fuel planned / issued / estimated); undefined while loading or without report.view. */
  report: ReportSummary | undefined;
}

/**
 * Step 4, Production and resources (ADD-82): output and its forecast in one section, fuel planned,
 * issued and estimated side by side with each machine's remaining fuel and refuel time, and the
 * camera and GPS exceptions. Expected, camera estimate and measured are never merged (INV-11);
 * the forecast shows only when the server marks it available (INV-15).
 */
export function ProductionResources({ summary, hours, onHoursChange, report }: ProductionResourcesProps) {
  const { production, forecast, fuel, cameras, machines } = summary;
  const noSignal = machines.counts.stale ?? 0;

  return (
    <div className="grid gap-4 xl:grid-cols-12">
      <SectionCard
        title="Output today"
        icon={ScaleIcon}
        as="h3"
        className="xl:col-span-7"
        description={
          <>
            Target (whole shift): <span className="tabular font-medium text-foreground">{formatQty(production.target_t, "t") ?? "No target set"}</span>
            {" · "}Expected by managers at release:{" "}
            <span className="tabular font-medium text-foreground">{formatQty(production.supervisor_expected_t, "t") ?? "Not recorded"}</span>
          </>
        }
        footer={<EvidenceLink to="/equipment/shift-work">Shift work: each machine's figures</EvidenceLink>}
      >
        <FigureRow
          label="Output today, side by side"
          items={[
            { label: "Expected output", value: production.expected_t },
            { label: "Camera estimate", value: production.camera_estimate_t },
            { label: "Measured output", value: production.measured_t, missingPrefix: "Not measured" },
          ]}
        />
        {/* SCP-03: the manager chooses the horizon; the server computes the figure. */}
        <div className="flex flex-wrap items-end gap-4 border-t pt-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="forecast-hours" className="text-xs font-medium text-muted-foreground">
              Forecast for the next (h)
            </label>
            <NativeSelect id="forecast-hours" value={String(hours)} onChange={(e) => onHoursChange(Number(e.target.value))} className="w-40">
              {FORECAST_HOURS.map((h) => (
                <NativeSelectOption key={h} value={String(h)}>
                  {h} {h === 1 ? "hour" : "hours"}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          <EstimateFigure label={`Forecast for ${forecast.hours} h`} value={forecast.output_t} size="lg" />
        </div>
      </SectionCard>

      <SectionCard
        title="Fuel"
        icon={FuelIcon}
        as="h3"
        className="xl:col-span-5"
        tone={fuel.rows.some((r) => r.low) ? "danger" : "default"}
        footer={
          <>
            <EvidenceLink to="/fuel/machines">Fuel by machine</EvidenceLink>
            <EvidenceLink to="/fuel/reconciliation">Reconciliation</EvidenceLink>
          </>
        }
      >
        {/* INV-18: planned, issued and estimated are different figures, never one number. */}
        {report ? (
          <dl aria-label="Fuel today" className="grid grid-cols-3 gap-3">
            <CountStat label="Planned (L)" value={formatQty(report.fuel.planned_l, "L") ?? "No plan"} />
            <CountStat label="Issued (L)" value={formatQty(report.fuel.issued_l, "L")} />
            <CountStat label="Used (L) · estimate" value={formatQty(report.fuel.estimated_l, "L")} />
          </dl>
        ) : null}
        {fuel.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No machine out on a deployment.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableCaption className="sr-only">Remaining fuel and when each machine needs refuelling (estimates)</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Machine</TableHead>
                  <TableHead scope="col">Remaining (L) · estimate</TableHead>
                  <TableHead scope="col">Refuel by · estimate</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {fuel.rows.map((row) => (
                  <TableRow key={row.deployment_id}>
                    <TableHead scope="row" className="text-foreground">
                      <Link to={`/equipment/shift-work?deployment=${encodeURIComponent(row.deployment_id)}`} className="font-mono font-medium underline underline-offset-4">
                        {row.equipment_code}
                      </Link>
                    </TableHead>
                    <TableCell>
                      <span className="inline-flex items-center gap-1">
                        <span className="tabular font-medium">{formatQty(row.remaining_l.value, "L") ?? "Not available"}</span>
                        {row.low ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-destructive">
                            <TriangleAlertIcon aria-hidden="true" className="size-4" /> Low
                          </span>
                        ) : null}
                        <AssumptionsButton label={`${row.equipment_code} remaining fuel`} assumptions={row.remaining_l.assumptions} />
                      </span>
                    </TableCell>
                    <TableCell>
                      <span className="inline-flex items-center gap-1">
                        {row.refuel_by_at ? `~${formatHarare(row.refuel_by_at, "time")}` : <span className="text-muted-foreground">Not predicted</span>}
                        <AssumptionsButton label={`${row.equipment_code} refuel time`} assumptions={row.refuel_assumptions} />
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </SectionCard>

      <SectionCard
        title="Cameras and GPS"
        icon={CctvIcon}
        as="h3"
        className="xl:col-span-12"
        tone={cameras.problem > 0 || noSignal > 0 ? "warning" : "default"}
        action={cameras.simulated ? <SimulatedBadge /> : undefined}
        footer={
          <>
            <EvidenceLink to="/cameras">Cameras</EvidenceLink>
            <EvidenceLink to="/map">GPS & Locations</EvidenceLink>
          </>
        }
      >
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <CountStat label="Cameras working" value={cameras.ok} />
          <CountStat label="Cameras with a problem" value={cameras.problem} warn={cameras.problem > 0} />
          <CountStat label="Cycles needing review" value={cameras.cycles_needing_review} warn={cameras.cycles_needing_review > 0} />
          <CountStat label="Machines without a GPS signal" value={noSignal} warn={noSignal > 0} />
        </dl>
        {cameras.ok + cameras.problem === 0 ? <p className="text-sm font-semibold">No cameras are set up, so nothing is monitored by camera.</p> : null}
        {cameras.problem > 0 ? (
          // INV-14: a camera problem is a camera problem, not an operator delay.
          <p className="flex items-center gap-1 text-sm font-semibold">
            <TriangleAlertIcon aria-hidden="true" className="size-4 shrink-0" />
            Camera problem: counts from those cameras are incomplete. No operator delays are inferred from them.
          </p>
        ) : null}
      </SectionCard>
    </div>
  );
}
