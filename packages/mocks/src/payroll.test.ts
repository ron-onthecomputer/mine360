import { MyPayLine, Paginated, PayRun, PayTerms, ProblemDetails } from "@mine360/schemas";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { useMockApi, type CallResult } from "./test/harness";

/** additions.md Phase 8 (CQ-78): the same cases as backend/tests/test_payroll.py. Seed day 26 Nov, now 19:00; the week 20–26 Nov. */
const { call, login } = useMockApi();
const problemOf = (res: CallResult) => ProblemDetails.parse(res.body);
const run = (res: CallResult) => PayRun.parse(res.body);
const line = (r: PayRun, name: string) => r.lines.find((l) => l.employee.name === name);

describe("pay runs (ADD-74)", () => {
  it("works pay out from the terms and the approved records; no terms means no amount", async () => {
    const boss = await login("boss");
    const r = run(await call("GET", "/pay-runs/pr_week", { token: boss }));
    // Yesterday 06:38–15:10 clocked: 8.53 h × USD 2.00, plus a USD 5.00 allowance.
    expect(line(r, "Tinashe Dube")).toMatchObject({ basis: "hourly", hours_clocked: 8.53, base: { amount: "17.07" }, amount_due: { amount: "22.07" }, balance: { amount: "22.07" } });
    expect(line(r, "Tafadzwa Chirwa")).toMatchObject({ days_present: 1, amount_due: { amount: "14.00" }, breakdown: ["1 day(s) present × USD 14.00 a day"] });
    // USD 12.00 for the day less a USD 5.00 advance.
    expect(line(r, "Kudakwashe Marufu")?.amount_due).toEqual({ amount: "7.00", currency: "USD" });
    // USD 300.00 a month, 7 of November's 30 days.
    expect(line(r, "Takudzwa Banda")).toMatchObject({ amount_due: { amount: "70.00" }, breakdown: ["USD 300.00 a month, pro rata for 7 day(s)"] });
    expect(line(r, "Tapiwa Mlambo")).toMatchObject({ basis: "output", output: 0, amount_due: { amount: "0.00" } });
    expect(line(r, "Nomsa Ndlovu")).toMatchObject({ days_present: 1, base: null, amount_due: null, missing: "Pay terms not set" });
    expect(r).toMatchObject({ status: "prepared", employees_without_terms: 4, totals: [{ currency: "USD", due: { amount: "113.07" }, paid: { amount: "0.00" }, outstanding: { amount: "113.07" } }] });
    // additions.md §L: within USD 500 one executive approves; paid from the week's salaries line.
    expect(r).toMatchObject({ approvals_required: 1, approvals: [], total_usd: { amount: "113.07" }, budget_check: { category: "salaries", budget: { amount: "500.00" }, spent: { amount: "0.00" }, within: true } });
  });

  it("is approved by an executive who did not prepare it; a change after approval needs approval again", async () => {
    const manager = await login("manager");
    const boss = await login("boss");
    const byManager = await call("POST", "/pay-runs/pr_week/approve", { token: manager });
    const earlyPay = await call("POST", "/pay-runs/pr_week/payments", { token: manager, body: { employee_id: "usr_tafadzwa", amount: "14", date: "2026-11-26", reference: "R1", method: "cash", funding_source: "head_office", paid_by: "Head office" } });
    const approved = run(await call("POST", "/pay-runs/pr_week/approve", { token: boss }));
    const changed = run(await call("POST", "/pay-runs/pr_week/adjustments", { token: manager, body: { employee_id: "usr_tafadzwa", kind: "overtime", amount: "6", note: "Two hours on Sunday" } }));
    const reapproved = run(await call("POST", "/pay-runs/pr_week/approve", { token: boss }));

    expect(byManager.status).toBe(403);
    expect(problemOf(earlyPay).code).toBe("SEQUENCE_VIOLATION");
    expect(approved).toMatchObject({ status: "approved", version: 1, approved_by_name: "Simba Mutasa" });
    expect(changed).toMatchObject({ status: "prepared", version: 2, approved_by_name: null });
    expect(changed.history.map((h) => h.kind)).toEqual(["prepared", "approved", "adjusted", "needs_approval_again"]);
    expect(line(reapproved, "Tafadzwa Chirwa")?.amount_due).toEqual({ amount: "20.00", currency: "USD" });
  });

  it("records pay against the balance, never more; the employee sees only their own pay once approved", async () => {
    const manager = await login("manager");
    const boss = await login("boss");
    const employee = await login("employee");
    const before = z.array(MyPayLine).parse((await call("GET", "/me/pay", { token: employee })).body);
    await call("POST", "/pay-runs/pr_week/approve", { token: boss });
    const over = await call("POST", "/pay-runs/pr_week/payments", { token: manager, body: { employee_id: "usr_tinashe", amount: "30", date: "2026-11-26", reference: "EC-1", method: "mobile_money", funding_source: "head_office", paid_by: "Head office" } });
    const noTerms = await call("POST", "/pay-runs/pr_week/payments", { token: manager, body: { employee_id: "usr_nomsa", amount: "1", date: "2026-11-26", reference: "x", method: "cash", funding_source: "head_office", paid_by: "Head office" } });
    const paid = run(await call("POST", "/pay-runs/pr_week/payments", { token: manager, body: { employee_id: "usr_tinashe", amount: "20", date: "2026-11-26", reference: "EC-2", method: "mobile_money", funding_source: "head_office", paid_by: "Head office" } }));
    const mine = z.array(MyPayLine).parse((await call("GET", "/me/pay", { token: employee })).body);
    const runs = await call("GET", "/pay-runs", { token: employee });

    expect(before).toEqual([]);
    expect(problemOf(over).errors).toEqual([{ field: "amount", message: "At most USD 22.07" }]);
    expect(problemOf(noTerms).errors?.[0]?.field).toBe("employee_id");
    expect(line(paid, "Tinashe Dube")).toMatchObject({ paid: { amount: "20.00" }, balance: { amount: "2.07" }, payments: [{ method: "mobile_money", reference: "EC-2", funding_source: "head_office", paid_by_name: "Head office" }] });
    expect(mine).toHaveLength(1);
    expect(mine[0]?.line).toMatchObject({ employee: { name: "Tinashe Dube" }, balance: { amount: "2.07" } });
    expect(runs.status).toBe(403);
  });

  it("refuses an overlapping or future period", async () => {
    const manager = await login("manager");
    const overlap = await call("POST", "/pay-runs", { token: manager, body: { period_from: "2026-11-24", period_to: "2026-11-25" } });
    const future = await call("POST", "/pay-runs", { token: manager, body: { period_from: "2026-11-27", period_to: "2026-11-28" } });
    const good = await call("POST", "/pay-runs", { token: manager, body: { period_from: "2026-11-13", period_to: "2026-11-19" } });
    expect(problemOf(overlap).errors).toEqual([{ field: "period_from", message: "Overlaps the pay run 2026-11-20 to 2026-11-26" }]);
    expect(problemOf(future).errors?.[0]?.field).toBe("period_to");
    expect(run(good)).toMatchObject({ status: "prepared", prepared_by_name: "Tatenda Moyo", version: 1 });
  });
});

