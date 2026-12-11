import { CreatePayAdjustmentRequest, CreatePayPaymentRequest, CreatePayRunRequest, CreatePayTermsRequest, type PayTerms } from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { addDays, harareDate } from "../clock";
import { paginate } from "../helpers";
import { assessRun, currentApprovals, lineView, payRunView, periodDays, snapshotRun, type MockPayRun } from "../payroll";
import { notFound, parseBody, problem } from "../problems";
import { created, ok, type Router } from "../route";
import type { MockDb } from "../types";

const READERS = ["pay.manage", "pay.approve", "pay.pay"] as const;
const MAX_PERIOD_DAYS = 31;

function findRun(db: MockDb, id: string): MockPayRun {
  const run = db.payRuns.find((r) => r.id === id);
  if (!run) throw notFound("Pay run");
  return run;
}

function positive(amount: string, field = "amount"): number {
  const n = Number(amount);
  if (!(n > 0)) throw problem("VALIDATION_ERROR", "More than 0.", [{ field, message: "More than 0" }]);
  return Math.round(n * 100) / 100;
}

/** additions.md Phase 8 (CQ-78): pay terms (ADD-73), pay runs and My pay (ADD-74). */
export function payrollHandlers(r: Router): HttpHandler[] {
  return [
    r.get("/pay-terms", { permission: ["pay.manage", "pay.approve"] }, ({ ctx, url }) => {
      const employeeId = url.searchParams.get("employee_id");
      const items = ctx
        .db()
        .payTerms.filter((t) => employeeId === null || t.employee.id === employeeId)
        .sort((a, b) => a.employee.name.localeCompare(b.employee.name) || b.effective_from.localeCompare(a.effective_from));
      return ok(paginate(items, url));
    }),

    // ADD-73: new terms from a date close the previous ones the day before.
    r.post("/pay-terms", { permission: "pay.manage" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreatePayTermsRequest, body);
      const person = db.people.find((p) => p.id === input.employee_id && !p.deleted);
      if (!person) throw problem("VALIDATION_ERROR", "No such person.", [{ field: "employee_id", message: "No such person" }]);
      if (input.basis === "output" && !input.output_unit?.trim()) throw problem("VALIDATION_ERROR", "Say what the rate is per.", [{ field: "output_unit", message: "Say what the rate is per, e.g. t" }]);
      const mine = db.payTerms.filter((t) => t.employee.id === person.id);
      const latest = mine.sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0];
      if (latest && input.effective_from <= latest.effective_from) {
        throw problem("VALIDATION_ERROR", "Must start after the current terms.", [{ field: "effective_from", message: `After ${latest.effective_from}, when the current terms start` }]);
      }
      if (latest) latest.effective_to = addDays(input.effective_from, -1);
      const terms: PayTerms = {
        id: ctx.newId("pt"), employee: { id: person.id, name: person.name }, basis: input.basis,
        rate: { amount: positive(input.rate, "rate").toFixed(2), currency: input.currency },
        output_unit: input.basis === "output" ? (input.output_unit?.trim() ?? null) : null, effective_from: input.effective_from, effective_to: null,
        set_by_name: user.person.name, set_at: ctx.clock().toISOString(),
      };
      db.payTerms.push(terms);
      return created(terms);
    }),

    r.get("/pay-runs", { permission: [...READERS] }, ({ ctx, url }) => {
      const db = ctx.db();
      const items = [...db.payRuns].sort((a, b) => b.period_from.localeCompare(a.period_from)).map((run) => payRunView(db, run));
      return ok(paginate(items, url));
    }),

    r.get("/pay-runs/:id", { permission: [...READERS] }, ({ ctx, params }) => ok(payRunView(ctx.db(), findRun(ctx.db(), params.id ?? "")))),

    r.post("/pay-runs", { permission: "pay.manage" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreatePayRunRequest, body);
      if (input.period_to < input.period_from) throw problem("VALIDATION_ERROR", "The end is before the start.", [{ field: "period_to", message: "Cannot be before the first day" }]);
      if (input.period_to > harareDate(ctx.clock())) throw problem("VALIDATION_ERROR", "That day has not come yet.", [{ field: "period_to", message: "Cannot be in the future" }]);
      if (periodDays(input.period_from, input.period_to).length > MAX_PERIOD_DAYS) throw problem("VALIDATION_ERROR", "Too long.", [{ field: "period_to", message: `At most ${MAX_PERIOD_DAYS} days` }]);
      const overlap = db.payRuns.find((run) => run.period_from <= input.period_to && input.period_from <= run.period_to);
      if (overlap) throw problem("VALIDATION_ERROR", "Overlaps another pay run.", [{ field: "period_from", message: `Overlaps the pay run ${overlap.period_from} to ${overlap.period_to}` }]);
      const now = ctx.clock().toISOString();
      const run: MockPayRun = {
        id: ctx.newId("pr"), period_from: input.period_from, period_to: input.period_to, version: 1, snapshot: snapshotRun(db, input.period_from, input.period_to),
        prepared_by_id: user.person.id, prepared_by_name: user.person.name, prepared_at: now, approved_by_name: null, approved_at: null, approvals: [],
        history: [{ kind: "prepared", actor_name: user.person.name, at: now, note: null }],
      };
      db.payRuns.push(run);
      return created(payRunView(db, run));
    }),

    r.post("/pay-runs/:id/recalculate", { permission: "pay.manage" }, ({ ctx, params, user }) => {
      const db = ctx.db();
      const run = findRun(db, params.id ?? "");
      if (run.approved_at) throw problem("SEQUENCE_VIOLATION", "It is approved: add a change instead, which sends it back for approval.");
      run.snapshot = snapshotRun(db, run.period_from, run.period_to);
      run.version += 1;
      run.history.push({ kind: "recalculated", actor_name: user.person.name, at: ctx.clock().toISOString(), note: `Version ${run.version}` });
      return ok(payRunView(db, run));
    }),

    // ADD-74, ADD-63: a change after approval needs approval again; earlier approvals stay in the history.
    r.post("/pay-runs/:id/adjustments", { permission: "pay.manage" }, ({ ctx, body, params, user }) => {
      const db = ctx.db();
      const run = findRun(db, params.id ?? "");
      const input = parseBody(CreatePayAdjustmentRequest, body);
      const line = run.snapshot.find((s) => s.employee.id === input.employee_id);
      if (!line) throw problem("VALIDATION_ERROR", "Not in this pay run.", [{ field: "employee_id", message: "Not in this pay run" }]);
      if (!line.base) throw problem("VALIDATION_ERROR", "No pay terms.", [{ field: "employee_id", message: `${line.employee.name}: ${line.missing ?? "Pay terms not set"}` }]);
      if (db.payPayments.some((p) => p.run_id === run.id)) throw problem("SEQUENCE_VIOLATION", "Payments are recorded: put the change in the next pay run.");
      const amount = positive(input.amount);
      const now = ctx.clock().toISOString();
      db.payAdjustments.push({
        id: ctx.newId("pa"), run_id: run.id, employee_id: line.employee.id, kind: input.kind, amount: { amount: amount.toFixed(2), currency: line.base.currency },
        note: input.note.trim(), recorded_by_name: user.person.name, recorded_at: now,
      });
      run.history.push({ kind: "adjusted", actor_name: user.person.name, at: now, note: `${input.kind} ${amount.toFixed(2)} for ${line.employee.name}: ${input.note.trim()}` });
      if (!run.approved_at && currentApprovals(run).length > 0) {
        // additions.md §L: a first approval was for the run as it was; the change needs both again.
        run.version += 1;
        run.history.push({ kind: "needs_approval_again", actor_name: user.person.name, at: now, note: `Changed after a first approval: version ${run.version}` });
      } else if (run.approved_at) {
        run.version += 1;
        run.approved_at = null;
        run.approved_by_name = null;
        run.history.push({ kind: "needs_approval_again", actor_name: user.person.name, at: now, note: `Changed after approval: version ${run.version} needs approval` });
      }
      return created(payRunView(db, run));
    }),

    r.post("/pay-runs/:id/approve", { permission: "pay.approve" }, ({ ctx, params, user }) => {
      const db = ctx.db();
      const run = findRun(db, params.id ?? "");
      if (run.approved_at) throw problem("SEQUENCE_VIOLATION", `Already approved by ${run.approved_by_name ?? "someone"}.`);
      // INV-21: whoever prepared the pay run never approves it.
      if (run.prepared_by_id === user.person.id) throw problem("FORBIDDEN", "You prepared this pay run: another person approves it.");
      // additions.md §L: above the limit the two approvals come from two different executives.
      const given = currentApprovals(run);
      if (given.some((a) => a.by_id === user.person.id)) throw problem("APPROVAL_ALREADY_GIVEN", "You approved this version: a different executive gives the second.");
      const { approvals_required: required, limit_usd: limit } = assessRun(db, run);
      const now = ctx.clock().toISOString();
      run.approvals.push({ by_id: user.person.id, by_name: user.person.name, at: now, version: run.version });
      const first = given[0];
      if (given.length + 1 >= required) {
        run.approved_at = now;
        run.approved_by_name = user.person.name;
        run.history.push({ kind: "approved", actor_name: user.person.name, at: now, note: `Version ${run.version}${first ? `; first approved by ${first.by_name}` : ""}` });
        if (first) {
          db.notifications.unshift({ id: ctx.newId("ntf"), kind: "pay_run_second_approval", severity: "info", created_at: now, acked_at: null, title: "Pay run approved", body: `${user.person.name} gave the second approval after ${first.by_name} (${run.period_from} to ${run.period_to}).`, link: `/pay?run=${run.id}` });
        }
      } else {
        run.history.push({ kind: "approval_given", actor_name: user.person.name, at: now, note: `Version ${run.version}: 1 of ${required}` });
        db.notifications.unshift({ id: ctx.newId("ntf"), kind: "pay_run_second_approval_needed", severity: "info", created_at: now, acked_at: null, title: "Pay run needs a second approval", body: `First approved by ${user.person.name}. Above USD ${limit.amount} a different executive approves too.`, link: `/pay?run=${run.id}` });
      }
      return ok(payRunView(db, run));
    }),

    r.post("/pay-runs/:id/payments", { permission: ["pay.manage", "pay.pay"] }, ({ ctx, body, params, user }) => {
      const db = ctx.db();
      const run = findRun(db, params.id ?? "");
      const input = parseBody(CreatePayPaymentRequest, body);
      if (!run.approved_at) throw problem("SEQUENCE_VIOLATION", "Pay is recorded once the pay run is approved.");
      const snap = run.snapshot.find((s) => s.employee.id === input.employee_id);
      if (!snap) throw problem("VALIDATION_ERROR", "Not in this pay run.", [{ field: "employee_id", message: "Not in this pay run" }]);
      const line = lineView(db, run, snap);
      if (!line.balance) throw problem("VALIDATION_ERROR", "No amount due.", [{ field: "employee_id", message: `${snap.employee.name}: ${snap.missing ?? "nothing due"}` }]);
      if (input.date > harareDate(ctx.clock())) throw problem("VALIDATION_ERROR", "That day has not come yet.", [{ field: "date", message: "Cannot be in the future" }]);
      // additions.md §L: the cashier pays from site cash; head-office pay is recorded by either.
      if (input.funding_source === "site_cash" && !user.permissions.includes("pay.pay")) throw problem("FORBIDDEN", "Only the cashier pays from site cash.");
      const paidBy = input.funding_source === "site_cash" ? user.person.name : (input.paid_by ?? "").trim();
      if (!paidBy) throw problem("VALIDATION_ERROR", "Who paid?", [{ field: "paid_by", message: "Name who paid (or Head office)" }]);
      const amount = positive(input.amount);
      if (amount > Number(line.balance.amount)) throw problem("VALIDATION_ERROR", "More than is owed.", [{ field: "amount", message: `At most ${line.balance.currency} ${line.balance.amount}` }]);
      const now = ctx.clock().toISOString();
      db.payPayments.push({
        id: ctx.newId("pp"), run_id: run.id, employee_id: snap.employee.id, amount: { amount: amount.toFixed(2), currency: line.balance.currency }, date: input.date,
        reference: input.reference.trim(), method: input.method, funding_source: input.funding_source, paid_by_name: paidBy, recorded_by_name: user.person.name, recorded_at: now,
      });
      const source = input.funding_source === "site_cash" ? "site cash" : "head office";
      run.history.push({ kind: "paid", actor_name: user.person.name, at: now, note: `${amount.toFixed(2)} to ${snap.employee.name} (${input.method}, ${source}, by ${paidBy})` });
      return created(payRunView(db, run));
    }),

    // ADD-74: employees see only their own pay, from approved pay runs.
    r.get("/me/pay", {}, ({ ctx, user }) => {
      const db = ctx.db();
      const items = db.payRuns
        .filter((run) => run.approved_at)
        .sort((a, b) => b.period_from.localeCompare(a.period_from))
        .flatMap((run) => {
          const snap = run.snapshot.find((s) => s.employee.id === user.person.id);
          return snap ? [{ pay_run_id: run.id, period_from: run.period_from, period_to: run.period_to, approved_at: run.approved_at ?? "", line: lineView(db, run, snap) }] : [];
        });
      return ok(items);
    }),
  ];
}
