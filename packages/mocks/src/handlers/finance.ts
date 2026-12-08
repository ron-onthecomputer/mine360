import {
  CreateCostEntryRequest,
  CreateGoldSaleRequest,
  MATERIAL_STAGES,
  type CostEntry,
  type FuelMachineRow,
  type GoldSale,
  type ProfitAndLoss,
  type ReportSummary,
} from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { harareDate, harareDayBounds } from "../clock";
import { beyondPlanLitres, cashInPeriod, cashWithinOutside, plannedFuelLitres } from "../executive";
import { fuelRow } from "../dashboard";
import { computeEstimates } from "../estimates";
import { assertSection, canSeeSection } from "../helpers";
import { parseBody, problem } from "../problems";
import { created, ok, type Router } from "../route";
import type { MockDb } from "../types";
import { issueEstimate, reconciliationRows } from "./fuel";

const ACTIVE = ["released", "departed", "working", "paused", "finished"];
const CATEGORY_LABELS = { hire: "Equipment hire", running: "Day-to-day running", fuel: "Fuel", wages: "Wages", other: "Other" } as const;
const cents = (s: string) => Math.round(Number(s) * 100);
const money = (c: number, currency: "USD" | "ZWG") => ({ amount: (c / 100).toFixed(2), currency });

function period(url: URL): { from: string; to: string } {
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  const date = /^\d{4}-\d{2}-\d{2}$/;
  if (!date.test(from) || !date.test(to)) throw problem("VALIDATION_ERROR", "Choose the period.", [{ field: "from", message: "A date is required" }]);
  if (to <= from) throw problem("VALIDATION_ERROR", "The period is empty.", [{ field: "to", message: "Must be after from" }]);
  return { from, to };
}

/** INV-21: accepted corrections are applied on read; the stored entry never changes. */
function costView(db: MockDb, c: CostEntry): CostEntry {
  const accepted = db.corrections
    .filter((x) => x.target_type === "cost_entry" && x.target_id === c.id && x.decision === "accepted")
    .sort((a, b) => a.requested_at.localeCompare(b.requested_at));
  if (accepted.length === 0) return c;
  const out = { ...c, corrected: true };
  for (const x of accepted) {
    if (x.field === "amount" && typeof x.new_value === "number") out.amount = money(Math.round(x.new_value * 100), c.amount.currency);
    if (x.field === "description" && typeof x.new_value === "string") out.description = x.new_value;
  }
  return out;
}