describe("pay run limits and who pays (additions.md §L)", () => {
  it("needs two different executives above USD 500, and a change after the first approval needs both again", async () => {
    const manager = await login("manager");
    const boss = await login("boss");
    const boss2 = await login("boss2");
    await call("POST", "/pay-runs/pr_week/adjustments", { token: manager, body: { employee_id: "usr_tafadzwa", kind: "allowance", amount: "400", note: "Bonus for the week" } });
    const first = run(await call("POST", "/pay-runs/pr_week/approve", { token: boss }));
    const again = await call("POST", "/pay-runs/pr_week/approve", { token: boss, key: "again" });
    const changed = run(await call("POST", "/pay-runs/pr_week/adjustments", { token: manager, body: { employee_id: "usr_tafadzwa", kind: "overtime", amount: "1", note: "One more hour" } }));
    await call("POST", "/pay-runs/pr_week/approve", { token: boss, key: "b1" });
    const second = run(await call("POST", "/pay-runs/pr_week/approve", { token: boss2 }));

    expect(first).toMatchObject({ status: "prepared", approvals_required: 2, total_usd: { amount: "513.07" }, approvals: [{ by_name: "Simba Mutasa" }] });
    expect(first.budget_check).toMatchObject({ within: false, overrun: { amount: "13.07" } });
    expect(problemOf(again).code).toBe("APPROVAL_ALREADY_GIVEN");
    expect(changed).toMatchObject({ version: 2, approvals: [] });
    expect(second).toMatchObject({ status: "approved", approved_by_name: "Ruvimbo Sithole", approvals: [{ by_name: "Simba Mutasa" }, { by_name: "Ruvimbo Sithole" }] });
    expect(second.history.map((h) => h.kind)).toEqual(["prepared", "adjusted", "approval_given", "adjusted", "needs_approval_again", "approval_given", "approved"]);
  });

  it("lets only the cashier pay from site cash; head office pay names who paid", async () => {
    await call("POST", "/pay-runs/pr_week/approve", { token: await login("boss") });
    const manager = await login("manager");
    const cashier = await login("cashier");
    const pay = (funding_source: string, extra: object = {}) => ({ employee_id: "usr_tinashe", amount: "10", date: "2026-11-26", reference: "V-1", method: "cash", funding_source, ...extra });
    const byManager = await call("POST", "/pay-runs/pr_week/payments", { token: manager, body: pay("site_cash") });
    const noPayer = await call("POST", "/pay-runs/pr_week/payments", { token: manager, body: pay("head_office") });
    const byCashier = run(await call("POST", "/pay-runs/pr_week/payments", { token: cashier, body: pay("site_cash") }));

    expect(byManager.status).toBe(403);
    expect(problemOf(noPayer).errors).toEqual([{ field: "paid_by", message: "Name who paid (or Head office)" }]);
    expect(line(byCashier, "Tinashe Dube")?.payments).toMatchObject([{ funding_source: "site_cash", paid_by_name: "Nyasha Gumbo" }]);
  });
});

