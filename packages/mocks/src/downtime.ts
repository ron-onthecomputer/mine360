// additions.md §L (CQ-86): what a resolved stoppage cost, two estimates kept apart. Backend: app/modules/hire/downtime.py.
// - Chargeable idle hire cost: the hire agreement decides (a breakdown only when breakdown time is charged;
//   any other stoppage as standby). Hourly agreements only: a daily or weekly charge does not change.
// - Tonnes lost: hours × the deployment's expected output per planned working hour. Never in dollars.
import type { DowntimeEstimate, HireAgreement } from "@mine360/schemas";
import { harareDate } from "./clock";
import { computeEstimates } from "./estimates";
import type { MockDb, ProblemReportRow } from "./types";

const h = (n: number) => String(Math.round(n * 100) / 100);
const HOUR = 3_600_000;

function agreementOn(db: MockDb, equipmentId: string, at: string): HireAgreement | undefined {
  const day = harareDate(new Date(at));
  return db.hireAgreements.find((a) => a.equipment.id === equipmentId && a.starts_on <= day && (a.ends_on === null || a.ends_on >= day));
}

export function downtimeEstimate(db: MockDb, report: ProblemReportRow, now: Date): DowntimeEstimate | null {
  if (!report.equipment_id || !report.resolved_at) return null;
  const hours = Math.max(0, (Date.parse(report.resolved_at) - Date.parse(report.occurred_at)) / HOUR);
  let hireCost: DowntimeEstimate["hire_cost"] = null;
  const hireBasis: string[] = [];
  const a = agreementOn(db, report.equipment_id, report.occurred_at);
  if (!a) hireBasis.push("Not a hired machine: no hire charge");
  else {
    let share: number;
    let rule: string;
    if (report.kind === "breakdown") {
      share = a.breakdown_rule === "charged" ? 1 : 0;
      rule = `breakdown ${share ? "charged" : "not charged"} under ${a.reference}`;
    } else if (a.standby_rule === "full_rate") [share, rule] = [1, `standby at the full rate under ${a.reference}`];
    else if (a.standby_rule === "part_rate") [share, rule] = [(a.standby_pct ?? 0) / 100, `standby at ${h(a.standby_pct ?? 0)} % under ${a.reference}`];
    else [share, rule] = [0, `standby not charged under ${a.reference}`];
    if (a.rate_basis === "hourly") {
      const chargeable = Math.round(hours * share * 10_000) / 10_000;
      hireCost = { amount: (Math.round(Number((Number(a.rate.amount) * chargeable * 100).toFixed(6))) / 100).toFixed(2), currency: a.rate.currency };
      hireBasis.push(`${h(hours)} h down, ${rule}: ${h(hours * share)} h × ${a.rate.currency} ${a.rate.amount}`);
    } else hireBasis.push(`Charged ${a.rate_basis} under ${a.reference}: the charge does not change with hours lost`);
  }
  let tonnes: number | null = null;
  const tonnesBasis: string[] = [];
  const at = Date.parse(report.occurred_at);
  const near = db.deployments.filter(
    (d) => d.primary_equipment.id === report.equipment_id && d.status !== "cancelled" && Date.parse(d.planned_start_at) <= at + 12 * HOUR && Date.parse(d.planned_finish_at) >= at - 12 * HOUR,
  );
  const covering = near.filter((d) => Date.parse(d.planned_start_at) <= at && at <= Date.parse(d.planned_finish_at));
  const sameDay = near.filter((d) => harareDate(new Date(d.planned_start_at)) === harareDate(new Date(report.occurred_at)));
  const pool = covering.length > 0 ? covering : sameDay;
  const deployment = [...pool].sort((x, y) => Math.abs(Date.parse(x.planned_start_at) - at) - Math.abs(Date.parse(y.planned_start_at) - at))[0];
  if (!deployment) tonnesBasis.push("No deployment that day: no expected output to compare");
  else {
    const expected = computeEstimates(db, deployment, now).output.expected_t;
    if (expected.value === null || !expected.available || deployment.planned_working_h <= 0) tonnesBasis.push("The deployment has no expected output per hour");
    else {
      const perH = expected.value / deployment.planned_working_h;
      tonnes = Math.round(perH * hours * 10) / 10;
      tonnesBasis.push(`${h(hours)} h × ${h(Math.round(perH * 10) / 10)} t/h expected (${h(expected.value)} t over ${h(deployment.planned_working_h)} h planned working)`);
      tonnesBasis.push("Estimate: tonnes, not a dollar loss");
    }
  }
  return { hours: Math.round(hours * 100) / 100, hire_cost: hireCost, hire_basis: hireBasis, tonnes_lost: tonnes, tonnes_basis: tonnesBasis };
}
