import { CashRequest, ExchangeRate, ProblemDetails } from "@mine360/schemas";
import { describe, expect, it } from "vitest";
import { SEED_IDS } from "./seed";
import { useMockApi, type CallResult } from "./test/harness";

/** Phase 2 of additions.md (ADD-60…63, 62a, CQ-72): the same cases as backend/tests/test_cash_approvals.py. Seed day 26 Nov. */
const { api, call, login } = useMockApi();
const runtime = { db: () => api.runtime.db() };
const problemOf = (res: CallResult) => ProblemDetails.parse(res.body);
const usd = (amount: string) => ({ amount, currency: "USD" as const });
const zwg = (amount: string) => ({ amount, currency: "ZWG" as const });
// "Other" has no line in the week's plan, so every such request needs an executive (ADD-60, unplanned).
const other = (amount: { amount: string; currency: "USD" | "ZWG" }, supplier: string) => ({ section_id: SEED_IDS.sectionNorth, purpose: "Test purchase", amount, category: "other", supplier });

async function create(token: string, body: object) {
  const res = await call("POST", "/cash-requests", { token, body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return CashRequest.parse(res.body);
}

describe("approval authority (ADD-60)", () => {
  it("needs one executive up to USD 500.00 and two above it (additions.md §L)", async () => {
    const manager = await login("manager");
    const required = async (amount: string, supplier: string) => (await create(manager, other(usd(amount), supplier))).approval?.required;
    expect(await required("499.99", "A")).toBe(1);
    expect(await required("500.00", "B")).toBe(1);
    expect(await required("500.01", "C")).toBe(2);
    expect(await required("2000.01", "D")).toBe(2);
  });

  it("keeps spending within an approved budget line with the System (no executive)", async () => {
    const manager = await login("manager");
    const request = await create(manager, { section_id: SEED_IDS.sectionNorth, purpose: "Cable ties", amount: usd("5.00"), category: "parts" });
    expect(request.state).toBe("approved");
    expect(request.approval).toMatchObject({ required: 0, reason: "within_budget" });
    expect(request.events.at(-1)).toMatchObject({ kind: "approved", actor_name: "System" });
  });

  it("needs two different executives above the limit, and tells each who the other was (ADD-61)", async () => {
    const boss = await login("boss");
    const boss2 = await login("boss2");
    const first = await call("POST", "/cash-requests/cr_north_diesel/approve", { token: boss, body: {} });
    expect(first.status).toBe(200);
    const after = CashRequest.parse(first.body);
    expect(after.state).toBe("requested"); // 1 of 2: still waiting
    expect(after.approval?.approvals.map((a) => a.by_name)).toEqual(["Simba Mutasa"]);
    expect(after.events.at(-1)).toMatchObject({ kind: "approval_given", actor_name: "Simba Mutasa", version: 1 });

    const again = await call("POST", "/cash-requests/cr_north_diesel/approve", { token: boss, body: {} });
    expect(again.status).toBe(409);
    expect(problemOf(again).code).toBe("APPROVAL_ALREADY_GIVEN");

    const second = CashRequest.parse((await call("POST", "/cash-requests/cr_north_diesel/approve", { token: boss2, body: {} })).body);
    expect(second.state).toBe("approved");
    expect(second.approval?.approvals.map((a) => a.by_name)).toEqual(["Simba Mutasa", "Ruvimbo Sithole"]);
    const notes = runtime.db().notifications.map((n) => n.body);
    expect(notes.some((b) => b.includes("First approved by Simba Mutasa"))).toBe(true);
    expect(notes.some((b) => b.includes("Ruvimbo Sithole gave the second approval after Simba Mutasa"))).toBe(true);
  });

  it("never lets a requester approve their own request", async () => {
    runtime.db().people.find((p) => p.id === SEED_IDS.pm)!.role = "boss"; // a manager who is also an executive
    const manager = await login("manager");
    const res = await call("POST", "/cash-requests/cr_north_diesel/approve", { token: manager, body: {} });
    expect(res.status).toBe(403);
  });
});

describe("one purchase, not split (ADD-62)", () => {
  it("refuses a second request to the same supplier and category within 48 hours, and tells the executives on the fifth (additions.md §L)", async () => {
    const manager = await login("manager");
    const first = await create(manager, other(usd("400.00"), "Acme Hardware"));
    const split = await call("POST", "/cash-requests", { token: manager, body: other(usd("300.00"), "acme hardware") });
    expect(split.status).toBe(409);
    expect(problemOf(split)).toMatchObject({ code: "SPLIT_PURCHASE", errors: [{ field: "supplier", message: 'Add it to "Test purchase" instead: one purchase is not split into smaller requests' }] });
    // Another supplier, or no supplier named, is a different purchase.
    expect((await create(manager, other(usd("300.00"), "Bindura Spares"))).approval?.required).toBe(1);
    expect((await create(manager, { ...other(usd("20.00"), ""), supplier: undefined })).state).toBe("requested");
    for (let i = 2; i <= 5; i += 1) await call("POST", "/cash-requests", { token: manager, body: other(usd(`${10 * i}.00`), "Acme Hardware"), key: `split-${i}` });
    const notices = runtime.db().notifications.filter((n) => n.kind === "cash_split_attempts");
    expect(notices).toHaveLength(1);
    expect(notices[0]?.body).toContain("Tatenda Moyo has been refused 5 times in 30 days");
    expect(runtime.db().splitAttempts.map((a) => a.open_request_id)).toEqual(Array(5).fill(first.id));
  });

  it("checks that the amount is the items plus the charges", async () => {
    const manager = await login("manager");
    const lines = [{ description: "Grinding discs", amount: usd("80.00") }];
    const charges = [{ kind: "transport", amount: usd("20.00") }];
    const wrong = await call("POST", "/cash-requests", { token: manager, body: { ...other(usd("90.00"), "X"), lines, charges } });
    expect(problemOf(wrong).errors).toEqual([{ field: "amount.amount", message: "Items and charges add up to 100.00" }]);
    const right = await create(manager, { ...other(usd("100.00"), "X"), lines, charges });
    expect(right.charges).toEqual([{ kind: "transport", amount: usd("20.00") }]);
  });
});

describe("ZWG at the RBZ rate (ADD-62a)", () => {
  it("assesses a ZWG request in USD at the recorded rate", async () => {
    const manager = await login("manager");
    const request = await create(manager, other(zwg("13279.70"), "Z"));
    expect(request.approval).toMatchObject({ total_usd: usd("500.00"), rate: { zwg_per_usd: "26.5594" }, blocked_reason: null, required: 1 });
  });

  it("cannot approve a ZWG request with no rate in the last 7 days until one is recorded", async () => {
    runtime.db().exchangeRates = [];
    const manager = await login("manager");
    const request = await create(manager, other(zwg("1000.00"), "Z"));
    expect(request.approval?.blocked_reason).toMatch(/No ZWG rate recorded/);
    const boss = await login("boss");
    const refused = await call("POST", `/cash-requests/${request.id}/approve`, { token: boss, body: {} });
    expect(refused.status).toBe(422);
    expect(problemOf(refused).code).toBe("EXCHANGE_RATE_MISSING");

    const cashier = await login("cashier");
    const rate = await call("POST", "/exchange-rates", { token: cashier, body: { date: "2026-11-26", zwg_per_usd: "26.5594", source: "RBZ daily sheet" } });
    expect(rate.status).toBe(201);
    expect(ExchangeRate.parse(rate.body).recorded_by_name).toBe("Nyasha Gumbo");
    const byEmployee = await call("POST", "/exchange-rates", { token: await login("employee"), body: { date: "2026-11-26", zwg_per_usd: "1", source: "x" } });
    expect(byEmployee.status).toBe(403);
    const approved = await call("POST", `/cash-requests/${request.id}/approve`, { token: boss, body: {} });
    expect(CashRequest.parse(approved.body).state).toBe("approved");
  });
});

describe("changes after approval (ADD-63)", () => {
  it("makes a new version that needs fresh approval and keeps the history", async () => {
    const boss = await login("boss");
    await call("POST", "/cash-requests/cr_north_diesel/approve", { token: boss, body: {} });
    const manager = await login("manager");
    const res = await call("POST", "/cash-requests/cr_north_diesel/revise", { token: manager, body: { reason: "Depot price went up", amount: usd("2600.00") } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const revised = CashRequest.parse(res.body);
    expect(revised).toMatchObject({ version: 2, state: "requested", amount: usd("2600.00") });
    expect(revised.approval?.approvals).toEqual([]); // the version-1 approval does not carry over
    const event = revised.events.find((e) => e.kind === "revised");
    expect(event).toMatchObject({ actor_name: "Tatenda Moyo", version: 2, note: "Depot price went up", changes: [{ field: "amount", old: "2500.00 USD", new: "2600.00 USD" }] });
    expect(revised.events.some((e) => e.kind === "approval_given" && e.version === 1)).toBe(true); // history kept
  });

  it("needs a reason and a real change, and refuses once money is released", async () => {
    const manager = await login("manager");
    const noReason = await call("POST", "/cash-requests/cr_north_water/revise", { token: manager, body: { amount: usd("60.00") } });
    expect(noReason.status).toBe(422);
    const same = await call("POST", "/cash-requests/cr_north_water/revise", { token: manager, body: { reason: "x", amount: usd("45.00") } });
    expect(problemOf(same).detail).toMatch(/Nothing changed/);
    const released = await call("POST", `/cash-requests/${SEED_IDS.exampleCashRequest}/revise`, { token: manager, body: { reason: "x", amount: usd("1.00") } });
    expect(released.status).toBe(409);
  });
});

describe("executive counts (ADD-83)", () => {
  it("counts only what this executive can act on, and what waits on someone else", async () => {
    const boss = await login("boss");
    await call("POST", "/cash-requests/cr_north_diesel/approve", { token: boss, body: {} });
    const summary = (token: string) => call<{ decisions: Record<string, number> }>("GET", "/executive/summary?from=2026-11-26&to=2026-11-27", { token });
    expect((await summary(boss)).body.decisions).toMatchObject({ cash_requests: 1, cash_waiting_on_others: 1 });
    expect((await summary(await login("boss2"))).body.decisions).toMatchObject({ cash_requests: 2, cash_waiting_on_others: 0 });
  });
});

describe("direct purchase, delivered on site and received (ADD-64, ADD-65)", () => {
  const goods = {
    section_id: SEED_IDS.sectionNorth, purpose: "Grinding discs", category: "other", supplier: "Bindura Spares", fulfilment: "direct_purchase",
    amount: usd("120.00"), lines: [{ description: "Grinding disc", amount: usd("100.00"), quantity: 10, unit: "pcs" }], charges: [{ kind: "delivery", amount: usd("20.00") }],
  };

  it("needs a supplier for a direct purchase, and a payment reference to pay it", async () => {
    const manager = await login("manager");
    const noSupplier = await call("POST", "/cash-requests", { token: manager, body: { ...goods, supplier: undefined } });
    expect(problemOf(noSupplier).errors).toEqual([{ field: "supplier", message: "Who is paid" }]);
    const request = await create(manager, goods);
    expect(request).toMatchObject({ fulfilment: "direct_purchase", delivery_status: "awaiting_delivery" });
    await call("POST", `/cash-requests/${request.id}/approve`, { token: await login("boss"), body: {} });
    const cashier = await login("cashier");
    const noRef = await call("POST", `/cash-requests/${request.id}/release`, { token: cashier, body: {} });
    expect(problemOf(noRef).errors).toEqual([{ field: "reference", message: "Bank, mobile-money or cheque reference" }]);
    const paid = CashRequest.parse((await call("POST", `/cash-requests/${request.id}/release`, { token: cashier, body: { reference: "EcoCash 8841" } })).body);
    expect(paid).toMatchObject({ state: "released", payment_reference: "EcoCash 8841", delivery_status: "awaiting_delivery" }); // paid is not delivered
  });

  it("keeps delivered and received apart, by different people, and partial deliveries open", async () => {
    const manager = await login("manager");
    const request = await create(manager, goods);
    await call("POST", `/cash-requests/${request.id}/approve`, { token: await login("boss"), body: {} });
    const cashier = await login("cashier");
    const tooMany = await call("POST", `/cash-requests/${request.id}/deliveries`, { token: cashier, body: { lines: [{ line_index: 0, quantity: 11 }] } });
    expect(problemOf(tooMany).errors).toEqual([{ field: "lines[0].quantity", message: "At most 10 still to deliver" }]);
    const delivered = CashRequest.parse((await call("POST", `/cash-requests/${request.id}/deliveries`, { token: cashier, body: { lines: [{ line_index: 0, quantity: 6 }] } })).body);
    expect(delivered.delivery_status).toBe("awaiting_receipt");
    const deliveryId = delivered.deliveries?.[0]?.id ?? "";

    const farai = await login("farai");
    const ownDelivery = await call("POST", `/cash-requests/${request.id}/deliveries`, { token: farai, body: { lines: [{ line_index: 0, quantity: 1 }] } });
    const ownId = CashRequest.parse(ownDelivery.body).deliveries?.[1]?.id ?? "";
    const selfReceive = await call("POST", `/cash-requests/${request.id}/deliveries/${ownId}/receive`, { token: farai, body: { lines: [{ line_index: 0, accepted: 1, damaged: 0 }] } });
    expect(selfReceive.status).toBe(403);

    const noNote = await call("POST", `/cash-requests/${request.id}/deliveries/${deliveryId}/receive`, { token: manager, body: { lines: [{ line_index: 0, accepted: 5, damaged: 1 }] } });
    expect(problemOf(noNote).errors).toEqual([{ field: "note", message: "A note is required when anything is damaged or short" }]);
    const received = CashRequest.parse(
      (await call("POST", `/cash-requests/${request.id}/deliveries/${deliveryId}/receive`, { token: manager, body: { lines: [{ line_index: 0, accepted: 5, damaged: 1 }], note: "One disc cracked" } })).body,
    );
    expect(received.deliveries?.[0]?.received).toMatchObject({ received_by_name: "Tatenda Moyo", lines: [{ line_index: 0, accepted: 5, damaged: 1, short: 0 }] });
    expect(received.delivery_status).toBe("awaiting_receipt"); // Farai's delivery is still unchecked
    const employee = await login("employee");
    const byEmployee = await call("POST", `/cash-requests/${request.id}/deliveries/${ownId}/receive`, { token: employee, body: { lines: [{ line_index: 0, accepted: 1, damaged: 0 }] } });
    expect(byEmployee.status).toBe(403);
    const last = CashRequest.parse((await call("POST", `/cash-requests/${request.id}/deliveries/${ownId}/receive`, { token: manager, body: { lines: [{ line_index: 0, accepted: 1, damaged: 0 }] } })).body);
    expect(last.delivery_status).toBe("partly_received"); // 6 of 10 accepted: the request is not fulfilled
    expect(last.events.filter((e) => e.kind === "delivered" || e.kind === "received").map((e) => [e.kind, e.actor_name])).toEqual([
      ["delivered", "Nyasha Gumbo"], ["delivered", "Farai Ncube"], ["received", "Tatenda Moyo"], ["received", "Tatenda Moyo"],
    ]);
  });
});
