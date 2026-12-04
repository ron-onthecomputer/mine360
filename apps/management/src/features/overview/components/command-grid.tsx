import { formatHarare, formatMoney, formatQty } from "@mine360/domain";
import { DASHBOARD_MACHINE_STATES, FORECAST_HOURS, isPositiveMoney, type DashboardSummary } from "@mine360/schemas";
import {
  AssumptionsButton,
  Button,
  CountStat,
  EstimateBadge,
  EstimateFigure,
  EvidenceLink,
  FigureRow,
  MachineStateBadge,
  NativeSelect,
  NativeSelectOption,
  panelClass,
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
import { BanknoteIcon, CalendarRangeIcon, CctvIcon, ClipboardCheckIcon, FuelIcon, ScaleIcon, TrendingUpIcon, TriangleAlertIcon, TruckIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";

/** #10: a deployed machine opens its shift work (times, sources, figures, evidence); others its register entry. */
function machineHref(m: DashboardSummary["machines"]["items"][number]): string {
  return m.deployment_id ? `/equipment/shift-work?deployment=${encodeURIComponent(m.deployment_id)}` : `/equipment/register?machine=${encodeURIComponent(m.equipment_id)}`;
}

export interface CommandGridProps {
  summary: DashboardSummary;
  hours: number;
  onHoursChange: (hours: number) => void;
  /** The mini live map, placed after Fuel as in docs/role-scope.md §1.1. */
  map?: ReactNode;
  /** Latest alerts, placed after the cash cards (role-scope §1.1). */
  alerts?: ReactNode;
}

/**
 * The command dashboard cards (docs/role-scope.md §1.1), in its order, on a 12-column grid. Every
 * card opens its evidence (SCP-02). All figures come from the server; expected, camera estimate and
 * measured are separate tiles (INV-11) and forecasts show only when available, always as
 * estimates (INV-15).
 */
export function CommandGrid({ summary, hours, onHoursChange, map, alerts }: CommandGridProps) {
  const { production, forecast, machines, cameras, fuel, attendance, cash } = summary;
  const problemMachines = machines.items.filter((m) => m.state === "delayed" || m.state === "broken" || m.state === "stale");

  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-12">
      <SectionCard
        title="Output today"
        icon={ScaleIcon}
        className="md:col-span-2 xl:col-span-8"
        description={
          <>
            Target (whole shift): <span className="tabular font-medium text-foreground">{formatQty(production.target_t, "t") ?? "No target set"}</span>
            {" · "}Expected by supervisors at release:{" "}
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
      </SectionCard>

      <SectionCard
        title="Output forecast"
        icon={TrendingUpIcon}
        className="xl:col-span-4"
        footer={<EvidenceLink to="/equipment/shift-work">Machines at work</EvidenceLink>}
      >
        {/* SCP-03: the PM chooses the horizon; the server computes the figure. */}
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
        {/* INV-15: the figure appears only when the server marks it available; otherwise its reasons. */}
        <EstimateFigure label={`Forecast for ${forecast.hours} h`} value={forecast.output_t} size="lg" />
      </SectionCard>

      <SectionCard
        title="Machines by state"
        icon={TruckIcon}
        className="xl:col-span-6"
        footer={
          <>
            <EvidenceLink to="/map">Live Map</EvidenceLink>
            <EvidenceLink to="/equipment/allocations">Allocations</EvidenceLink>
          </>
        }
      >
        <ul aria-label="Machine counts" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {DASHBOARD_MACHINE_STATES.map((state) => (
            <li key={state} className={panelClass("well", "flex items-center justify-between gap-2 px-3 py-2")}>
              <MachineStateBadge state={state} />
              <span className="tabular text-lg">{machines.counts[state]}</span>
            </li>
          ))}
        </ul>
        {problemMachines.length > 0 ? (
          <ul aria-label="Machines needing attention" className="flex flex-col gap-1 text-sm">
            {problemMachines.map((m) => (
              <li key={m.equipment_id}>
                <Link to={machineHref(m)} className="font-mono font-medium underline underline-offset-4">
                  {m.code}
                </Link>{" "}
                · {m.reason ?? "See the machine"}
              </li>
            ))}
          </ul>
        ) : null}
        {/* #10 (SCP-02): every machine opens to its evidence. */}
        <ul aria-label="Every machine" className="flex flex-wrap gap-2">
          {machines.items.map((m) => (
            <li key={m.equipment_id}>
              <Link
                to={machineHref(m)}
                className={panelClass("well", "inline-flex min-h-11 items-center gap-2 px-3 py-1 text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring")}
                aria-label={`${m.code}: ${m.state}, open its evidence`}
              >
                <span className="font-mono font-semibold">{m.code}</span>
                <MachineStateBadge state={m.state} />
              </Link>
            </li>
          ))}
        </ul>
      </SectionCard>

      <SectionCard
        title="Cameras and cycles"
        icon={CctvIcon}
        className="xl:col-span-6"
        tone={cameras.problem > 0 ? "warning" : "default"}
        action={cameras.simulated ? <SimulatedBadge /> : undefined}
        footer={
          <>
            <EvidenceLink to="/cameras">Cameras</EvidenceLink>
            <EvidenceLink to="/cameras?focus=slow">Slow cycles</EvidenceLink>
          </>
        }
      >
        <dl className="grid grid-cols-2 gap-4">
          <CountStat label="Cameras OK" value={cameras.ok} />
          <CountStat label="With a problem" value={cameras.problem} warn={cameras.problem > 0} />
          <CountStat
            label={
              <>
                Excavator cycles <EstimateBadge kind="camera_estimate" />
              </>
            }
            value={cameras.cycles_accepted}
          />
          <CountStat label="Needing review" value={cameras.cycles_needing_review} warn={cameras.cycles_needing_review > 0} />
        </dl>
        {cameras.problem > 0 ? (
          // INV-14: a camera problem is a camera problem, not an operator delay.
          <p className="flex items-center gap-1 text-sm font-semibold">
            <TriangleAlertIcon aria-hidden="true" className="size-4 shrink-0" />
            Camera problem: counts from those cameras are incomplete. No operator delays are inferred from them.
          </p>
        ) : null}
      </SectionCard>

      <SectionCard
        title="Fuel remaining"
        icon={FuelIcon}
        className="xl:col-span-6"
        tone={fuel.rows.some((r) => r.low) ? "danger" : "default"}
        footer={
          <>
            <EvidenceLink to="/fuel/requests">Fuel requests ({fuel.requests_waiting} waiting)</EvidenceLink>
            <EvidenceLink to="/fuel/reconciliation">Reconciliation</EvidenceLink>
          </>
        }
      >
        {fuel.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No machine out on a deployment.</p>
        ) : (
          <Table>
            <TableCaption className="sr-only">Remaining fuel and predicted refuel time (estimates)</TableCaption>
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
        )}
      </SectionCard>

      {map ? <div className="flex xl:col-span-6 *:flex-1">{map}</div> : null}

      <SectionCard title="Attendance" icon={ClipboardCheckIcon} className="xl:col-span-4" footer={<EvidenceLink to="/people">People</EvidenceLink>}>
        <dl className="grid grid-cols-3 gap-4">
          <CountStat label="Expected" value={attendance.expected} />
          <CountStat label="Present" value={attendance.present} />
          <CountStat label="Late" value={attendance.late} warn={attendance.late > 0} />
          <CountStat label="Absent" value={attendance.absent} warn={attendance.absent > 0} />
          <CountStat label="On leave" value={attendance.leave} />
          <CountStat label="Not marked" value={attendance.unmarked} warn={attendance.unmarked > 0} />
        </dl>
      </SectionCard>

      {cash ? (
        <SectionCard
          title="Cash waiting for approval"
          icon={BanknoteIcon}
          className="xl:col-span-4"
          tone={isPositiveMoney(cash.unexplained) ? "danger" : cash.awaiting_approval_count > 0 ? "warning" : "default"}
          footer={
            <>
              <EvidenceLink to="/cash?state=requested">Requests to approve</EvidenceLink>
              <EvidenceLink to="/cash?filter=unexplained">Missing receipts</EvidenceLink>
            </>
          }
        >
          <dl className="grid grid-cols-2 gap-4">
            <CountStat label={`Waiting (${cash.awaiting_approval_count})`} value={formatMoney(cash.awaiting_approval)} />
            <CountStat label="Released without receipts" value={cash.missing_receipts_count} warn={cash.missing_receipts_count > 0} />
            {/* INV-17: the unexplained balance is always visible, highlighted when > 0. */}
            <div className="col-span-2 flex flex-col gap-1">
              <dt className="text-xs font-medium text-muted-foreground">Unexplained balance</dt>
              <dd className={isPositiveMoney(cash.unexplained) ? "tabular text-2xl leading-none font-semibold text-destructive" : "tabular text-2xl leading-none"}>
                {formatMoney(cash.unexplained)}
              </dd>
            </div>
          </dl>
        </SectionCard>
      ) : null}

      <SectionCard
        title="Reports"
        icon={CalendarRangeIcon}
        className="xl:col-span-4"
        description="Production, fuel, cash and equipment for company directors, with CSV exports."
      >
        <ul className="flex flex-wrap gap-2">
          {(["day", "week", "month"] as const).map((period) => (
            <li key={period}>
              <Button asChild variant="outline">
                <Link to={`/reports?period=${period}`}>{period === "day" ? "Daily" : period === "week" ? "Weekly" : "Monthly"} report</Link>
              </Button>
            </li>
          ))}
        </ul>
      </SectionCard>

      {alerts ? <div className="flex md:col-span-2 xl:col-span-12 *:flex-1">{alerts}</div> : null}
    </div>
  );
}
