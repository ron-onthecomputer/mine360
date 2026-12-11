import { HireAgreementDetail, HireAgreementSummary, Paginated, ProblemDetails } from "@mine360/schemas";
import { describe, expect, it } from "vitest";
import { SEED_IDS } from "./seed";
import { useMockApi, type CallResult } from "./test/harness";

/** additions.md Phase 6 (CQ-76): the same cases as backend/tests/test_hire.py. Seed day 26 Nov, now 19:00. */
const { call, login } = useMockApi();
const problemOf = (res: CallResult) => ProblemDetails.parse(res.body);
const detail = (res: CallResult) => HireAgreementDetail.parse(res.body);

describe("hire agreements (ADD-78)", () => {
  it("charges time by the agreement: standby at 50 %, breakdowns free, a 6-hour minimum; only verified time is incurred", async () => {
    const boss = await login("boss");
    const d = detail(await call("GET", "/hire-agreements/hire_fl01", { token: boss }));
    const [yesterday, older] = d.entries;
    expect(older).toMatchObject({ chargeable: { quantity: 8, unit: "h" }, cost: { amount: "360.00" }, verified_by_name: "Tatenda Moyo" });
    expect(yesterday).toMatchObject({ chargeable: { quantity: 6, unit: "h" }, cost: { amount: "270.00" }, verified_by_name: null });
    expect(yesterday?.basis).toContain("Minimum 6 h a day applies");
    expect(yesterday?.basis).toContain("4 h breakdown, not charged");
    expect(d.totals).toMatchObject({
      productive_h: 7,
      chargeable: { quantity: 8, unit: "h" },
      cost_incurred: { amount: "360.00", currency: "USD" },
      unverified_entries: 1,
      invoiced: { amount: "360.00" },
      paid: { amount: "200.00" },
      balance: { amount: "160.00" },
    });
  });

  it("is verified by a different person than the one who recorded the time", async () => {
    const farai = await login("farai");
    const manager = await login("manager");
    const own = await call("POST", "/hire-agreements/hire_fl01/time-entries/hte_fl01_y/verify", { token: farai });
    const other = await call("POST", "/hire-agreements/hire_fl01/time-entries/hte_fl01_y/verify", { token: manager });
    const twice = await call("POST", "/hire-agreements/hire_fl01/time-entries/hte_fl01_y/verify", { token: manager, key: "again" });
    expect(own.status).toBe(403);
    expect(detail(other).totals.cost_incurred).toEqual({ amount: "630.00", currency: "USD" });
    expect(problemOf(twice).code).toBe("SEQUENCE_VIOLATION");
  });

  it("records an agreement for a machine; a second active one, a missing rule and a day twice are refused", async () => {
    const manager = await login("manager");
    const body = {
      equipment_id: SEED_IDS.ex02, supplier: "Mutare Earthmovers", reference: "ME-77", starts_on: "2026-11-20", currency: "USD", rate: "320",
      rate_basis: "daily", standby_rule: "full_rate", breakdown_rule: "not_charged", fuel_by: "site", maintenance_by: "owner",
    };
    const again = await call("POST", "/hire-agreements", { token: manager, body: { ...body, equipment_id: SEED_IDS.fl01 } });
    const noPct = await call("POST", "/hire-agreements", { token: manager, body: { ...body, standby_rule: "part_rate" } });
    const minDaily = await call("POST", "/hire-agreements", { token: manager, body: { ...body, minimum_hours_per_day: 4 } });
    const made = detail(await call("POST", "/hire-agreements", { token: manager, body }));
    const id = made.agreement.id;
    const day = await call("POST", `/hire-agreements/${id}/time-entries`, { token: manager, body: { date: "2026-11-25", working_h: 6, standby_h: 2, breakdown_h: 0 } });
    const idle = await call("POST", `/hire-agreements/${id}/time-entries`, { token: manager, body: { date: "2026-11-24", working_h: 0, standby_h: 0, breakdown_h: 9 } });
    const twice = await call("POST", `/hire-agreements/${id}/time-entries`, { token: manager, body: { date: "2026-11-25", working_h: 1, standby_h: 0, breakdown_h: 0 } });
    const tooMany = await call("POST", `/hire-agreements/${id}/time-entries`, { token: manager, body: { date: "2026-11-23", working_h: 20, standby_h: 5, breakdown_h: 0 } });
    const employee = await call("POST", "/hire-agreements", { token: await login("employee"), body });

    expect(problemOf(again).errors).toEqual([{ field: "equipment_id", message: "FL 01 already has an active hire agreement (CPH-HA-2026-031)" }]);
    expect(problemOf(noPct).errors?.[0]?.field).toBe("standby_pct");
    expect(problemOf(minDaily).errors?.[0]?.field).toBe("minimum_hours_per_day");
    expect(made.agreement).toMatchObject({ rate: { amount: "320.00", currency: "USD" }, status: "active", created_by_name: "Tatenda Moyo" });
    // A daily rate charges a day with any chargeable time; a breakdown-only day is not charged.
    expect(detail(day).entries[0]).toMatchObject({ chargeable: { quantity: 1, unit: "day" }, cost: { amount: "320.00" } });
    expect(detail(idle).entries.find((e) => e.date === "2026-11-24")).toMatchObject({ chargeable: { quantity: 0, unit: "day" }, cost: { amount: "0.00" } });
    expect(problemOf(twice).errors).toEqual([{ field: "date", message: "2026-11-25 is already recorded" }]);
    expect(problemOf(tooMany).errors?.[0]?.field).toBe("breakdown_h");
    expect(employee.status).toBe(403);
  });

  it("keeps invoices and payments apart; a payment never exceeds what was invoiced; an ended hire takes no time", async () => {
    const manager = await login("manager");
    const over = await call("POST", "/hire-agreements/hire_fl01/payments", { token: manager, body: { reference: "CBZ-1", date: "2026-11-26", amount: "200.00" } });
    const invoice = await call("POST", "/hire-agreements/hire_fl01/invoices", { token: manager, body: { reference: "CPH-INV-0413", date: "2026-11-26", amount: "270" } });
    const paid = await call("POST", "/hire-agreements/hire_fl01/payments", { token: manager, body: { reference: "CBZ-2", date: "2026-11-26", amount: "200.00" } });
    const early = await call("POST", "/hire-agreements/hire_fl01/end", { token: manager, body: { ends_on: "2026-11-24" } });
    const ended = await call("POST", "/hire-agreements/hire_fl01/end", { token: manager, body: { ends_on: "2026-11-26", closing_meter_h: 4190 } });
    const late = await call("POST", "/hire-agreements/hire_fl01/time-entries", { token: manager, body: { date: "2026-11-26", working_h: 1, standby_h: 0, breakdown_h: 0 } });
    const list = Paginated(HireAgreementSummary).parse((await call("GET", `/hire-agreements?equipment_id=${SEED_IDS.fl01}`, { token: manager })).body);

    expect(problemOf(over).errors).toEqual([{ field: "amount", message: "Paid would exceed the USD 360.00 invoiced" }]);
    expect(detail(invoice).totals.invoiced).toEqual({ amount: "630.00", currency: "USD" });
    expect(detail(paid).totals).toMatchObject({ paid: { amount: "400.00" }, balance: { amount: "230.00" } });
    expect(problemOf(early).errors?.[0]).toEqual({ field: "ends_on", message: "Time is recorded up to 2026-11-25" });
    expect(detail(ended).agreement).toMatchObject({ status: "ended", closing_meter_h: 4190 });
    expect(problemOf(late).code).toBe("SEQUENCE_VIOLATION");
    expect(list.items).toHaveLength(1);
  });
});