export function financeHandlers(r: Router): HttpHandler[] {
  return [
    /* ------------------------------- fuel per machine (ADD-27) ------------------------------- */
    r.get("/fuel/machines", { permission: "fuel.view" }, ({ ctx, url, user }) => {
      const db = ctx.db();
      const now = ctx.clock();
      const sectionId = url.searchParams.get("section_id");
      if (sectionId) assertSection(db, user, sectionId);
      const { from, to } = harareDayBounds(harareDate(now));
      const inDay = (iso: string | null | undefined) => !!iso && iso >= from && iso < to;
      const rows: FuelMachineRow[] = db.equipment
        .filter((m) => canSeeSection(user, m.section_id) && (!sectionId || m.section_id === sectionId))
        .sort((a, b) => a.code.localeCompare(b.code))
        .map((m) => {
          const issues = db.fuelMovements.filter((f) => f.kind === "issue" && f.equipment_code === m.code && inDay(f.occurred_at)).sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
          const received = db.fuelRequests.filter((f) => f.equipment.id === m.id && f.received && inDay(f.received.received_at)).reduce((s, f) => s + (f.received?.litres ?? 0), 0);
          const todays = db.deployments.filter((d) => d.primary_equipment.id === m.id && d.status !== "cancelled" && inDay(d.planned_start_at));
          const field = db.events
            .filter((e) => e.kind === "fuel_added" && todays.some((d) => d.id === e.deployment_id))
            .reduce((s, e) => s + (typeof e.payload.litres === "number" ? e.payload.litres : 0), 0);
          const active = todays.find((d) => ACTIVE.includes(d.status));
          let remaining: FuelMachineRow["remaining_l"] = null;
          let refill: string | null = null;
          let notes: string[] = [];
          if (active) {
            const row = fuelRow(db, active, computeEstimates(db, active, now), now);
            remaining = row.remaining_l;
            refill = row.refuel_by_at;
            notes = row.refuel_assumptions;
          } else if (issues.length > 0) {
            const e = issueEstimate(db, issues[issues.length - 1] as (typeof issues)[number]);
            if (e?.available) {
              refill = e.next_refill_at;
              notes = e.assumptions;
            }
          }
          return {
            equipment_id: m.id, equipment_code: m.code, section_id: m.section_id, fuel_type: m.fuel_type === "petrol" ? "petrol" : "diesel",
            tank_capacity_l: m.tank_capacity_l, issues_today: issues.map((i) => ({ litres: i.litres, occurred_at: i.occurred_at, recorded_by_name: i.recorded_by_name })),
            issued_l: issues.reduce((s, i) => s + i.litres, 0), received_l: received, field_recorded_l: field, remaining_l: remaining, next_refill_at: refill,
            refill_assumptions: notes,
          };
        });
      return ok(rows);
    }),

    /* ---------------------------------- costs (ADD-29) --------------------------------------- */
    r.get("/costs", { permission: ["report.view", "cost.record"] }, ({ ctx, url }) => {
      const { from, to } = period(url);
      const db = ctx.db();
      const items = db.costEntries
        .filter((c) => c.date >= from && c.date < to)
        .sort((a, b) => b.date.localeCompare(a.date) || b.recorded_at.localeCompare(a.recorded_at))
        .map((c) => costView(db, c));
      return ok(items);
    }),

    r.post("/costs", { permission: "cost.record" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateCostEntryRequest, body);
      if (Number(input.amount.amount) <= 0) throw problem("VALIDATION_ERROR", "Enter the amount.", [{ field: "amount.amount", message: "More than 0" }]);
      const machine = input.equipment_id ? db.equipment.find((e) => e.id === input.equipment_id) : undefined;
      if (input.equipment_id && !machine) throw problem("VALIDATION_ERROR", "No such machine.", [{ field: "equipment_id", message: "No such machine" }]);
      if (input.category === "hire" && !machine && !input.supplier?.trim()) {
        throw problem("VALIDATION_ERROR", "Say what was hired.", [{ field: "equipment_id", message: "Choose the machine or name the supplier" }]);
      }
      if (input.cash_request_id && !db.cashRequests.some((c) => c.id === input.cash_request_id)) {
        throw problem("VALIDATION_ERROR", "No such cash request.", [{ field: "cash_request_id", message: "No such cash request" }]);
      }
      const entry: CostEntry = {
        id: ctx.newId("cost"), date: input.date, category: input.category, description: input.description.trim(), amount: input.amount,
        equipment_code: machine?.code ?? null, supplier: input.supplier?.trim() || null, rate_basis: input.rate_basis ?? null,
        quantity: input.quantity ?? null, invoice_ref: input.invoice_ref?.trim() || null, cash_request_id: input.cash_request_id ?? null,
        recorded_by_name: user.person.name, recorded_at: ctx.clock().toISOString(), corrected: false,
      };
      db.costEntries.push(entry);
      return created(entry);
    }),

    /* ------------------------------- gold sales (ADD-30) ------------------------------------- */
    r.get("/gold-sales", { permission: ["report.view", "cost.record"] }, ({ ctx, url }) => {
      const { from, to } = period(url);
      return ok(ctx.db().goldSales.filter((s) => s.date >= from && s.date < to).sort((a, b) => b.date.localeCompare(a.date)));
    }),

    r.post("/gold-sales", { permission: "income.record" }, ({ ctx, body, user }) => {
      const input = parseBody(CreateGoldSaleRequest, body);
      if (Number(input.price_per_g.amount) <= 0) throw problem("VALIDATION_ERROR", "Enter the price per gram.", [{ field: "price_per_g.amount", message: "More than 0" }]);
      const sale: GoldSale = {
        id: ctx.newId("gs"), date: input.date, grams: input.grams, price_per_g: input.price_per_g,
        value: money(Math.round(cents(input.price_per_g.amount) * input.grams), input.price_per_g.currency),
        buyer: input.buyer?.trim() || null, reference: input.reference?.trim() || null, recorded_by_name: user.person.name,
        recorded_at: ctx.clock().toISOString(),
      };
      ctx.db().goldSales.push(sale);
      return created(sale);
    }),

    /* ------------------------------ profit and loss (ADD-30) --------------------------------- */
    r.get("/reports/pnl", { permission: ["report.view", "cost.record"] }, ({ ctx, url }) => {
      const db = ctx.db();
      const { from, to } = period(url);
      const currency = url.searchParams.get("currency") === "ZWG" ? "ZWG" : "USD";
      const allCosts = db.costEntries.filter((c) => c.date >= from && c.date < to).map((c) => costView(db, c));
      const allSales = db.goldSales.filter((s) => s.date >= from && s.date < to);
      const costs = allCosts.filter((c) => c.amount.currency === currency);
      const sales = allSales.filter((s) => s.value.currency === currency);
      const notes: string[] = [];
      const other = allCosts.length - costs.length + allSales.length - sales.length;
      if (other > 0) notes.push(`${other} entr${other === 1 ? "y" : "ies"} in another currency not converted or included`);
      const lines: ProfitAndLoss["costs"] = [];
      for (const [category, label] of Object.entries(CATEGORY_LABELS) as [keyof typeof CATEGORY_LABELS, string][]) {
        const mine = costs.filter((c) => c.category === category);
        if (mine.length > 0) lines.push({ category, label, amount: money(mine.reduce((s, c) => s + cents(c.amount.amount), 0), currency), entries: mine.length });
      }
      // Cash spent through verified receipts in the period; cash that paid a recorded cost is counted once.
      const start = harareDayBounds(from).from;
      const end = harareDayBounds(to).from;
      const linked = new Set(costs.map((c) => c.cash_request_id).filter(Boolean));
      const verified = db.cashRequests.flatMap((cr) =>
        cr.events
          .filter((e) => e.kind === "receipt_verified" && e.occurred_at >= start && e.occurred_at < end && e.amount?.currency === currency)
          .map((e) => ({ request: cr.id, cents: cents(e.amount?.amount ?? "0") })),
      );
      const counted = verified.filter((v) => !linked.has(v.request));
      if (counted.length < verified.length) notes.push(`${verified.length - counted.length} receipt(s) paid a recorded cost and are counted once, as that cost`);
      if (counted.length > 0) lines.push({ category: "cash_spend", label: "Cash spent (verified receipts)", amount: money(counted.reduce((s, v) => s + v.cents, 0), currency), entries: counted.length });
      const total = lines.reduce((s, l) => s + cents(l.amount.amount), 0);
      const income = sales.reduce((s, x) => s + cents(x.value.amount), 0);
      notes.push(
        "Income is gold sold as entered by management; the camera never counts gold (INV-16)",
        "Fuel is a cost only where a fuel purchase was entered; litres issued from the store are not priced",
        "Unexplained cash balances are not costs: they stay open on the Cash page (INV-17)",
      );
      const pnl: ProfitAndLoss = {
        from, to, currency, gold_sold_g: Math.round(sales.reduce((s, x) => s + x.grams, 0) * 100) / 100, income: money(income, currency),
        costs: lines, total_costs: money(total, currency), profit: money(income - total, currency), notes,
      };
      return ok(pnl);
    }),

    /* -------------------------------- period report (ADD-31) --------------------------------- */
    r.get("/reports/summary", { permission: ["report.view", "cost.record"] }, ({ ctx, url }) => {
      const db = ctx.db();
      const { from, to } = period(url);
      const start = harareDayBounds(from).from;
      const end = harareDayBounds(to).from;
      const inPeriod = (iso: string) => iso >= start && iso < end;
      const records = db.materialRecords.filter((m) => inPeriod(m.occurred_at));
      const recon = reconciliationRows(db, ctx.clock()).filter((row) => row.date >= from && row.date < to);
      const usd = cashInPeriod(db, from, to);
      const sum = (pick: (c: (typeof usd)[number]) => string) => money(usd.reduce((s, c) => s + cents(pick(c)), 0), "USD");
      const machines = new Map<string, { deployments: number; returned: number; cancelled: number }>();
      for (const d of db.deployments.filter((x) => inPeriod(x.planned_start_at))) {
        const row = machines.get(d.primary_equipment.code) ?? { deployments: 0, returned: 0, cancelled: 0 };
        row.deployments += 1;
        if (d.status === "returned") row.returned += 1;
        if (d.status === "cancelled") row.cancelled += 1;
        machines.set(d.primary_equipment.code, row);
      }
      const shiftIds = new Set(db.shifts.filter((s) => s.date >= from && s.date < to).map((s) => s.id));
      const marks = db.attendance.filter((a) => shiftIds.has(a.shift_id));
      const alerts = db.notifications.filter((n) => inPeriod(n.created_at));
      const summary: ReportSummary = {
        from, to,
        production: MATERIAL_STAGES.map((stage) => {
          const unit = stage === "gold_recovered" ? "g" : "t";
          const matching = records.filter((m) => m.stage === stage && m.unit === unit);
          return { stage, unit, quantity: matching.length > 0 ? Math.round(matching.reduce((s, m) => s + m.quantity, 0) * 100) / 100 : null };
        }),
        fuel: {
          planned_l: plannedFuelLitres(db, from, to),
          beyond_plan_l: beyondPlanLitres(db, from, to),
          issued_l: Math.round(recon.reduce((s, r2) => s + r2.issued_l, 0) * 10) / 10,
          field_recorded_l: Math.round(recon.reduce((s, r2) => s + r2.field_recorded_l, 0) * 10) / 10,
          estimated_l: Math.round(recon.reduce((s, r2) => s + r2.estimated_l, 0) * 10) / 10,
          rows_needing_review: recon.filter((r2) => r2.variance_flag).length,
        },
        cash: {
          requests: usd.length, requested: sum((c) => c.amount.amount), ...cashWithinOutside(usd), released: sum((c) => c.released.amount), verified: sum((c) => c.verified.amount),
          returned: sum((c) => c.returned.amount), unexplained: sum((c) => c.unexplained.amount),
        },
        equipment: [...machines.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([equipment_code, v]) => ({ equipment_code, ...v })),
        attendance: {
          present: marks.filter((m) => m.status === "present").length, late: marks.filter((m) => m.status === "late").length,
          absent: marks.filter((m) => m.status === "absent").length, leave: marks.filter((m) => m.status === "leave").length,
        },
        alerts: {
          critical: alerts.filter((n) => n.severity === "critical").length, warning: alerts.filter((n) => n.severity === "warning").length,
          info: alerts.filter((n) => n.severity === "info").length,
        },
        notes: usd.length < db.cashRequests.length ? ["Cash totals are in USD; ZWG requests are not converted"] : [],
      };
      return ok(summary);
    }),
  ];
}
