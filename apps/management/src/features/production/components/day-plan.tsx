import { EQUIPMENT_CATEGORY_LABELS, formatHarare, formatQty } from "@mine360/domain";
import type { DailyPlan, EquipmentCategory, EstimateValue } from "@mine360/schemas";
import {
  cn,
  EstimateBadge,
  noteClass,
  panelClass,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@mine360/ui";
import { TriangleAlertIcon } from "lucide-react";
import { GradeBadge } from "./ore-grading";

const categoryLabel = (category: string) => EQUIPMENT_CATEGORY_LABELS[category as EquipmentCategory] ?? category;
const num = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 2 });

/** One figure of a kind, with its badge and its reasons (INV-11: kinds side by side, never merged). */
function Figure({ label, value, kind, unit, assumptions }: { label: string; value: number | null; kind: EstimateValue["kind"]; unit: string; assumptions?: string[] }) {
  return (
    <div className={panelClass("well", "flex flex-col gap-1")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold">{label}</span>
        <EstimateBadge kind={kind} />
      </div>
      <span className="tabular text-xl font-medium">{value === null ? "Not available" : formatQty(value, unit)}</span>
      {assumptions && assumptions.length > 0 ? (
        <ul className="text-xs text-muted-foreground">
          {assumptions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * ADD-53: what the day actually moved per litre: the stockpile estimate from the gate's trips ÷ the
 * fuel issued, beside the plan. An estimate while it rests on trip counts (INV-11); below the
 * baseline it names the machines that used the most fuel.
 */
function ActualTpl({ actual }: { actual: NonNullable<DailyPlan["actual"]> }) {
  return (
    <div className="flex flex-col gap-2">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="Actual tonnes per litre">
        <div className={panelClass("well")}>
          <dt className="flex flex-wrap items-center gap-1 text-sm font-semibold">
            Stockpiled <EstimateBadge kind="count_estimate" />
          </dt>
          <dd className="tabular text-lg">{actual.stockpile_t.value === null ? "Not available" : formatQty(actual.stockpile_t.value, "t")}</dd>
        </div>
        <div className={panelClass("well")}>
          <dt className="text-sm font-semibold">Fuel issued</dt>
          <dd className="tabular text-lg">{formatQty(actual.fuel_issued_l, "L")}</dd>
        </div>
        <div className={panelClass("well")}>
          <dt className="flex flex-wrap items-center gap-1 text-sm font-semibold">
            Actual (t/L) <EstimateBadge kind="count_estimate" />
          </dt>
          <dd className="tabular text-lg">{actual.actual_t_per_l === null ? "—" : num(actual.actual_t_per_l)}</dd>
        </div>
      </dl>
      {actual.below_baseline ? (
        <p role="note" className={cn(noteClass("warning"), "flex items-start gap-2 text-sm font-semibold")}>
          <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          More than 10 % below the site baseline. Most fuel: {actual.top_fuel.map((f) => `${f.equipment_code} ${num(f.litres)} L`).join(", ")}.
        </p>
      ) : null}
    </div>
  );
}

/**
 * ADD-44, ADD-51, ADD-52: the day's fuel, oil and grease per machine, the tonnes per work area with
 * its grading, and the server's totals. The plan (expected), the forecast after release and the
 * measured figure sit side by side, labelled (INV-11, INV-15).
 */
export function DayPlanView({ plan }: { plan: DailyPlan }) {
  const { totals } = plan;
  const belowBaseline = totals.planned_t_per_l !== null && plan.baseline_t_per_l !== null && totals.planned_t_per_l < plan.baseline_t_per_l;
  const ungraded = plan.area_lines.filter((a) => a.grading === null);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Planned by {plan.set_by_name}, {formatHarare(plan.set_at)}
        {plan.note ? ` — "${plan.note}"` : ""}
      </p>

      <section aria-labelledby="plan-output" className="flex flex-col gap-3">
        <h3 id="plan-output" className="font-semibold">
          Output
        </h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <Figure label="Planned stockpile" value={totals.expected_t} kind="expected" unit="t" />
          <Figure label="Forecast after release" value={plan.output.forecast_t.value} kind="forecast" unit="t" assumptions={plan.output.forecast_t.assumptions} />
          <Figure label="Measured" value={plan.output.measured_t.value} kind="measured" unit="t" assumptions={plan.output.measured_t.assumptions} />
          <Figure label="Expected gold (t × g/t)" value={totals.expected_gold_g} kind="expected" unit="g" />
          <Figure label="Forecast gold" value={plan.output.forecast_gold_g.value} kind="forecast" unit="g" assumptions={plan.output.forecast_gold_g.assumptions} />
        </div>
        {ungraded.length > 0 ? (
          <p className={cn(noteClass("warning"), "flex items-start gap-2 text-sm font-semibold")}>
            <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            No expected gold until {ungraded.map((a) => a.work_area.name).join(" and ")} {ungraded.length === 1 ? "is" : "are"} graded.
          </p>
        ) : null}
      </section>

      <section aria-labelledby="plan-tpl" className="flex flex-col gap-2">
        <h3 id="plan-tpl" className="font-semibold">
          Tonnes per litre
        </h3>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className={panelClass("well")}>
            <dt className="text-sm font-semibold">Fuel planned</dt>
            <dd className="tabular text-lg">{formatQty(totals.fuel_l, "L")}</dd>
          </div>
          <div className={panelClass("well")}>
            <dt className="text-sm font-semibold">Planned (t/L)</dt>
            <dd className="tabular text-lg">{totals.planned_t_per_l === null ? "—" : num(totals.planned_t_per_l)}</dd>
          </div>
          <div className={panelClass("well")}>
            <dt className="text-sm font-semibold">Site baseline (t/L)</dt>
            <dd className="tabular text-lg">{plan.baseline_t_per_l === null ? "Not set" : num(plan.baseline_t_per_l)}</dd>
          </div>
          <div className={panelClass("well")}>
            <dt className="text-sm font-semibold">Oil · grease</dt>
            <dd className="tabular text-lg">
              {formatQty(totals.oil_l, "L")} · {formatQty(totals.grease_kg, "kg")}
            </dd>
          </div>
        </dl>
        {belowBaseline ? (
          <p className={cn(noteClass("warning"), "flex items-start gap-2 text-sm font-semibold")}>
            <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            The plan moves fewer tonnes per litre than the site baseline.
          </p>
        ) : null}
        {plan.actual ? <ActualTpl actual={plan.actual} /> : null}
      </section>

      <div className="grid gap-4 xl:grid-cols-2">
        <Table>
          <TableCaption>Fuel, oil and grease per machine</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Machine</TableHead>
              <TableHead>Type</TableHead>
              <TableHead className="text-right">Fuel (L)</TableHead>
              <TableHead className="text-right">Oil (L)</TableHead>
              <TableHead className="text-right">Grease (kg)</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {plan.fuel_lines.map((l) => (
              <TableRow key={l.equipment.id}>
                <TableCell className="font-medium">{l.equipment.code}</TableCell>
                <TableCell>{categoryLabel(l.category)}</TableCell>
                <TableCell className="text-right tabular-nums">{num(l.fuel_l)}</TableCell>
                <TableCell className="text-right tabular-nums">{num(l.oil_l)}</TableCell>
                <TableCell className="text-right tabular-nums">{num(l.grease_kg)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={2} className="font-semibold">
                Day total
              </TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{num(totals.fuel_l)}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{num(totals.oil_l)}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{num(totals.grease_kg)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
        <Table>
          <TableCaption>Tonnes per work area</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Work area</TableHead>
              <TableHead>Grade</TableHead>
              <TableHead className="text-right">Planned (t)</TableHead>
              <TableHead className="text-right">g/t</TableHead>
              <TableHead className="text-right">Expected gold (g)</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {plan.area_lines.map((a) => (
              <TableRow key={a.work_area.id}>
                <TableCell className="font-medium">{a.work_area.name}</TableCell>
                <TableCell>{a.grading ? <GradeBadge label={a.grading.label} /> : <span className="font-semibold">Not graded</span>}</TableCell>
                <TableCell className="text-right tabular-nums">{num(a.planned_t)}</TableCell>
                <TableCell className="text-right tabular-nums">{a.grading ? a.grading.grade_g_per_t : "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{a.expected_gold_g === null ? "—" : num(a.expected_gold_g)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={2} className="font-semibold">
                Day total
              </TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{num(totals.expected_t)}</TableCell>
              <TableCell />
              <TableCell className="text-right font-semibold tabular-nums">{totals.expected_gold_g === null ? "—" : num(totals.expected_gold_g)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>
    </div>
  );
}