describe("pay terms (ADD-73)", () => {
  it("closes the current terms when new ones start; the list is restricted", async () => {
    const manager = await login("manager");
    const early = await call("POST", "/pay-terms", { token: manager, body: { employee_id: "usr_kuda", basis: "daily", currency: "USD", rate: "13", effective_from: "2026-10-01" } });
    const made = await call("POST", "/pay-terms", { token: manager, body: { employee_id: "usr_kuda", basis: "daily", currency: "USD", rate: "13", effective_from: "2026-12-01" } });
    const noUnit = await call("POST", "/pay-terms", { token: manager, body: { employee_id: "usr_nomsa", basis: "output", currency: "USD", rate: "0.1", effective_from: "2026-12-01" } });
    const list = Paginated(PayTerms).parse((await call("GET", "/pay-terms?employee_id=usr_kuda", { token: manager })).body).items;
    const byEmployee = await call("GET", "/pay-terms", { token: await login("employee") });

    expect(problemOf(early).errors?.[0]?.field).toBe("effective_from");
    expect(PayTerms.parse(made.body)).toMatchObject({ rate: { amount: "13.00" }, effective_to: null, set_by_name: "Tatenda Moyo" });
    expect(problemOf(noUnit).errors?.[0]?.field).toBe("output_unit");
    expect(list.map((t) => [t.effective_from, t.effective_to])).toEqual([
      ["2026-12-01", null],
      ["2026-10-27", "2026-11-30"],
    ]);
    expect(byEmployee.status).toBe(403);
  });
});
