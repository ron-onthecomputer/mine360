import { CreateHireAgreementRequest, CreateHireOvertimeTermsRequest, CreateHireTimeEntryRequest, EndHireAgreementRequest, RecordHireMoneyRequest, addMoney, compareMoney, money, type HireAgreement } from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { harareDate } from "../clock";
import { paginate } from "../helpers";
import { hireDetail, hireTotals, type MockHireMoney } from "../hire";
import { notFound, parseBody, problem } from "../problems";
import { created, ok, type Router } from "../route";
import type { MockDb } from "../types";

function findAgreement(db: MockDb, id: string): HireAgreement {
  const agreement = db.hireAgreements.find((a) => a.id === id);
  if (!agreement) throw notFound("Hire agreement");
  return agreement;
}

function positive(amount: string, currency: HireAgreement["rate"]["currency"], field = "amount") {
  const value = money(amount, currency);
  if (compareMoney(value, money("0", currency)) <= 0) throw problem("VALIDATION_ERROR", "More than 0.", [{ field, message: "More than 0" }]);
  return money(Number(amount).toFixed(2), currency);
}

/** additions.md Phase 6 (CQ-76): hire agreements, verified chargeable time, invoices and payments (ADD-78). */
export function hireHandlers(r: Router): HttpHandler[] {
  return [
    r.get("/hire-agreements", { permission: "equipment.view" }, ({ ctx, url }) => {
      const db = ctx.db();
      const equipmentId = url.searchParams.get("equipment_id");
      const items = db.hireAgreements
        .filter((a) => equipmentId === null || a.equipment.id === equipmentId)
        .sort((a, b) => (a.status === b.status ? b.starts_on.localeCompare(a.starts_on) : a.status === "active" ? -1 : 1))
        .map((agreement) => ({ agreement, totals: hireTotals(db, agreement) }));
      return ok(paginate(items, url));
    }),

    r.get("/hire-agreements/:id", { permission: "equipment.view" }, ({ ctx, params }) => ok(hireDetail(ctx.db(), findAgreement(ctx.db(), params.id ?? "")))),

    r.post("/hire-agreements", { permission: "equipment.register.edit" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateHireAgreementRequest, body);
      const machine = db.equipment.find((e) => e.id === input.equipment_id);
      if (!machine) throw problem("VALIDATION_ERROR", "Choose a machine.", [{ field: "equipment_id", message: "Unknown machine" }]);
      const active = db.hireAgreements.find((a) => a.equipment.id === machine.id && a.status === "active");
      if (active) throw problem("VALIDATION_ERROR", "That machine is already on hire.", [{ field: "equipment_id", message: `${machine.code} already has an active hire agreement (${active.reference})` }]);
      if (input.ends_on && input.ends_on < input.starts_on) throw problem("VALIDATION_ERROR", "The end is before the start.", [{ field: "ends_on", message: "Cannot be before the start" }]);
      if (input.rate_basis === "other" && !input.rate_basis_note?.trim()) throw problem("VALIDATION_ERROR", "Say how the rate is applied.", [{ field: "rate_basis_note", message: "Say how the rate is applied" }]);
      if (input.standby_rule === "part_rate" && input.standby_pct === undefined) throw problem("VALIDATION_ERROR", "Give the part of the rate.", [{ field: "standby_pct", message: "The part of the rate charged, 1–100 %" }]);
      if (input.minimum_hours_per_day !== undefined && input.rate_basis !== "hourly") throw problem("VALIDATION_ERROR", "Only for an hourly rate.", [{ field: "minimum_hours_per_day", message: "Only for an hourly rate" }]);
      const agreement: HireAgreement = {
        id: ctx.newId("hire"),
        equipment: { id: machine.id, code: machine.code },
        supplier: input.supplier.trim(),
        reference: input.reference.trim(),
        document: input.document?.trim() || null,
        starts_on: input.starts_on,
        ends_on: input.ends_on ?? null,
        rate: positive(input.rate, input.currency, "rate"),
        rate_basis: input.rate_basis,
        rate_basis_note: input.rate_basis === "other" ? (input.rate_basis_note?.trim() ?? null) : null,
        minimum_hours_per_day: input.minimum_hours_per_day ?? null,
        standby_rule: input.standby_rule,
        standby_pct: input.standby_rule === "part_rate" ? (input.standby_pct ?? null) : null,
        breakdown_rule: input.breakdown_rule,
        overtime_rule: input.overtime_rule?.trim() || null,
        fuel_by: input.fuel_by,
        maintenance_by: input.maintenance_by,
        opening_meter_h: input.opening_meter_h ?? null,
        closing_meter_h: null,
        status: "active",
        created_by_name: user.person.name,
        created_at: ctx.clock().toISOString(),
      };
      db.hireAgreements.push(agreement);
      return created(hireDetail(db, agreement));
    }),

    r.post("/hire-agreements/:id/time-entries", { permission: "equipment.register.edit" }, ({ ctx, body, params, user }) => {
      const db = ctx.db();
      const agreement = findAgreement(db, params.id ?? "");
      const input = parseBody(CreateHireTimeEntryRequest, body);
      if (agreement.status !== "active") throw problem("SEQUENCE_VIOLATION", "This hire agreement has ended.");
      const today = harareDate(ctx.clock());
      if (input.date > today) throw problem("VALIDATION_ERROR", "That day has not come yet.", [{ field: "date", message: "Cannot be in the future" }]);
      if (input.date < agreement.starts_on || (agreement.ends_on && input.date > agreement.ends_on)) {
        throw problem("VALIDATION_ERROR", "Outside the hire period.", [{ field: "date", message: "Outside the agreement's dates" }]);
      }
      if (db.hireEntries.some((e) => e.agreement_id === agreement.id && e.date === input.date)) {
        throw problem("VALIDATION_ERROR", "That day is already recorded.", [{ field: "date", message: `${input.date} is already recorded` }]);
      }
      if (input.meter_start_h !== undefined && input.meter_end_h !== undefined && input.meter_end_h < input.meter_start_h) {
        throw problem("VALIDATION_ERROR", "The meter went backwards.", [{ field: "meter_end_h", message: "Cannot be less than the start reading" }]);
      }
      if (input.working_h + input.standby_h + input.breakdown_h > 24) throw problem("VALIDATION_ERROR", "More than 24 hours.", [{ field: "breakdown_h", message: "The day's hours add up to more than 24" }]);
      db.hireEntries.push({
        id: ctx.newId("hte"), agreement_id: agreement.id, date: input.date, meter_start_h: input.meter_start_h ?? null, meter_end_h: input.meter_end_h ?? null,
        working_h: input.working_h, standby_h: input.standby_h, breakdown_h: input.breakdown_h, note: input.note?.trim() || null,
        recorded_by_name: user.person.name, recorded_by_id: user.person.id, recorded_at: ctx.clock().toISOString(), verified_by_name: null, verified_at: null,
      });
      return created(hireDetail(db, agreement));
    }),

    // ADD-78: verified chargeable time; the one who recorded never verifies.
    r.post("/hire-agreements/:id/time-entries/:eid/verify", { permission: "equipment.register.edit" }, ({ ctx, params, user }) => {
      const db = ctx.db();
      const agreement = findAgreement(db, params.id ?? "");
      const entry = db.hireEntries.find((e) => e.id === params.eid && e.agreement_id === agreement.id);
      if (!entry) throw notFound("Time entry");
      if (entry.recorded_by_id === user.person.id) throw problem("FORBIDDEN", "You recorded it: a different person verifies.");
      if (entry.verified_at) throw problem("SEQUENCE_VIOLATION", `Already verified by ${entry.verified_by_name ?? "someone"}.`);
      entry.verified_by_name = user.person.name;
      entry.verified_at = ctx.clock().toISOString();
      return ok(hireDetail(db, agreement));
    }),

    ...(["invoice", "payment"] as const).map((kind) =>
      r.post(`/hire-agreements/:id/${kind}s`, { permission: "cost.record" }, ({ ctx, body, params, user }) => {
        const db = ctx.db();
        const agreement = findAgreement(db, params.id ?? "");
        const input = parseBody(RecordHireMoneyRequest, body);
        if (input.date > harareDate(ctx.clock())) throw problem("VALIDATION_ERROR", "That day has not come yet.", [{ field: "date", message: "Cannot be in the future" }]);
        const amount = positive(input.amount, agreement.rate.currency);
        if (kind === "payment") {
          const totals = hireTotals(db, agreement);
          if (compareMoney(addMoney(totals.paid, amount), totals.invoiced) > 0) {
            throw problem("VALIDATION_ERROR", "More than was invoiced.", [{ field: "amount", message: `Paid would exceed the ${totals.invoiced.currency} ${totals.invoiced.amount} invoiced` }]);
          }
        }
        const row: MockHireMoney = {
          id: ctx.newId(kind === "invoice" ? "hinv" : "hpay"), agreement_id: agreement.id, kind, reference: input.reference.trim(), date: input.date, amount,
          recorded_by_name: user.person.name, recorded_at: ctx.clock().toISOString(),
        };
        db.hireMoney.push(row);
        return created(hireDetail(db, agreement));
      }),
    ),

    r.post("/hire-agreements/:id/end", { permission: "equipment.register.edit" }, ({ ctx, body, params }) => {
      const db = ctx.db();
      const agreement = findAgreement(db, params.id ?? "");
      const input = parseBody(EndHireAgreementRequest, body);
      if (agreement.status === "ended") throw problem("SEQUENCE_VIOLATION", "This hire agreement has already ended.");
      const last = db.hireEntries.filter((e) => e.agreement_id === agreement.id).map((e) => e.date).sort().at(-1);
      if (input.ends_on < agreement.starts_on || (last && input.ends_on < last)) {
        throw problem("VALIDATION_ERROR", "Too early.", [{ field: "ends_on", message: last ? `Time is recorded up to ${last}` : "Cannot be before the start" }]);
      }
      if (input.closing_meter_h !== undefined && agreement.opening_meter_h !== null && input.closing_meter_h < agreement.opening_meter_h) {
        throw problem("VALIDATION_ERROR", "The meter went backwards.", [{ field: "closing_meter_h", message: "Cannot be less than the opening reading" }]);
      }
      agreement.status = "ended";
      agreement.ends_on = input.ends_on;
      agreement.closing_meter_h = input.closing_meter_h ?? null;
      return ok(hireDetail(db, agreement));
    }),

    // additions.md §L (CQ-86): structured overtime terms from a date; earlier terms stay for earlier days.
    r.post("/hire-agreements/:id/overtime-terms", { permission: "equipment.register.edit" }, ({ ctx, body, params, user }) => {
      const db = ctx.db();
      const agreement = findAgreement(db, params.id ?? "");
      const input = parseBody(CreateHireOvertimeTermsRequest, body);
      if (agreement.status !== "active") throw problem("SEQUENCE_VIOLATION", "The hire has ended.");
      if (input.effective_from < agreement.starts_on || (agreement.ends_on !== null && input.effective_from > agreement.ends_on)) {
        throw problem("VALIDATION_ERROR", "Outside the agreement.", [{ field: "effective_from", message: "Within the hire period" }]);
      }
      if ((input.overtime_rate === undefined) === (input.multiplier === undefined)) {
        throw problem("VALIDATION_ERROR", "Give an overtime rate or a multiplier.", [{ field: "overtime_rate", message: "An overtime rate, or a multiplier of the normal rate (one of them)" }]);
      }
      if (agreement.rate_basis === "other") throw problem("VALIDATION_ERROR", "The rate basis is not calculated.", [{ field: "effective_from", message: "Rate basis is other" }]);
      db.hireOvertimeTerms.push({
        id: ctx.newId("hot"), agreement_id: agreement.id, effective_from: input.effective_from, included_hours_per_day: input.included_hours_per_day,
        hours_basis: input.hours_basis, overtime_rate: input.overtime_rate !== undefined ? positive(input.overtime_rate, agreement.rate.currency, "overtime_rate") : null,
        multiplier: input.multiplier ?? null, rounding: input.rounding, note: input.note?.trim() || null, recorded_by_name: user.person.name, recorded_at: ctx.clock().toISOString(),
      });
      return created(hireDetail(db, agreement));
    }),
  ];
}
